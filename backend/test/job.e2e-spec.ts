import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

/**
 * T09 岗位全流程 e2e（in-process，mock Prisma）：
 * 覆盖 企业发布（草稿/提交审核）→ 编辑约束（F3-03）→ 提交/下架 → 就业办审核通过/驳回（F8-04）
 * → 岗位库统一列表与公开详情（来源标注、过期下架、RBAC）。
 *
 * app.module.ts 为共享文件（由协调会话统一接线 JobModule），
 * e2e 在此自行组装测试模块：JobModule + PrismaModule + AuthModule + 全局 JWT/RBAC 守卫。
 */
describe('Job (e2e, in-process, mocked Prisma)', () => {
  let app: INestApplication;
  let adminToken: string;
  let enterpriseToken: string;
  let studentToken: string;

  const jobBase = {
    enterpriseId: '77777777-7777-4777-8777-777777777777',
    companyName: '星辰科技有限公司',
    sourceType: 'MANUAL',
    crawlSourceId: null,
    sourceExternalId: null,
    sourceUrl: null,
    educationRequirement: 'BACHELOR',
    majorRequirement: '计算机相关',
    employmentType: 'FULL_TIME',
    headcount: 2,
    rejectionReason: null,
    crawlConfidence: null,
    needsManualReview: false,
    crawlRaw: null,
    crawledAt: null,
    embeddingModel: null,
    embeddingUpdatedAt: null,
  };

  const pendingJob = {
    ...jobBase,
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
    title: 'Java开发工程师',
    description: '负责服务端开发与维护',
    salaryMin: 15000,
    salaryMax: 25000,
    location: '北京市海淀区',
    city: '北京',
    skillTags: ['Java', 'Spring Boot'],
    deadline: new Date(Date.now() + 30 * 24 * 3600 * 1000),
    status: 'PENDING_REVIEW',
    publishedAt: null,
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
  };

  const publishedJob = {
    ...pendingJob,
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
    title: '数据分析师',
    salaryMin: 18000,
    salaryMax: 30000,
    status: 'PUBLISHED',
    publishedAt: new Date('2026-01-02'),
  };

  const expiredJob = {
    ...pendingJob,
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
    title: '过期岗位',
    status: 'EXPIRED',
  };

  const adminUser = {
    id: '55555555-5555-4555-8555-555555555555',
    username: 'admin01',
    passwordHash: '$2a$10$mock',
    role: 'EMPLOYMENT_ADMIN',
    status: 'ACTIVE',
    name: '就业办管理员',
    email: null,
    failedLoginAttempts: 0,
    lockedUntil: null,
    lastLoginAt: null,
  };

  const enterpriseUser = {
    id: '44444444-4444-4444-8444-444444444444',
    username: 'star-tech',
    passwordHash: '$2a$10$mock',
    role: 'ENTERPRISE',
    status: 'ACTIVE',
    name: '陈HR',
    email: null,
    failedLoginAttempts: 0,
    lockedUntil: null,
    lastLoginAt: null,
  };

  const studentUser = {
    id: '66666666-6666-4666-8666-666666666666',
    username: '2023123456',
    passwordHash: '$2a$10$mock',
    role: 'STUDENT',
    status: 'ACTIVE',
    name: '张明',
    email: null,
    failedLoginAttempts: 0,
    lockedUntil: null,
    lastLoginAt: null,
  };

  const activeEnterprise = {
    id: jobBase.enterpriseId,
    userId: enterpriseUser.id,
    name: '星辰科技有限公司',
    unifiedSocialCreditCode: '91110108MA00XXXX1A',
    industry: '互联网/信息技术',
    scale: 'SIZE_100_500',
    contactName: '陈HR',
    contactPhone: '010-88886666',
    description: null,
    website: null,
    businessLicenseKey: 'licenses/star-tech/business-license.png',
    businessLicenseName: '营业执照扫描件.png',
    businessLicenseMimeType: 'image/png',
    businessLicenseUploadedAt: new Date('2026-01-01'),
    status: 'ACTIVE',
    rejectionReason: null,
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
  };

  type UserWhere = { username?: string; email?: string; id?: string };

  let prismaMock: {
    user: { findUnique: jest.Mock; create: jest.Mock; update: jest.Mock; delete: jest.Mock };
    job: {
      findUnique: jest.Mock;
      findMany: jest.Mock;
      count: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
      updateMany: jest.Mock;
    };
    enterprise: { findUnique: jest.Mock };
    auditLog: { create: jest.Mock };
    $transaction: jest.Mock;
  };

  /** user.findUnique 统一路由：登录按 username、JWT validate 按 id */
  const routeUser = (args: { where?: UserWhere }) => {
    const where = args.where ?? {};
    if (where.username === 'admin01') return Promise.resolve(adminUser);
    if (where.username === 'star-tech') return Promise.resolve(enterpriseUser);
    if (where.username === '2023123456') return Promise.resolve(studentUser);
    if (where.id === adminUser.id) return Promise.resolve(adminUser);
    if (where.id === enterpriseUser.id) return Promise.resolve(enterpriseUser);
    if (where.id === studentUser.id) return Promise.resolve(studentUser);
    return Promise.resolve(null);
  };

  const completeDto = {
    title: 'Java开发工程师',
    description: '负责服务端开发与维护',
    salaryMin: 15000,
    salaryMax: 25000,
    location: '北京市海淀区',
    city: '北京',
    educationRequirement: 'BACHELOR',
    majorRequirement: '计算机相关',
    skillTags: ['Java', 'Spring Boot', 'MySQL'],
    employmentType: 'FULL_TIME',
    headcount: 2,
    deadline: new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString(),
  };

  beforeAll(async () => {
    process.env.JWT_SECRET = 'e2e-test-secret';
    process.env.JWT_EXPIRES_IN = '1h';
    process.env.JWT_REFRESH_EXPIRES_IN = '7d';

    jest.mock('bcryptjs', () => ({
      compare: jest.fn(async (plain: string) => plain === 'Passw0rd!'),
      hash: jest.fn(async () => '$2a$10$hashed'),
    }));

    prismaMock = {
      user: {
        findUnique: jest.fn((args: { where?: UserWhere }) => routeUser(args)),
        create: jest.fn(),
        update: jest.fn().mockResolvedValue({}),
        delete: jest.fn().mockResolvedValue({}),
      },
      job: {
        findUnique: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      enterprise: {
        findUnique: jest.fn(({ where }: { where: { userId: string } }) =>
          where.userId === enterpriseUser.id
            ? Promise.resolve(activeEnterprise)
            : Promise.resolve(null),
        ),
      },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
      $transaction: jest.fn(),
    };

    const { JobModule } = await import('../src/job/job.module');
    const { PrismaModule } = await import('../src/prisma/prisma.module');
    const { AuthModule } = await import('../src/auth/auth.module');
    const { ConfigModule } = await import('@nestjs/config');
    const appConfig = (await import('../src/config/app.config')).default;
    const { PrismaService } = await import('../src/prisma/prisma.service');
    const { JwtRolesGuard } = await import('../src/auth/jwt-roles.guard');
    const { APP_GUARD } = await import('@nestjs/core');
    const { ValidationPipe } = await import('@nestjs/common');
    const { Test } = await import('@nestjs/testing');

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [appConfig], cache: true }),
        PrismaModule,
        JobModule,
        AuthModule,
      ],
      providers: [{ provide: APP_GUARD, useClass: JwtRolesGuard }],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaMock)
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
    adminToken = await login('admin01');
    enterpriseToken = await login('star-tech');
    studentToken = await login('2023123456');
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('企业发布岗位（P22）', () => {
    it('POST /api/jobs（SUBMIT）：提交进入待审核，企业信息取自认证资料', async () => {
      prismaMock.job.create.mockImplementation(({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve({ ...pendingJob, ...data }),
      );

      const res = await request(app.getHttpServer())
        .post('/api/jobs')
        .set('Authorization', `Bearer ${enterpriseToken}`)
        .send({ ...completeDto, action: 'SUBMIT' })
        .expect(200);

      expect(res.body.status).toBe('PENDING_REVIEW');
      expect(prismaMock.job.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            enterpriseId: activeEnterprise.id,
            companyName: '星辰科技有限公司',
            sourceType: 'MANUAL',
          }),
        }),
      );
    });

    it('POST /api/jobs（DRAFT）：保存草稿允许字段不完整', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/jobs')
        .set('Authorization', `Bearer ${enterpriseToken}`)
        .send({ title: '半成品岗位', action: 'DRAFT' })
        .expect(200);
      expect(res.body.status).toBe('DRAFT');
    });

    it('提交审核缺少薪资范围返回 400', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/jobs')
        .set('Authorization', `Bearer ${enterpriseToken}`)
        .send({
          ...completeDto,
          salaryMin: undefined,
          salaryMax: undefined,
          action: 'SUBMIT',
        })
        .expect(400);
      expect(res.body.message).toContain('薪资范围');
    });

    it('提交审核截止时间早于当前返回 400（F3-02）', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/jobs')
        .set('Authorization', `Bearer ${enterpriseToken}`)
        .send({
          ...completeDto,
          deadline: new Date(Date.now() - 24 * 3600 * 1000).toISOString(),
          action: 'SUBMIT',
        })
        .expect(400);
      expect(res.body.message).toContain('截止时间');
    });

    it('学生角色发布岗位返回 403（RBAC）', async () => {
      await request(app.getHttpServer())
        .post('/api/jobs')
        .set('Authorization', `Bearer ${studentToken}`)
        .send({ ...completeDto, action: 'DRAFT' })
        .expect(403);
    });
  });

  describe('企业岗位管理（P23）', () => {
    it('GET /api/jobs/mine：返回本企业岗位列表（不被 /:id 通配捕获）', async () => {
      prismaMock.$transaction.mockResolvedValue([
        1,
        [{ ...pendingJob, _count: { applications: 5 } }],
      ] as never);

      const res = await request(app.getHttpServer())
        .get('/api/jobs/mine')
        .set('Authorization', `Bearer ${enterpriseToken}`)
        .expect(200);

      expect(res.body.total).toBe(1);
      expect(res.body.items[0].applicationCount).toBe(5);
      // 读取前执行过期下架
      expect(prismaMock.job.updateMany).toHaveBeenCalled();
    });

    it('GET /api/jobs/mine?keyword=：按岗位名称关键字过滤（P23 查询增补）', async () => {
      prismaMock.$transaction.mockResolvedValue([0, []] as never);

      await request(app.getHttpServer())
        .get('/api/jobs/mine')
        .query({ keyword: '数据' })
        .set('Authorization', `Bearer ${enterpriseToken}`)
        .expect(200);

      expect(prismaMock.job.count).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ title: { contains: '数据' } }),
        }),
      );
    });

    it('PUT /api/jobs/:id：已发布岗位不可直接编辑（F3-03，须先下架）', async () => {
      prismaMock.job.findUnique.mockResolvedValue(publishedJob);
      const res = await request(app.getHttpServer())
        .put(`/api/jobs/${publishedJob.id}`)
        .set('Authorization', `Bearer ${enterpriseToken}`)
        .send({ title: '改名', action: 'DRAFT' })
        .expect(400);
      expect(res.body.message).toContain('先下架');
    });

    it('PUT /api/jobs/:id：草稿可编辑并直接提交审核', async () => {
      prismaMock.job.findUnique.mockResolvedValue({ ...pendingJob, status: 'DRAFT' });
      prismaMock.job.update.mockResolvedValue({ ...pendingJob, status: 'PENDING_REVIEW' });

      const res = await request(app.getHttpServer())
        .put(`/api/jobs/${pendingJob.id}`)
        .set('Authorization', `Bearer ${enterpriseToken}`)
        .send({ ...completeDto, action: 'SUBMIT' })
        .expect(200);
      expect(res.body.status).toBe('PENDING_REVIEW');
    });

    it('POST /api/jobs/:id/submit：驳回岗位重新提交后清除驳回理由', async () => {
      prismaMock.job.findUnique.mockResolvedValue({
        ...pendingJob,
        status: 'REJECTED',
        rejectionReason: '薪资范围不规范',
      });
      prismaMock.job.update.mockResolvedValue({ ...pendingJob, status: 'PENDING_REVIEW' });

      const res = await request(app.getHttpServer())
        .post(`/api/jobs/${pendingJob.id}/submit`)
        .set('Authorization', `Bearer ${enterpriseToken}`)
        .expect(200);
      expect(res.body.status).toBe('PENDING_REVIEW');
      expect(prismaMock.job.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: 'PENDING_REVIEW', rejectionReason: null }),
        }),
      );
    });

    it('POST /api/jobs/:id/offline：已发布岗位下架成功（F3-04）', async () => {
      prismaMock.job.findUnique.mockResolvedValue(publishedJob);
      prismaMock.job.update.mockResolvedValue({ ...publishedJob, status: 'OFFLINE' });

      const res = await request(app.getHttpServer())
        .post(`/api/jobs/${publishedJob.id}/offline`)
        .set('Authorization', `Bearer ${enterpriseToken}`)
        .expect(200);
      expect(res.body.status).toBe('OFFLINE');
    });

    it('POST /api/jobs/:id/offline：草稿岗位不可下架', async () => {
      prismaMock.job.findUnique.mockResolvedValue(pendingJob);
      await request(app.getHttpServer())
        .post(`/api/jobs/${pendingJob.id}/offline`)
        .set('Authorization', `Bearer ${enterpriseToken}`)
        .expect(400);
    });
  });

  describe('就业办岗位审核（P43，F8-04）', () => {
    it('GET /api/jobs/admin：审核列表（企业角色访问返回 403）', async () => {
      prismaMock.$transaction.mockResolvedValue([
        1,
        [{ ...pendingJob, _count: { applications: 0 }, crawlSource: null }],
      ] as never);

      const res = await request(app.getHttpServer())
        .get('/api/jobs/admin')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(res.body.items[0].title).toBe('Java开发工程师');

      await request(app.getHttpServer())
        .get('/api/jobs/admin')
        .set('Authorization', `Bearer ${enterpriseToken}`)
        .expect(403);
    });

    it('POST /api/jobs/admin/:id/review：通过后入库 PUBLISHED 并记录发布时间', async () => {
      prismaMock.job.findUnique.mockResolvedValue(pendingJob);
      prismaMock.job.update.mockResolvedValue({ ...pendingJob, status: 'PUBLISHED' });

      const res = await request(app.getHttpServer())
        .post(`/api/jobs/admin/${pendingJob.id}/review`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ result: 'APPROVE' })
        .expect(200);

      expect(res.body.status).toBe('PUBLISHED');
      expect(prismaMock.job.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: 'PUBLISHED', publishedAt: expect.any(Date) }),
        }),
      );
    });

    it('POST /api/jobs/admin/:id/review：驳回理由必填（400）', async () => {
      prismaMock.job.findUnique.mockResolvedValue(pendingJob);
      await request(app.getHttpServer())
        .post(`/api/jobs/admin/${pendingJob.id}/review`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ result: 'REJECT' })
        .expect(400);
    });

    it('POST /api/jobs/admin/:id/review：驳回落库理由', async () => {
      prismaMock.job.findUnique.mockResolvedValue(pendingJob);
      prismaMock.job.update.mockResolvedValue({
        ...pendingJob,
        status: 'REJECTED',
        rejectionReason: '职责描述过于简单',
      });

      const res = await request(app.getHttpServer())
        .post(`/api/jobs/admin/${pendingJob.id}/review`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ result: 'REJECT', reason: '职责描述过于简单' })
        .expect(200);
      expect(res.body.status).toBe('REJECTED');
      expect(prismaMock.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ action: 'job.review.reject', result: 'REJECTED' }),
        }),
      );
    });

    it('非待审核岗位重复审核返回 400', async () => {
      prismaMock.job.findUnique.mockResolvedValue(publishedJob);
      await request(app.getHttpServer())
        .post(`/api/jobs/admin/${publishedJob.id}/review`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ result: 'APPROVE' })
        .expect(400);
    });
  });

  describe('岗位库（P30，F4-01~04；2026-12 收紧为学生/就业办/系统管理员可见）', () => {
    it('RBAC：匿名 401、企业 403（企业无岗位库浏览权限）', async () => {
      await request(app.getHttpServer()).get('/api/jobs').expect(401);
      await request(app.getHttpServer())
        .get('/api/jobs')
        .set('Authorization', `Bearer ${enterpriseToken}`)
        .expect(403);
      await request(app.getHttpServer()).get(`/api/jobs/${publishedJob.id}`).expect(401);
      await request(app.getHttpServer())
        .get(`/api/jobs/${publishedJob.id}`)
        .set('Authorization', `Bearer ${enterpriseToken}`)
        .expect(403);
    });

    it('GET /api/jobs：学生可见，仅返回已发布岗位并标注来源', async () => {
      prismaMock.$transaction.mockResolvedValue([
        2,
        [
          { ...publishedJob, crawlSource: null },
          {
            ...publishedJob,
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4',
            title: '嵌入式软件工程师',
            sourceType: 'CRAWLED',
            crawlSourceId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
            crawlSource: { name: '国家大学生就业服务平台' },
          },
        ],
      ] as never);

      const res = await request(app.getHttpServer())
        .get('/api/jobs')
        .query({ page: 1, pageSize: 10 })
        .set('Authorization', `Bearer ${studentToken}`)
        .expect(200);

      expect(res.body.total).toBe(2);
      expect(res.body.items[0].source.label).toBe('手工发布');
      expect(res.body.items[1].source.label).toBe('抓取 · 国家大学生就业服务平台');
      expect(prismaMock.job.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ status: 'PUBLISHED' }),
        }),
      );
    });

    it('GET /api/jobs/:id：学生可看已发布岗位详情（过期返回 404）', async () => {
      prismaMock.job.findUnique.mockImplementation(({ where }: { where: { id: string } }) =>
        Promise.resolve(
          where.id === publishedJob.id
            ? { ...publishedJob, crawlSource: null }
            : where.id === expiredJob.id
              ? { ...expiredJob, crawlSource: null }
              : null,
        ),
      );

      const ok = await request(app.getHttpServer())
        .get(`/api/jobs/${publishedJob.id}`)
        .set('Authorization', `Bearer ${studentToken}`)
        .expect(200);
      expect(ok.body.title).toBe('数据分析师');
      expect(ok.body.description).toBeDefined();

      await request(app.getHttpServer())
        .get(`/api/jobs/${expiredJob.id}`)
        .set('Authorization', `Bearer ${studentToken}`)
        .expect(404);
      await request(app.getHttpServer())
        .get('/api/jobs/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')
        .set('Authorization', `Bearer ${studentToken}`)
        .expect(404);
    });
  });
});
