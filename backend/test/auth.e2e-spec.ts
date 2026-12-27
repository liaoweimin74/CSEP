import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

describe('Auth (e2e, in-process, mocked Prisma)', () => {
  let app: INestApplication;
  let prismaMock: {
    user: {
      findUnique: jest.Mock;
      update: jest.Mock;
    };
    student: { findUnique: jest.Mock };
    enterprise: { findUnique: jest.Mock };
  };

  const activeStudent = {
    id: '11111111-1111-1111-1111-111111111111',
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

  beforeAll(async () => {
    process.env.JWT_SECRET = 'e2e-test-secret';
    process.env.JWT_EXPIRES_IN = '1h';
    process.env.JWT_REFRESH_EXPIRES_IN = '7d';

    // bcrypt.compare：仅 Passw0rd! 通过
    jest.mock('bcryptjs', () => ({
      compare: jest.fn(async (plain: string) => plain === 'Passw0rd!'),
    }));

    prismaMock = {
      user: {
        findUnique: jest.fn(),
        update: jest.fn().mockResolvedValue({}),
      },
      student: { findUnique: jest.fn().mockResolvedValue({ studentNo: '2023123456' }) },
      enterprise: { findUnique: jest.fn().mockResolvedValue(null) },
    };

    const { AppModule } = await import('../src/app.module');
    const { PrismaService } = await import('../src/prisma/prisma.service');
    const { Test } = await import('@nestjs/testing');

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaMock)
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
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('POST /api/auth/login', () => {
    it('学生正确密码登录返回双 token 与角色', async () => {
      prismaMock.user.findUnique.mockResolvedValue(activeStudent);
      const res = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ username: '2023123456', password: 'Passw0rd!' })
        .expect(200);

      expect(res.body.accessToken).toBeTruthy();
      expect(res.body.refreshToken).toBeTruthy();
      expect(res.body.user).toMatchObject({
        id: activeStudent.id,
        username: '2023123456',
        role: 'STUDENT',
        name: '张明',
      });
    });

    it('密码错误返回 401 并递增失败计数', async () => {
      prismaMock.user.findUnique.mockResolvedValue(activeStudent);
      const res = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ username: '2023123456', password: 'wrong' })
        .expect(401);
      expect(res.body.message).toContain('用户名或密码错误');
      expect(prismaMock.user.update).toHaveBeenCalled();
    });

    it('待审核账号登录返回 401', async () => {
      prismaMock.user.findUnique.mockResolvedValue({ ...activeStudent, status: 'PENDING_REVIEW' });
      const res = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ username: '2023123456', password: 'Passw0rd!' })
        .expect(401);
      expect(res.body.message).toContain('审核');
    });

    it('缺少参数返回 400', async () => {
      await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ username: 'x' })
        .expect(400);
    });
  });

  describe('JWT + RBAC 守卫链', () => {
    let accessToken: string;
    let refreshToken: string;

    beforeAll(async () => {
      prismaMock.user.findUnique.mockImplementation(({ username }: { username?: string }) =>
        Promise.resolve(
          username
            ? activeStudent
            : { ...activeStudent, id: '22222222-2222-2222-2222-222222222222' },
        ),
      );
      const res = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ username: '2023123456', password: 'Passw0rd!' });
      accessToken = res.body.accessToken;
      refreshToken = res.body.refreshToken;
      expect(accessToken).toBeTruthy();
    });

    it('/auth/me 无 token 返回 401', async () => {
      const res = await request(app.getHttpServer()).get('/api/auth/me').expect(401);
      expect(res.body.message).toBeTruthy();
    });

    it('/auth/me 有效 access token 返回当前用户（含学号简况）', async () => {
      // findActiveById 按 id 查询
      prismaMock.user.findUnique.mockImplementation(
        ({ where }: { where: { id?: string; username?: string } }) =>
          Promise.resolve(where?.username ? activeStudent : activeStudent),
      );
      const res = await request(app.getHttpServer())
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      expect(res.body).toMatchObject({
        id: activeStudent.id,
        role: 'STUDENT',
        studentNo: '2023123456',
      });
    });

    it('refresh token 不能访问业务接口（type 校验）', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${refreshToken}`)
        .expect(401);
      expect(JSON.stringify(res.body)).toContain('token');
    });

    it('伪造 token 返回 401', async () => {
      await request(app.getHttpServer())
        .get('/api/auth/me')
        .set('Authorization', 'Bearer fake.token.here')
        .expect(401);
    });

    it('POST /auth/refresh 轮换双 token', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/auth/refresh')
        .send({ refreshToken })
        .expect(200);
      expect(res.body.accessToken).toBeTruthy();
      expect(res.body.refreshToken).toBeTruthy();
      // 新 token 可用
      prismaMock.user.findUnique.mockResolvedValue(activeStudent);
      await request(app.getHttpServer())
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${res.body.accessToken}`)
        .expect(200);
    });
  });

  describe('角色状态对 token 有效性的影响', () => {
    it('账号被禁用后，旧 access token 立即失效（validate 回查状态）', async () => {
      prismaMock.user.findUnique.mockResolvedValue(activeStudent);
      const login = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ username: '2023123456', password: 'Passw0rd!' });
      const token = login.body.accessToken;

      // 账号随后被禁用：findActiveById 找不到 ACTIVE 用户
      prismaMock.user.findUnique.mockResolvedValue({ ...activeStudent, status: 'DISABLED' });
      const res = await request(app.getHttpServer())
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${token}`)
        .expect(401);
      expect(res.body.message).toContain('账号不可用');
    });
  });
});
