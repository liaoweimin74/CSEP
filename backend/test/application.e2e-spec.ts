import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

/**
 * T15 投递闭环 e2e（in-process，mock Prisma 与 MinIO）。
 * 覆盖：一键投递（简历快照 + 附件）→ 同岗位防重复（409）→ 企业候选人列表/详情
 * （自动「已查看」）→ 状态流转（面试邀约/拒绝）→ 学生撤销 → 终态重投 → 备注，
 * 以及 RBAC（STUDENT/ENTERPRISE 双向隔离）与状态通知事件（notifications 落库）。
 *
 * 说明：app.module.ts 为协调会话统一接线的共享文件，e2e 内只装配
 * ApplicationModule + EnterpriseModule + AuthModule + 全局 JWT/RBAC 守卫。
 */
describe('Application (e2e, in-process, mocked Prisma/MinIO)', () => {
  let app: INestApplication;
  let studentToken: string;
  let enterpriseToken: string;

  const studentUserId = '11111111-1111-4111-8111-111111111111';
  const entUserId = '22222222-2222-4222-8222-222222222222';
  const studentId = '33333333-3333-4333-8333-333333333333';
  const jobId = '55555555-5555-4555-8555-555555555555';
  const otherJobId = '77777777-7777-4777-8777-777777777777';
  const uploadedObjectKey = 'applications/88888888-8888-4888-8888-888888888888.pdf';

  const studentUser = {
    id: studentUserId,
    username: '2023123456',
    passwordHash: '$2a$10$mock',
    role: 'STUDENT',
    status: 'ACTIVE',
    name: '张明',
    email: 'zhangming@university.edu.cn',
    phone: '13800000000',
    notifyInApp: true,
    notifyEmail: true,
    notifySms: false,
    student: {
      id: studentId,
      userId: studentUserId,
      studentNo: '2023123456',
      name: '张明',
      gender: 'MALE',
      major: '计算机科学与技术',
      degree: 'BACHELOR',
      school: '本校',
      graduationYear: 2026,
      summary: '热爱后端开发',
      educationExperiences: [],
      skills: [{ name: 'Java', level: 'ADVANCED' }],
      projects: [],
      expectedJobDirection: '后端开发',
      expectedCities: ['北京'],
      expectedSalaryMin: 15000,
      expectedSalaryMax: 25000,
      employmentType: 'FULL_TIME',
      portfolioLinks: [],
      resumeAttachment: null,
      profileCompleteness: 80,
      createdAt: new Date('2026-01-01'),
      updatedAt: new Date('2026-01-01'),
    },
  };

  const enterpriseUser = {
    id: entUserId,
    username: 'star-tech',
    passwordHash: '$2a$10$mock',
    role: 'ENTERPRISE',
    status: 'ACTIVE',
    name: '刘HR',
    email: null,
    phone: null,
    notifyInApp: true,
    notifyEmail: true,
    notifySms: false,
    enterprise: {
      id: '44444444-4444-4444-8444-444444444444',
      userId: entUserId,
      name: '星辰科技',
      contactName: '刘HR',
    },
  };

  const jobRow = {
    id: jobId,
    title: 'Java开发工程师',
    companyName: '星辰科技',
    city: '北京',
    location: '北京',
    salaryMin: 15000,
    salaryMax: 25000,
    employmentType: 'FULL_TIME',
    deadline: new Date('2027-06-30T00:00:00Z'),
    publishedAt: new Date('2026-01-01T00:00:00Z'),
    status: 'PUBLISHED',
    enterpriseId: '44444444-4444-4444-8444-444444444444',
    enterprise: { userId: entUserId },
  };

  /** applications 表内存行（跨用例共享状态，模拟真实流转） */
  const applications: Array<Record<string, unknown>> = [];
  const notifications: Array<Record<string, unknown>> = [];
  let applicationSeq = 0;

  type UserWhere = { username?: string; id?: string };
  const routeUser = (where: UserWhere) => {
    if (where.username === '2023123456' || where.id === studentUserId) return studentUser;
    if (where.username === 'star-tech' || where.id === entUserId) return enterpriseUser;
    return null;
  };

  const matchWhere = (a: Record<string, unknown>, where: Record<string, unknown>): boolean => {
    if (where.id && a.id !== where.id) return false;
    if (where.studentId && a.studentId !== where.studentId) return false;
    if (where.jobId && a.jobId !== where.jobId) return false;
    const statusFilter = where.status as { in?: string[] } | undefined;
    if (statusFilter?.in && !statusFilter.in.includes(a.status as string)) return false;
    const jobFilter = where.job as { enterpriseId?: string } | undefined;
    if (jobFilter?.enterpriseId && a._jobEnterpriseId !== jobFilter.enterpriseId) return false;
    return true;
  };

  const expand = (a: Record<string, unknown>): Record<string, unknown> => ({
    ...a,
    job: a.job ?? { ...jobRow, id: a.jobId },
    student: a.student ??
      a._student ?? {
        id: studentId,
        userId: studentUserId,
        name: '张明',
        studentNo: '2023123456',
        major: '计算机科学与技术',
        degree: 'BACHELOR',
        graduationYear: 2026,
        school: '本校',
      },
  });

  const prismaMock = {
    user: {
      findUnique: jest.fn(async (args: { where: UserWhere }) => routeUser(args.where)),
      update: jest.fn(async () => ({})),
    },
    job: {
      findUnique: jest.fn(async (args: { where: { id: string } }) =>
        args.where.id === jobId ? jobRow : { ...jobRow, id: otherJobId, title: '前端开发工程师' },
      ),
    },
    application: {
      findFirst: jest.fn(async (args: { where: Record<string, unknown>; orderBy?: unknown }) => {
        const found = applications.filter((a) => matchWhere(a, args.where));
        if (args.orderBy) {
          found.sort(
            (x, y) =>
              new Date(y.createdAt as string).getTime() - new Date(x.createdAt as string).getTime(),
          );
        }
        return found[0] ? expand(found[0]) : null;
      }),
      findMany: jest.fn(async (args: { where: Record<string, unknown> }) =>
        applications.filter((a) => matchWhere(a, args.where)).map(expand),
      ),
      count: jest.fn(
        async (args: { where: Record<string, unknown> }) =>
          applications.filter((a) => matchWhere(a, args.where)).length,
      ),
      create: jest.fn(async (args: { data: Record<string, unknown> }) => {
        applicationSeq += 1;
        const row = {
          id: `aaaaaaaa-0000-4000-8000-00000000000${applicationSeq}`,
          matchScoreSnapshot: null,
          attachmentSnapshot: null,
          employerNote: null,
          statusHistory: [],
          createdAt: new Date(),
          updatedAt: new Date(),
          _jobEnterpriseId: jobRow.enterpriseId,
          ...args.data,
        };
        applications.push(row);
        return row;
      }),
      update: jest.fn(async (args: { where: { id: string }; data: Record<string, unknown> }) => {
        const row = applications.find((a) => a.id === args.where.id);
        if (!row) throw new Error('update target missing');
        Object.assign(row, args.data);
        return row;
      }),
    },
    matchResult: {
      findUnique: jest.fn(async () => ({ matchScore: 91.2 })),
    },
    auditLog: { create: jest.fn(async () => ({})) },
    notification: {
      create: jest.fn(async (args: { data: Record<string, unknown> }) => {
        notifications.push(args.data);
        return args.data;
      }),
    },
    $transaction: jest.fn(async (ops: Array<Promise<unknown>>) => Promise.all(ops)),
  };

  beforeAll(async () => {
    process.env.JWT_SECRET = 'e2e-test-secret';
    process.env.JWT_EXPIRES_IN = '1h';
    process.env.JWT_REFRESH_EXPIRES_IN = '7d';

    jest.mock('bcryptjs', () => ({
      compare: jest.fn(async (plain: string) => plain === 'Passw0rd!'),
      hash: jest.fn(async () => '$2a$10$hashed'),
    }));

    const { ApplicationModule } = await import('../src/application/application.module');
    const { EnterpriseModule } = await import('../src/enterprise/enterprise.module');
    const { PrismaModule } = await import('../src/prisma/prisma.module');
    const { AuthModule } = await import('../src/auth/auth.module');
    const { ConfigModule } = await import('@nestjs/config');
    const appConfig = (await import('../src/config/app.config')).default;
    const { PrismaService } = await import('../src/prisma/prisma.service');
    const { MinioStorageService } = await import('../src/enterprise/minio-storage.service');
    const { ValidationPipe } = await import('@nestjs/common');
    const { Test } = await import('@nestjs/testing');

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [appConfig], cache: true }),
        PrismaModule,
        EnterpriseModule,
        ApplicationModule,
        AuthModule,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaMock)
      .overrideProvider(MinioStorageService)
      .useValue({
        putObject: jest.fn().mockResolvedValue(undefined),
        presignedGetUrl: jest.fn().mockResolvedValue('https://minio.example.com/preview'),
        presignedGetUrlWithDisposition: jest
          .fn()
          .mockResolvedValue('https://minio.example.com/download'),
        removeObject: jest.fn().mockResolvedValue(undefined),
        objectExists: jest.fn().mockResolvedValue(true),
        onModuleInit: jest.fn(),
      })
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    await app.init();

    const login = async (username: string) => {
      const res = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ username, password: 'Passw0rd!' });
      expect(res.status).toBe(200);
      return res.body.accessToken as string;
    };
    studentToken = await login('2023123456');
    enterpriseToken = await login('star-tech');
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('RBAC（权限矩阵：投递归学生、候选人管理归企业）', () => {
    it('未登录访问返回 401', async () => {
      const res = await request(app.getHttpServer()).get('/api/applications/mine');
      expect(res.status).toBe(401);
    });

    it('企业账号访问学生投递接口返回 403', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/applications/mine')
        .set('Authorization', `Bearer ${enterpriseToken}`);
      expect(res.status).toBe(403);
    });

    it('学生账号访问企业候选人接口返回 403', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/applications/enterprise')
        .set('Authorization', `Bearer ${studentToken}`);
      expect(res.status).toBe(403);
    });
  });

  describe('一键投递（F2-5）', () => {
    it('携带结构化简历快照 + 显式附件创建投递，并通知企业', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/applications')
        .set('Authorization', `Bearer ${studentToken}`)
        .send({
          jobId,
          attachment: {
            objectKey: uploadedObjectKey,
            fileName: '投递简历.pdf',
            mimeType: 'application/pdf',
            size: 2048,
          },
        });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ status: 'SUBMITTED', jobId });
      const created = applications[0];
      // 结构化简历快照
      const snapshot = created.resumeSnapshot as Record<string, unknown>;
      expect(snapshot).toMatchObject({
        name: '张明',
        studentNo: '2023123456',
        major: '计算机科学与技术',
        degree: 'BACHELOR',
      });
      expect(snapshot.intention).toMatchObject({ expectedJobDirection: '后端开发' });
      // 附件快照（显式上传对象）
      expect(created.attachmentSnapshot).toMatchObject({ objectKey: uploadedObjectKey });
      // 匹配度快照 + 初始时间线
      expect(Number(created.matchScoreSnapshot)).toBe(91.2);
      expect(created.statusHistory).toHaveLength(1);
      // 状态通知事件：企业收到新投递
      const notified = notifications.find((n) => n.userId === entUserId);
      expect(notified).toMatchObject({ type: 'APPLICATION', title: '收到新的投递' });
    });

    it('同岗位重复投递返回 409（提示已投递、可撤销后重投）', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/applications')
        .set('Authorization', `Bearer ${studentToken}`)
        .send({ jobId });
      expect(res.status).toBe(409);
      expect(res.body.message).toContain('已投递');
    });

    it('P14 按钮态：进行中投递 applied=true / canReapply=false', async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/applications/mine/by-job/${jobId}`)
        .set('Authorization', `Bearer ${studentToken}`);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        applied: true,
        status: 'SUBMITTED',
        canReapply: false,
      });
    });
  });

  describe('学生投递管理（P16）', () => {
    it('列表返回岗位简要与状态', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/applications/mine')
        .set('Authorization', `Bearer ${studentToken}`);
      expect(res.status).toBe(200);
      expect(res.body.total).toBe(1);
      expect(res.body.items[0]).toMatchObject({
        status: 'SUBMITTED',
        job: { id: jobId, title: 'Java开发工程师', companyName: '星辰科技' },
        attachment: { fileName: '投递简历.pdf' },
      });
      // 学生端不暴露企业备注字段
      expect(res.body.items[0].employerNote).toBeUndefined();
    });

    it('详情返回状态时间线与附件下载 URL', async () => {
      const appId = applications[0].id as string;
      const res = await request(app.getHttpServer())
        .get(`/api/applications/mine/${appId}`)
        .set('Authorization', `Bearer ${studentToken}`);
      expect(res.status).toBe(200);
      expect(res.body.statusHistory).toHaveLength(1);
      expect(res.body.attachment).toMatchObject({
        objectKey: uploadedObjectKey,
        url: 'https://minio.example.com/download',
      });
    });

    it('非法 UUID 返回 400', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/applications/mine/not-a-uuid')
        .set('Authorization', `Bearer ${studentToken}`);
      expect(res.status).toBe(400);
    });
  });

  describe('企业候选人管理（P25）', () => {
    it('候选人列表：本企业岗位 + 状态筛选', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/applications/enterprise')
        .query({ status: 'SUBMITTED,VIEWED', page: 1, pageSize: 10 })
        .set('Authorization', `Bearer ${enterpriseToken}`);
      expect(res.status).toBe(200);
      expect(res.body.total).toBe(1);
      expect(res.body.items[0]).toMatchObject({
        status: 'SUBMITTED',
        jobTitle: 'Java开发工程师',
      });
      expect(res.body.items[0].student).toMatchObject({ name: '张明', studentNo: '2023123456' });
    });

    it('候选人详情自动「已查看」并通知学生', async () => {
      const appId = applications[0].id as string;
      const res = await request(app.getHttpServer())
        .get(`/api/applications/enterprise/${appId}`)
        .set('Authorization', `Bearer ${enterpriseToken}`);
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('VIEWED');
      expect(res.body.statusHistory).toHaveLength(2);
      expect(res.body.statusHistory[1]).toMatchObject({
        status: 'VIEWED',
        byRole: 'ENTERPRISE',
        note: '查看候选人详情',
      });
      const notified = notifications.find((n) => n.userId === studentUserId);
      expect(notified).toMatchObject({ title: '企业已查看你的简历' });
    });

    it('备注保存（仅企业可见）', async () => {
      const appId = applications[0].id as string;
      const res = await request(app.getHttpServer())
        .put(`/api/applications/enterprise/${appId}/note`)
        .set('Authorization', `Bearer ${enterpriseToken}`)
        .send({ note: '准备下周技术面' });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ id: appId, employerNote: '准备下周技术面' });
    });

    it('状态流转：面试邀约 → 时间线 + 学生通知', async () => {
      const appId = applications[0].id as string;
      const res = await request(app.getHttpServer())
        .post(`/api/applications/enterprise/${appId}/status`)
        .set('Authorization', `Bearer ${enterpriseToken}`)
        .send({ status: 'INTERVIEW_INVITED', note: '下周三 14:00 技术面' });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('INTERVIEW_INVITED');
      expect(applications[0].statusHistory).toHaveLength(3);
      const notified = notifications.filter((n) => n.userId === studentUserId);
      expect(notified[notified.length - 1]).toMatchObject({ title: '收到面试邀约' });
    });

    it('非法流转（面试邀约 → 已查看）返回 400', async () => {
      const appId = applications[0].id as string;
      const res = await request(app.getHttpServer())
        .post(`/api/applications/enterprise/${appId}/status`)
        .set('Authorization', `Bearer ${enterpriseToken}`)
        .send({ status: 'VIEWED' });
      expect(res.status).toBe(400);
    });
  });

  describe('撤销与重投（需求 §8）', () => {
    it('学生撤销 → 已撤销 + 企业通知', async () => {
      const appId = applications[0].id as string;
      const res = await request(app.getHttpServer())
        .post(`/api/applications/mine/${appId}/withdraw`)
        .set('Authorization', `Bearer ${studentToken}`);
      expect(res.status).toBe(200);
      expect(applications[0].status).toBe('WITHDRAWN');
      expect(applications[0].statusHistory).toHaveLength(4);
      const notified = notifications.filter((n) => n.userId === entUserId);
      expect(notified[notified.length - 1]).toMatchObject({ title: '候选人已撤销投递' });
    });

    it('P14 按钮态：已撤销 → 可重投', async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/applications/mine/by-job/${jobId}`)
        .set('Authorization', `Bearer ${studentToken}`);
      expect(res.body).toMatchObject({ applied: false, status: 'WITHDRAWN', canReapply: true });
    });

    it('撤销后重新投递成功（生成新投递记录）', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/applications')
        .set('Authorization', `Bearer ${studentToken}`)
        .send({ jobId: otherJobId });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('SUBMITTED');
      expect(applications).toHaveLength(2);
    });

    it('进行中的另一岗位投递不可重复', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/applications')
        .set('Authorization', `Bearer ${studentToken}`)
        .send({ jobId: otherJobId });
      expect(res.status).toBe(409);
    });
  });
});
