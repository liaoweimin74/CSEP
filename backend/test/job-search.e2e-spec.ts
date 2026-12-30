import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

/**
 * T10 岗位搜索 e2e（in-process，mock Prisma）：
 * 覆盖 GET /api/jobs/search —— tsvector 全文检索参数、多条件筛选、
 * 匹配度/时间/薪资排序、分页，以及登录学生的匹配结果联查（P13/P14）。
 * 权限口径（2026-12）：登录可见，仅 STUDENT/EMPLOYMENT_ADMIN/SYSTEM_ADMIN
 * （企业与匿名被拒）——与岗位库一致。
 *
 * 与 job.e2e-spec.ts 同构：自行组装测试模块（JobModule + PrismaModule + AuthModule
 * + 全局 JWT/RBAC 守卫），PrismaService 以 mock 替身注入。
 */
describe('Job search (e2e, in-process, mocked Prisma)', () => {
  let app: INestApplication;
  let studentToken: string;
  let adminToken: string;
  let enterpriseToken: string;

  const studentUserId = '66666666-6666-4666-8666-666666666666';
  const adminUserId = '55555555-5555-4555-8555-555555555555';
  const enterpriseUserId = '44444444-4444-4444-8444-444444444444';

  const studentUser = {
    id: studentUserId,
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

  const adminUser = {
    id: adminUserId,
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
    id: enterpriseUserId,
    username: 'star-tech',
    passwordHash: '$2a$10$mock',
    role: 'ENTERPRISE',
    status: 'ACTIVE',
    name: '星辰科技',
    email: null,
    failedLoginAttempts: 0,
    lockedUntil: null,
    lastLoginAt: null,
  };

  const searchRow = {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
    title: '数据分析师',
    company_name: '云图数据',
    salary_min: 18000,
    salary_max: 30000,
    location: '深圳市南山区',
    city: '深圳',
    education_requirement: 'MASTER',
    major_requirement: null,
    skill_tags: ['Python', 'SQL'],
    employment_type: 'FULL_TIME',
    deadline: new Date('2026-08-01'),
    published_at: new Date('2026-06-01'),
    source_type: 'CRAWLED',
    source_name: '国家大学生就业服务平台',
  };

  type UserWhere = { username?: string; email?: string; id?: string };

  let prismaMock: {
    user: { findUnique: jest.Mock; create: jest.Mock; update: jest.Mock; delete: jest.Mock };
    job: { updateMany: jest.Mock };
    enterprise: { findUnique: jest.Mock };
    auditLog: { create: jest.Mock };
    $transaction: jest.Mock;
    $queryRaw: jest.Mock;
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
        findUnique: jest.fn(({ where }: { where?: UserWhere }) => {
          const w = where ?? {};
          if (w.username === '2023123456' || w.id === studentUserId) {
            return Promise.resolve(studentUser);
          }
          if (w.username === 'admin01' || w.id === adminUserId) {
            return Promise.resolve(adminUser);
          }
          if (w.username === 'star-tech' || w.id === enterpriseUserId) {
            return Promise.resolve(enterpriseUser);
          }
          return Promise.resolve(null);
        }),
        create: jest.fn(),
        update: jest.fn().mockResolvedValue({}),
        delete: jest.fn().mockResolvedValue({}),
      },
      job: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      enterprise: {
        findUnique: jest.fn().mockResolvedValue(null),
      },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
      $transaction: jest.fn(),
      $queryRaw: jest.fn(),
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

    const studentLogin = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ username: '2023123456', password: 'Passw0rd!' });
    expect(studentLogin.status).toBe(200);
    studentToken = studentLogin.body.accessToken as string;

    const adminLogin = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ username: 'admin01', password: 'Passw0rd!' });
    expect(adminLogin.status).toBe(200);
    adminToken = adminLogin.body.accessToken as string;

    const enterpriseLogin = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ username: 'star-tech', password: 'Passw0rd!' });
    expect(enterpriseLogin.status).toBe(200);
    enterpriseToken = enterpriseLogin.body.accessToken as string;
  });

  afterAll(async () => {
    await app?.close();
  });

  /** 取「岗位条目」原生 SQL（每次请求产生两次调用：count 在前、条目在后） */
  const itemsSql = (): { text: string; values: unknown[] } => {
    const calls = prismaMock.$queryRaw.mock.calls as Array<[{ text: string; values: unknown[] }]>;
    return calls[calls.length - 1][0];
  };

  it('RBAC：匿名 401、企业 403（岗位库同口径，企业无岗位库浏览权限）', async () => {
    await request(app.getHttpServer()).get('/api/jobs/search').expect(401);
    await request(app.getHttpServer())
      .get('/api/jobs/search')
      .set('Authorization', `Bearer ${enterpriseToken}`)
      .expect(403);
  });

  it('非学生登录（就业办）：默认按发布时间排序，来源标签与分页正确', async () => {
    prismaMock.$transaction.mockResolvedValue([[{ count: 1 }], [searchRow]] as never);

    const res = await request(app.getHttpServer())
      .get('/api/jobs/search')
      .query({ page: 1, pageSize: 10 })
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(res.body.total).toBe(1);
    expect(res.body.items[0].title).toBe('数据分析师');
    expect(res.body.items[0].source.label).toBe('抓取 · 国家大学生就业服务平台');
    expect(res.body.items[0].matchScore).toBeNull();
    expect(itemsSql().text).toContain("j.status = 'PUBLISHED'");
    expect(itemsSql().text).toContain('j.published_at DESC NULLS LAST');
    expect(itemsSql().text).not.toContain('match_results');
    // 读取前执行懒惰过期下架
    expect(prismaMock.job.updateMany).toHaveBeenCalled();
  });

  it('登录学生：联查 match_results 并返回匹配度/理由（Decimal 转数值）', async () => {
    prismaMock.$transaction.mockResolvedValue([
      [{ count: 1 }],
      [{ ...searchRow, matchScore: '87.50', matchReason: '技能覆盖 4/5 项' }],
    ] as never);

    const res = await request(app.getHttpServer())
      .get('/api/jobs/search')
      .query({ sort: 'MATCH', page: 1, pageSize: 10 })
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(200);

    expect(res.body.items[0].matchScore).toBe(87.5);
    expect(res.body.items[0].matchReason).toBe('技能覆盖 4/5 项');

    const sql = itemsSql();
    expect(sql.text).toContain('LEFT JOIN "match_results"');
    expect(sql.text).toContain('"matchScore" DESC NULLS LAST');
    expect(sql.values).toContain(studentUserId);
  });

  it('关键字进入 tsquery（前缀匹配 + ILIKE 兜底）', async () => {
    prismaMock.$transaction.mockResolvedValue([[{ count: 0 }], []] as never);

    await request(app.getHttpServer())
      .get('/api/jobs/search')
      .query({ keyword: 'Java 开发', page: 1, pageSize: 10 })
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const sql = itemsSql();
    expect(sql.text).toContain('j.search_vector @@');
    expect(sql.text).toContain('j.title ILIKE');
    expect(sql.values).toContain('java:* & 开发:*');
  });

  it('筛选参数进入 SQL：城市/学历/专业/来源/薪资/发布时间', async () => {
    prismaMock.$transaction.mockResolvedValue([[{ count: 0 }], []] as never);

    await request(app.getHttpServer())
      .get('/api/jobs/search')
      .query({
        city: '深圳',
        educationRequirement: 'BACHELOR',
        major: '计算机',
        sourceType: 'CRAWLED',
        employmentType: 'FULL_TIME',
        salaryMin: 10000,
        salaryMax: 30000,
        publishedFrom: '2026-12-01',
        publishedTo: '2026-12-31',
        page: 1,
        pageSize: 10,
      })
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const sql = itemsSql();
    expect(sql.text).toContain('j.city =');
    expect(sql.text).toContain('j.education_requirement::text =');
    expect(sql.text).toContain('j.major_requirement ILIKE');
    expect(sql.text).toContain('j.source_type::text =');
    expect(sql.text).toContain('j.employment_type::text =');
    expect(sql.text).toContain('j.salary_max >=');
    expect(sql.text).toContain('j.salary_min <=');
    expect(sql.text).toContain('j.published_at >=');
    expect(sql.text).toContain('j.published_at <=');
    expect(sql.values).toContain('深圳');
    expect(sql.values).toContain('CRAWLED');
  });

  it('非法排序与超限分页返回 400', async () => {
    await request(app.getHttpServer())
      .get('/api/jobs/search')
      .query({ sort: 'BOGUS' })
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);

    await request(app.getHttpServer())
      .get('/api/jobs/search')
      .query({ pageSize: 100 })
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);
  });
});
