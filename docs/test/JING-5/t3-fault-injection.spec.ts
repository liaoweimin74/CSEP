import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { randomUUID } from 'crypto';
import request = require('supertest');
import * as jwt from 'jsonwebtoken';
import { AppModule } from '../../../backend/src/app.module';
import { GraduationMatchService } from '../../../backend/src/student/graduation-match.service';
import { PrismaService } from '../../../backend/src/prisma/prisma.service';

const EVENT_KEY = 't17.graduation_auto_enable:2027';
const JOB_STAR = 'd6aa02ea-5844-4049-8bcc-8dccf046c7fb';

class FaultInjectableGraduationMatchService extends GraduationMatchService {
  faultEnabled = true;
  async ensureAutoEnabledForUser(userId: string, now: Date = new Date()): Promise<void> {
    if (this.faultEnabled) {
      throw new Error('T3_FAULT_INJECTION: ensureAutoEnabledForUser timeout');
    }
    return super.ensureAutoEnabledForUser(userId, now);
  }
}

describe('T3 TC-I-T17-037 故障注入：B-1 兜底异常降级', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let faultService: FaultInjectableGraduationMatchService;
  const userId = randomUUID();
  const studentNo = `T3FAULT${Date.now().toString(36)}`;
  let token: string;

  beforeAll(async () => {
    process.env.DATABASE_URL =
      'postgresql://csep:csep_t3_verify@127.0.0.1:5433/csep?schema=public';
    process.env.REDIS_URL = 'redis://127.0.0.1:6379';
    process.env.JWT_SECRET = 't3-local-verify-secret';
    process.env.MATCH_QUEUE_ENABLED = 'false';
    process.env.MATCH_QUEUE_ENABLED = 'false';
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(GraduationMatchService)
      .useClass(FaultInjectableGraduationMatchService)
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }),
    );
    await app.init();
    faultService = moduleRef.get(GraduationMatchService) as FaultInjectableGraduationMatchService;
    prisma = moduleRef.get(PrismaService);
    const user = await prisma.user.create({
      data: {
        id: userId,
        username: studentNo,
        passwordHash: 'x',
        role: 'STUDENT',
        status: 'ACTIVE',
        name: 'T3故障注入学生',
        email: `${studentNo.toLowerCase()}@university.edu.cn`,
      },
    });
    await prisma.student.create({
      data: {
        userId: user.id,
        studentNo,
        name: user.name,
        major: '计算机科学与技术',
        degree: 'BACHELOR',
        gradeStage: 'BACHELOR_4',
        enrollmentYear: 2023,
        graduationYear: 2027,
        privacyLevel: 'VISIBLE_TO_ENTERPRISE',
        matchEnabled: false,
        matchAutoEnabled: false,
      },
    });
    token = jwt.sign(
      { sub: userId, username: studentNo, role: 'STUDENT', name: user.name, type: 'access' },
      't3-local-verify-secret',
      { expiresIn: '1h' },
    );
    await request(app.getHttpServer())
      .get('/api/match/me/jobs')
      .set('Authorization', `Bearer ${token}`);
    // 重置夹具至未开启态（上一步可能已触发自动开启；故障注入前置要求无 eventKey）
    await prisma.notification.deleteMany({ where: { userId } });
    await prisma.auditLog.deleteMany({ where: { targetId: userId } });
    await prisma.student.update({
      where: { userId },
      data: { matchEnabled: false, matchAutoEnabled: false, matchEnabledAt: null },
    });
    faultService.faultEnabled = true;
  });

  afterAll(async () => {
    await prisma?.notification.deleteMany({ where: { userId } });
    await prisma?.auditLog.deleteMany({ where: { targetId: userId } });
    await prisma?.student.deleteMany({ where: { userId } });
    await prisma?.user.deleteMany({ where: { id: userId } });
    await app?.close();
  });

  it('故障注入下返回未开启态 DTO 且不写通知/审计；解除注入后同一进程再次调用恢复自动开启', async () => {
    const warnSpy = jest.spyOn(
      (require('@nestjs/common').Logger.prototype as unknown as { warn: (...args: unknown[]) => void }),
      'warn',
    );
    const r1 = await request(app.getHttpServer())
      .get('/api/match/me/jobs')
      .set('Authorization', `Bearer ${token}`);
    expect(r1.status).toBe(200);
    expect(r1.body.matchEnabled).toBe(false);
    expect(r1.body.hint).toBe('进入毕业学年自动开启，可手动提前开启');
    expect(r1.body.items.length).toBeGreaterThan(0);
    expect(r1.body.items.every((x: { matchId: unknown; matchScore: unknown; reason: unknown; computedAt: unknown }) =>
      x.matchId === null && x.matchScore === null && x.reason === null && x.computedAt === null)).toBe(true);
    expect(warnSpy.mock.calls.some(c => String(c[0]).includes('match jobs 惰性兜底失败'))).toBe(true);
    const notifDuringFault = await prisma.notification.count({
      where: { userId, metadata: { path: ['eventKey'], equals: EVENT_KEY } },
    });
    expect(notifDuringFault).toBe(0);

    // 解除注入（同一进程、同一 TestingModule 实例）
    faultService.faultEnabled = false;
    const r2 = await request(app.getHttpServer())
      .get('/api/match/me/jobs')
      .set('Authorization', `Bearer ${token}`);
    expect(r2.status).toBe(200);
    expect(r2.body.matchEnabled).toBe(true);
    expect(r2.body.hint).toBeNull();
    const notifAfter = await prisma.notification.findMany({
      where: { userId, metadata: { path: ['eventKey'], equals: EVENT_KEY } },
    });
    expect(notifAfter.length).toBe(2);
    expect(notifAfter.some(n => n.channel === 'IN_APP' && n.deliveryStatus === 'SENT')).toBe(true);
    expect(notifAfter.some(n => n.channel === 'EMAIL' && n.deliveryStatus === 'PENDING')).toBe(true);
    warnSpy.mockRestore();
    console.log('[T3-037] OK: fault=200 off DTO + WARN + 0 notification; released=200 on DTO + 2 eventKey notifications');
  });
});
