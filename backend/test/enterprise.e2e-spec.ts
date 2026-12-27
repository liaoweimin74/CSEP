import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

/**
 * T05 企业注册认证全流程 e2e（in-process，mock Prisma 与 MinIO）：
 * 覆盖 营业执照上传 → 注册提交待审核 → 就业办列表/详情 → 通过/驳回（理由必填）→ RBAC。
 *
 * 说明：app.module.ts 为共享文件（由协调会话统一接线 EnterpriseModule），
 * e2e 在此自行组装测试模块：EnterpriseModule + PrismaModule + AuthModule + 全局 JWT/RBAC 守卫。
 * user.findUnique 统一按 where 条件路由（登录按 username、JWT validate 按 id）。
 */
describe('Enterprise (e2e, in-process, mocked Prisma/MinIO)', () => {
  let app: INestApplication;
  let adminToken: string;
  let enterpriseToken: string;

  const licenseKey = 'licenses/11111111-1111-4111-8111-111111111111.png';

  const pendingEnterprise = {
    id: '33333333-3333-4333-8333-333333333333',
    userId: '34333333-3333-4333-8333-333333333333',
    name: '星辰科技有限公司',
    unifiedSocialCreditCode: '91110108MA00XXXX1A',
    industry: '互联网/信息技术',
    scale: 'SIZE_100_500',
    contactName: '陈HR',
    contactPhone: '010-88886666',
    description: null,
    website: null,
    businessLicenseKey: licenseKey,
    businessLicenseName: 'license.png',
    businessLicenseMimeType: 'image/png',
    businessLicenseUploadedAt: new Date('2026-01-01'),
    status: 'PENDING_REVIEW',
    rejectionReason: null,
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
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

  const activeEnterpriseUser = {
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

  type UserWhere = { username?: string; email?: string; id?: string };

  let prismaMock: {
    user: { findUnique: jest.Mock; create: jest.Mock; update: jest.Mock; delete: jest.Mock };
    enterprise: {
      findUnique: jest.Mock;
      findMany: jest.Mock;
      count: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
    };
    auditLog: { create: jest.Mock };
    $transaction: jest.Mock;
  };

  /** user.findUnique 统一路由：登录按 username、JWT validate 按 id、注册查重返回 null */
  const routeUser = (args: { where?: UserWhere }) => {
    const where = args.where ?? {};
    if (where.username === 'admin01') return Promise.resolve(adminUser);
    if (where.username === 'star-tech') return Promise.resolve(activeEnterpriseUser);
    if (where.id === adminUser.id) return Promise.resolve(adminUser);
    if (where.id === activeEnterpriseUser.id) return Promise.resolve(activeEnterpriseUser);
    return Promise.resolve(null);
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
      enterprise: {
        findUnique: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn(),
        update: jest.fn().mockResolvedValue({}),
      },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
      $transaction: jest.fn(),
    };

    const { EnterpriseModule } = await import('../src/enterprise/enterprise.module');
    const { PrismaModule } = await import('../src/prisma/prisma.module');
    const { AuthModule } = await import('../src/auth/auth.module');
    const { ConfigModule } = await import('@nestjs/config');
    const appConfig = (await import('../src/config/app.config')).default;
    const { PrismaService } = await import('../src/prisma/prisma.service');
    const { MinioStorageService } = await import('../src/enterprise/minio-storage.service');
    const { JwtRolesGuard } = await import('../src/auth/jwt-roles.guard');
    const { APP_GUARD } = await import('@nestjs/core');
    const { Test } = await import('@nestjs/testing');

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [appConfig], cache: true }),
        PrismaModule,
        EnterpriseModule,
        AuthModule,
      ],
      providers: [{ provide: APP_GUARD, useClass: JwtRolesGuard }],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaMock)
      .overrideProvider(MinioStorageService)
      .useValue({
        putObject: jest.fn().mockResolvedValue(undefined),
        presignedGetUrl: jest.fn().mockResolvedValue('https://minio.example.com/signed'),
        onModuleInit: jest.fn(),
      })
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new (await import('@nestjs/common')).ValidationPipe({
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
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('POST /api/enterprise/licenses（营业执照上传）', () => {
    it('JPG/PNG/PDF 内的文件上传成功并返回对象 Key', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/enterprise/licenses')
        .attach('file', Buffer.from('png-bytes'), 'license.png')
        .expect(200);
      expect(res.body.objectKey).toMatch(/^licenses\/[0-9a-f-]{36}\.png$/);
      expect(res.body.mimeType).toBe('image/png');
    });

    it('不支持的文件类型返回 400', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/enterprise/licenses')
        .attach('file', Buffer.from('zip-bytes'), 'license.zip')
        .expect(400);
      expect(res.body.message).toContain('JPG/PNG/PDF');
    });

    it('缺少文件返回 400', async () => {
      await request(app.getHttpServer()).post('/api/enterprise/licenses').expect(400);
    });
  });

  describe('POST /api/enterprise/register（注册提交待审核）', () => {
    const dto = {
      username: 'new-corp',
      password: 'Passw0rd1',
      name: '测试科技有限公司',
      // 合法 18 位统一社会信用代码（校验位字符集 0-9A-HJ-NPQRTUWXY）
      unifiedSocialCreditCode: '91110108MA00XXXX1B',
      industry: '互联网/信息技术',
      scale: 'SIZE_100_500',
      contactName: '王经理',
      contactPhone: '010-12345678',
      license: {
        objectKey: licenseKey,
        fileName: 'license.png',
        mimeType: 'image/png',
        size: 1024,
      },
    };

    it('注册成功进入待审核', async () => {
      // 唯一性查重：routeUser 对未知 username/email 返回 null；企业侧查重返回 null
      prismaMock.enterprise.findUnique.mockResolvedValue(null);
      prismaMock.user.create.mockResolvedValue({ id: 'u-new', username: dto.username });
      prismaMock.enterprise.create.mockResolvedValue({ id: 'e-new', status: 'PENDING_REVIEW' });

      const res = await request(app.getHttpServer())
        .post('/api/enterprise/register')
        .send(dto)
        .expect(200);

      expect(res.body.status).toBe('PENDING_REVIEW');
      expect(res.body.message).toContain('等待就业办审核');
      expect(prismaMock.enterprise.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: 'PENDING_REVIEW',
            businessLicenseKey: licenseKey,
          }),
        }),
      );
      expect(prismaMock.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ action: 'enterprise.register' }),
        }),
      );
    });

    it('缺少营业执照元信息返回 400', async () => {
      const withoutLicense = { ...dto };
      delete (withoutLicense as { license?: unknown }).license;
      await request(app.getHttpServer())
        .post('/api/enterprise/register')
        .send(withoutLicense)
        .expect(400);
    });

    it('非法统一社会信用代码返回 400', async () => {
      await request(app.getHttpServer())
        .post('/api/enterprise/register')
        .send({ ...dto, unifiedSocialCreditCode: 'BAD-CODE' })
        .expect(400);
    });

    it('弱密码（无数字）返回 400', async () => {
      await request(app.getHttpServer())
        .post('/api/enterprise/register')
        .send({ ...dto, password: 'abcdefgh' })
        .expect(400);
    });
  });

  describe('GET /api/enterprise/admin（就业办审核列表，RBAC）', () => {
    it('就业办可访问，返回分页列表', async () => {
      prismaMock.$transaction.mockResolvedValue([
        1,
        [
          {
            ...pendingEnterprise,
            user: { username: 'star-tech', email: null, status: 'PENDING_REVIEW' },
          },
        ],
      ]);
      const res = await request(app.getHttpServer())
        .get('/api/enterprise/admin?status=PENDING_REVIEW')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(res.body.total).toBe(1);
      expect(res.body.items[0].license.objectKey).toBe(licenseKey);
    });

    it('企业账号访问审核列表返回 403', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/enterprise/admin')
        .set('Authorization', `Bearer ${enterpriseToken}`)
        .expect(403);
      expect(res.body.message).toContain('EMPLOYMENT_ADMIN');
    });

    it('未登录返回 401', async () => {
      await request(app.getHttpServer()).get('/api/enterprise/admin').expect(401);
    });
  });

  describe('GET /api/enterprise/admin/:id（详情含执照预签名 URL）', () => {
    it('就业办查看详情返回预签名 URL', async () => {
      prismaMock.enterprise.findUnique.mockResolvedValue({
        ...pendingEnterprise,
        user: { username: 'star-tech', name: '陈HR', email: null, status: 'PENDING_REVIEW' },
      });
      const res = await request(app.getHttpServer())
        .get(`/api/enterprise/admin/${pendingEnterprise.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(res.body.license.url).toBe('https://minio.example.com/signed');
    });
  });

  describe('POST /api/enterprise/admin/:id/review（通过/驳回）', () => {
    it('驳回不带理由返回 400', async () => {
      await request(app.getHttpServer())
        .post(`/api/enterprise/admin/${pendingEnterprise.id}/review`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ result: 'REJECT' })
        .expect(400);
    });

    it('驳回带理由：企业与账号状态变为 REJECTED', async () => {
      prismaMock.enterprise.findUnique.mockResolvedValue(pendingEnterprise);
      const txUpdate = jest
        .fn()
        .mockResolvedValue({ id: pendingEnterprise.id, status: 'REJECTED' });
      prismaMock.$transaction.mockImplementation(
        (fn: (tx: unknown) => Promise<unknown>) =>
          fn({ enterprise: { update: txUpdate }, user: { update: jest.fn() } }) as never,
      );

      const res = await request(app.getHttpServer())
        .post(`/api/enterprise/admin/${pendingEnterprise.id}/review`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ result: 'REJECT', reason: '营业执照与名称不一致' })
        .expect(200);
      expect(res.body.status).toBe('REJECTED');
      expect(res.body.message).toContain('营业执照与名称不一致');
      expect(txUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: 'REJECTED',
            rejectionReason: '营业执照与名称不一致',
          }),
        }),
      );
      expect(prismaMock.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ action: 'enterprise.review.reject' }),
        }),
      );
    });

    it('通过：状态变为 ACTIVE', async () => {
      prismaMock.enterprise.findUnique.mockResolvedValue(pendingEnterprise);
      const txUpdate = jest.fn().mockResolvedValue({ id: pendingEnterprise.id, status: 'ACTIVE' });
      prismaMock.$transaction.mockImplementation(
        (fn: (tx: unknown) => Promise<unknown>) =>
          fn({ enterprise: { update: txUpdate }, user: { update: jest.fn() } }) as never,
      );

      const res = await request(app.getHttpServer())
        .post(`/api/enterprise/admin/${pendingEnterprise.id}/review`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ result: 'APPROVE' })
        .expect(200);
      expect(res.body.status).toBe('ACTIVE');
      expect(prismaMock.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ action: 'enterprise.review.approve' }),
        }),
      );
    });

    it('非就业办角色审核返回 403', async () => {
      await request(app.getHttpServer())
        .post(`/api/enterprise/admin/${pendingEnterprise.id}/review`)
        .set('Authorization', `Bearer ${enterpriseToken}`)
        .send({ result: 'APPROVE' })
        .expect(403);
    });
  });

  describe('GET /api/enterprise/me（企业端自查）', () => {
    it('企业账号可查询自身认证状态与驳回理由', async () => {
      prismaMock.enterprise.findUnique.mockResolvedValue({
        ...pendingEnterprise,
        status: 'REJECTED',
        rejectionReason: '执照模糊',
        user: { username: 'star-tech', email: null, status: 'REJECTED' },
      });
      const res = await request(app.getHttpServer())
        .get('/api/enterprise/me')
        .set('Authorization', `Bearer ${enterpriseToken}`)
        .expect(200);
      expect(res.body.status).toBe('REJECTED');
      expect(res.body.rejectionReason).toBe('执照模糊');
    });

    it('未登录返回 401', async () => {
      await request(app.getHttpServer()).get('/api/enterprise/me').expect(401);
    });
  });
});
