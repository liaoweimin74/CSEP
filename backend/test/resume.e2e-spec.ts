import type { INestApplication } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import request from 'supertest';

/**
 * T06 学生结构化简历全链路 e2e（in-process，mock Prisma 与 MinIO）。
 * 覆盖：七组字段读写（基本信息/教育经历/技能/项目实习/求职意向/作品链接/附件简历）
 * + 附件上传校验（PDF/Word ≤5MB）+ 预览/下载预签名 URL + RBAC（仅 STUDENT）。
 *
 * 说明：app.module.ts 为协调会话统一接线的共享文件，e2e 内只装配
 * StudentModule + EnterpriseModule + AuthModule + 全局 JWT/RBAC 守卫。
 */
describe('Student Resume (e2e, in-process, mocked Prisma/MinIO)', () => {
  let app: INestApplication;
  let studentToken: string;
  let adminToken: string;

  const studentUserId = '44444444-4444-4444-8444-444444444444';
  const adminUserId = '55555555-5555-4555-8555-555555555555';

  /** students 表当前行（各用例可改写） */
  let studentRow: Record<string, unknown>;

  const baseStudent = {
    id: '33333333-3333-4333-8333-333333333333',
    userId: studentUserId,
    studentNo: '2023123456',
    name: '张明',
    gender: 'UNDISCLOSED',
    major: '计算机科学与技术',
    degree: 'BACHELOR',
    enrollmentYear: 2022,
    graduationYear: 2026,
    school: '本校',
    summary: null,
    educationExperiences: [],
    skills: [],
    projects: [],
    expectedJobDirection: null,
    expectedCities: [] as string[],
    expectedSalaryMin: null,
    expectedSalaryMax: null,
    employmentType: 'FULL_TIME',
    portfolioLinks: [],
    resumeAttachment: null,
    privacyLevel: 'ADMIN_ONLY',
    profileCompleteness: 0,
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
  };

  const studentUser = {
    id: studentUserId,
    username: '2023123456',
    passwordHash: '$2a$10$mock',
    role: 'STUDENT',
    status: 'ACTIVE',
    name: '张明',
    email: 'zhangming@university.edu.cn',
    phone: null,
    failedLoginAttempts: 0,
    lockedUntil: null,
    lastLoginAt: null,
  };

  const adminUser = {
    id: adminUserId,
    username: 'admin01',
    passwordHash: '$2a$10$mock',
    role: 'EMPLOYMENT_ADMIN',
    status: 'ACTIVE',
    name: '就业办管理员',
    email: null,
    phone: null,
    failedLoginAttempts: 0,
    lockedUntil: null,
    lastLoginAt: null,
  };

  type UserWhere = { username?: string; id?: string };

  const routeUser = (args: { where?: UserWhere }) => {
    const where = args.where ?? {};
    if (where.username === '2023123456')
      return Promise.resolve({ ...studentUser, student: studentRow });
    if (where.username === 'admin01') return Promise.resolve(adminUser);
    if (where.id === studentUserId) return Promise.resolve({ ...studentUser, student: studentRow });
    if (where.id === adminUserId) return Promise.resolve(adminUser);
    return Promise.resolve(null);
  };

  const prismaMock = {
    user: {
      findUnique: jest.fn((args: { where?: UserWhere }) => routeUser(args)),
      update: jest.fn(async () => ({})),
    },
    student: {
      update: jest.fn(async (args: { data: Record<string, unknown> }) => {
        studentRow = { ...studentRow, ...args.data };
        if (args.data.resumeAttachment === Prisma.DbNull) studentRow.resumeAttachment = null;
        return studentRow;
      }),
    },
    auditLog: { create: jest.fn(async () => ({})) },
    $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        student: {
          update: jest.fn(async (args: { data: Record<string, unknown> }) => {
            studentRow = { ...studentRow, ...args.data };
            return studentRow;
          }),
        },
        user: {
          update: jest.fn(async (args: { data: Record<string, unknown> }) => {
            Object.assign(studentUser, args.data);
            return {};
          }),
        },
      }),
    ),
  };

  beforeAll(async () => {
    process.env.JWT_SECRET = 'e2e-test-secret';
    process.env.JWT_EXPIRES_IN = '1h';
    process.env.JWT_REFRESH_EXPIRES_IN = '7d';
    studentRow = { ...baseStudent };

    jest.mock('bcryptjs', () => ({
      compare: jest.fn(async (plain: string) => plain === 'Passw0rd!'),
      hash: jest.fn(async () => '$2a$10$hashed'),
    }));

    const { StudentModule } = await import('../src/student/student.module');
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
        StudentModule,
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
    adminToken = await login('admin01');
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('RBAC（权限矩阵：简历维护仅学生本人）', () => {
    it('未登录访问返回 401', async () => {
      const res = await request(app.getHttpServer()).get('/api/students/me/resume');
      expect(res.status).toBe(401);
    });

    it('就业办管理员访问返回 403', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/students/me/resume')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(403);
    });
  });

  describe('GET /api/students/me/resume（简历总览）', () => {
    it('返回七组字段与完整度', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/students/me/resume')
        .set('Authorization', `Bearer ${studentToken}`);
      expect(res.status).toBe(200);
      expect(res.body.basicInfo).toMatchObject({
        name: '张明',
        studentNo: '2023123456',
        email: 'zhangming@university.edu.cn',
      });
      expect(res.body.educationExperiences).toEqual([]);
      expect(res.body.skills).toEqual([]);
      expect(res.body.projects).toEqual([]);
      expect(res.body.intention).toBeDefined();
      expect(res.body.portfolioLinks).toEqual([]);
      expect(res.body.resumeAttachment).toBeNull();
      expect(typeof res.body.profileCompleteness).toBe('number');
    });
  });

  describe('PUT /api/students/me/resume/basic-info（基本信息）', () => {
    it('更新性别/手机号/简介', async () => {
      const res = await request(app.getHttpServer())
        .put('/api/students/me/resume/basic-info')
        .set('Authorization', `Bearer ${studentToken}`)
        .send({ gender: 'MALE', phone: '13800006688', summary: '热爱后端开发' });
      expect(res.status).toBe(200);
      expect(res.body.basicInfo.gender).toBe('MALE');
      expect(res.body.basicInfo.phone).toBe('13800006688');
    });

    it('非法手机号返回 400', async () => {
      const res = await request(app.getHttpServer())
        .put('/api/students/me/resume/basic-info')
        .set('Authorization', `Bearer ${studentToken}`)
        .send({ phone: 'abc' });
      expect(res.status).toBe(400);
    });
  });

  describe('PUT /api/students/me/resume/education（教育经历）', () => {
    const validItem = {
      school: '本校',
      major: '计算机科学与技术',
      degree: 'BACHELOR',
      startDate: '2022-09',
      endDate: '2026-06',
      gpa: 3.6,
    };

    it('保存教育经历列表', async () => {
      const res = await request(app.getHttpServer())
        .put('/api/students/me/resume/education')
        .set('Authorization', `Bearer ${studentToken}`)
        .send({ items: [validItem] });
      expect(res.status).toBe(200);
      expect(res.body.educationExperiences).toHaveLength(1);
      expect(res.body.educationExperiences[0].gpa).toBe(3.6);
    });

    it('结束时间早于开始时间返回 400', async () => {
      const res = await request(app.getHttpServer())
        .put('/api/students/me/resume/education')
        .set('Authorization', `Bearer ${studentToken}`)
        .send({ items: [{ ...validItem, startDate: '2026-06', endDate: '2022-09' }] });
      expect(res.status).toBe(400);
    });
  });

  describe('PUT /api/students/me/resume/skills（技能）', () => {
    it('保存技能列表（名称 + 熟练度可选）', async () => {
      const res = await request(app.getHttpServer())
        .put('/api/students/me/resume/skills')
        .set('Authorization', `Bearer ${studentToken}`)
        .send({
          items: [{ name: 'Java', level: 'ADVANCED' }, { name: 'Python' }],
        });
      expect(res.status).toBe(200);
      expect(res.body.skills).toHaveLength(2);
    });

    it('非法熟练度返回 400', async () => {
      const res = await request(app.getHttpServer())
        .put('/api/students/me/resume/skills')
        .set('Authorization', `Bearer ${studentToken}`)
        .send({ items: [{ name: 'Java', level: 'MASTER_OF_UNIVERSE' }] });
      expect(res.status).toBe(400);
    });
  });

  describe('PUT /api/students/me/resume/projects（项目/实习）', () => {
    it('保存项目/实习列表', async () => {
      const res = await request(app.getHttpServer())
        .put('/api/students/me/resume/projects')
        .set('Authorization', `Bearer ${studentToken}`)
        .send({
          items: [
            {
              name: '校园二手交易平台',
              role: '后端开发',
              type: 'PROJECT',
              startDate: '2025-03',
              endDate: '2025-06',
              description: '基于 Spring Boot 实现商品发布、订单管理与消息通知模块',
            },
          ],
        });
      expect(res.status).toBe(200);
      expect(res.body.projects).toHaveLength(1);
      expect(res.body.projects[0].role).toBe('后端开发');
    });
  });

  describe('PUT /api/students/me/resume/intention（求职意向）', () => {
    it('更新求职意向', async () => {
      const res = await request(app.getHttpServer())
        .put('/api/students/me/resume/intention')
        .set('Authorization', `Bearer ${studentToken}`)
        .send({
          expectedJobDirection: '后端开发',
          expectedCities: ['北京'],
          expectedSalaryMin: 15000,
          expectedSalaryMax: 25000,
          employmentType: 'FULL_TIME',
        });
      expect(res.status).toBe(200);
      expect(res.body.intention).toMatchObject({
        expectedJobDirection: '后端开发',
        expectedCities: ['北京'],
      });
    });

    it('薪资上限低于下限返回 400', async () => {
      const res = await request(app.getHttpServer())
        .put('/api/students/me/resume/intention')
        .set('Authorization', `Bearer ${studentToken}`)
        .send({
          expectedJobDirection: '后端开发',
          expectedCities: ['北京'],
          expectedSalaryMin: 25000,
          expectedSalaryMax: 15000,
          employmentType: 'FULL_TIME',
        });
      expect(res.status).toBe(400);
    });
  });

  describe('PUT /api/students/me/resume/portfolio（作品链接）', () => {
    it('保存作品链接', async () => {
      const res = await request(app.getHttpServer())
        .put('/api/students/me/resume/portfolio')
        .set('Authorization', `Bearer ${studentToken}`)
        .send({ items: [{ name: '个人博客', url: 'https://blog.example.com' }] });
      expect(res.status).toBe(200);
      expect(res.body.portfolioLinks).toHaveLength(1);
    });

    it('非法 URL 返回 400', async () => {
      const res = await request(app.getHttpServer())
        .put('/api/students/me/resume/portfolio')
        .set('Authorization', `Bearer ${studentToken}`)
        .send({ items: [{ name: '博客', url: 'not a url' }] });
      expect(res.status).toBe(400);
    });
  });

  describe('附件简历（上传 → 绑定 → 预览/下载 → 删除）', () => {
    const pdfBuffer = Buffer.from('%PDF-1.4 mock resume');
    const objectKey = 'resumes/11111111-1111-4111-8111-111111111111.pdf';

    it('PDF 上传成功并返回对象 Key', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/students/me/resume/attachment/upload')
        .set('Authorization', `Bearer ${studentToken}`)
        .attach('file', pdfBuffer, { filename: '我的简历.pdf', contentType: 'application/pdf' });
      expect(res.status).toBe(200);
      expect(res.body.objectKey).toMatch(/^resumes\/[0-9a-f-]{36}\.pdf$/);
      expect(res.body.mimeType).toBe('application/pdf');
    });

    it('非 PDF/Word 类型返回 400', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/students/me/resume/attachment/upload')
        .set('Authorization', `Bearer ${studentToken}`)
        .attach('file', Buffer.from('x'), { filename: 'a.jpg', contentType: 'image/jpeg' });
      expect(res.status).toBe(400);
    });

    it('超过 5MB 返回 400', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/students/me/resume/attachment/upload')
        .set('Authorization', `Bearer ${studentToken}`)
        .attach('file', Buffer.alloc(5 * 1024 * 1024 + 1, 'a'), {
          filename: 'big.pdf',
          contentType: 'application/pdf',
        });
      expect(res.status).toBe(400);
    });

    it('绑定附件元信息（objectKey 格式不合法时 400）', async () => {
      const bad = await request(app.getHttpServer())
        .put('/api/students/me/resume/attachment')
        .set('Authorization', `Bearer ${studentToken}`)
        .send({
          objectKey: 'other-bucket/evil.pdf',
          fileName: 'evil.pdf',
          mimeType: 'application/pdf',
          size: 100,
        });
      expect(bad.status).toBe(400);

      const ok = await request(app.getHttpServer())
        .put('/api/students/me/resume/attachment')
        .set('Authorization', `Bearer ${studentToken}`)
        .send({
          objectKey,
          fileName: '我的简历.pdf',
          mimeType: 'application/pdf',
          size: pdfBuffer.length,
        });
      expect(ok.status).toBe(200);
      expect(ok.body.resumeAttachment).toMatchObject({ objectKey, fileName: '我的简历.pdf' });
    });

    it('预览与下载返回预签名 URL', async () => {
      const preview = await request(app.getHttpServer())
        .get('/api/students/me/resume/attachment/url?mode=preview')
        .set('Authorization', `Bearer ${studentToken}`);
      expect(preview.status).toBe(200);
      expect(preview.body.url).toBe('https://minio.example.com/preview');

      const download = await request(app.getHttpServer())
        .get('/api/students/me/resume/attachment/url?mode=download')
        .set('Authorization', `Bearer ${studentToken}`);
      expect(download.status).toBe(200);
      expect(download.body.url).toBe('https://minio.example.com/download');
      expect(download.body.fileName).toBe('我的简历.pdf');
    });

    it('删除附件后元信息清空', async () => {
      const res = await request(app.getHttpServer())
        .delete('/api/students/me/resume/attachment')
        .set('Authorization', `Bearer ${studentToken}`);
      expect(res.status).toBe(200);
      expect(res.body.resumeAttachment).toBeNull();
    });
  });
});
