/**
 * T17 GraduationMatchService 单元测试（Prisma/队列/邮件全打桩，无真实 DB/Redis）：
 * - 自动开启状态机（REV-1 定稿 S0~S4）：eventKey 学年维度查重 → Student 行 CAS →
 *   同事务通知/邮件事件/审计；CAS 败者与「同学年已决」均不写第二条通知；
 * - 手动开关（API-5）：不改隐私档位（OP-2）、manual_enable/manual_disable 审计、
 *   毕业学年内手动关闭写 opt-out 标记（SUG-6 每学年至多 1 条）；
 * - 手动关闭与自动开启并发/跨学年时序（设计 §「并发与幂等证明」两条断言）：
 *   ① 毕业学年前手动开启→关闭→进入毕业学年，自动开启恰一次；
 *   ② 毕业学年内手动开启→关闭（opt-out）→定时扫描/惰性兜底均不重开、不新增通知；
 * - match-status（API-4）：hint 仅关闭态返回（契约 v1.1 收敛）、B-4 示例口径、
 *   非学生 404、毕业学年惰性兜底触发。
 */
import { ConfigService } from '@nestjs/config';
import { NotFoundException } from '@nestjs/common';
import type { AppConfig } from '../config/app.config';
import { GraduationMatchService, MANUAL_DISABLE_OPT_OUT_TRIGGER } from './graduation-match.service';
import { MATCH_STATUS_HINT_DISABLED } from './match-eligibility';

/** 毕业学年前（2025 学年下学期，target=2026） */
const T_BEFORE = new Date('2026-05-10T04:00:00Z');
/** 毕业学年内（2026 学年上学期，target=2027） */
const T_IN = new Date('2026-10-15T04:00:00Z');

function makeStudent(overrides: Record<string, unknown> = {}) {
  return {
    id: 's-1',
    userId: 'u-1',
    gradeStage: 'BACHELOR_4',
    graduationYear: 2027,
    privacyLevel: 'VISIBLE_TO_ENTERPRISE',
    matchEnabled: false,
    matchAutoEnabled: false,
    matchEnabledAt: null,
    ...overrides,
  };
}

function makeDeps() {
  const tx = {
    notification: {
      findFirst: jest.fn(async (): Promise<Record<string, unknown> | null> => null),
      create: jest.fn(async (data?: Record<string, unknown>) => ({ id: 'n-tx', data })),
    },
    student: {
      updateMany: jest.fn(async () => ({ count: 1 })),
      update: jest.fn(async () => makeStudent()),
    },
    user: {
      findUnique: jest.fn(async () => ({
        notifyInApp: true,
        notifyEmail: true,
        email: 'zhangming@university.edu.cn',
      })),
    },
    auditLog: {
      create: jest.fn(async (data?: Record<string, unknown>) => ({ data })),
    },
  };
  const prisma = {
    $transaction: jest.fn(async (fn: (txArg: typeof tx) => Promise<unknown>) => fn(tx)),
    user: {
      findUnique: jest.fn(async (): Promise<Record<string, unknown> | null> => ({
        id: 'u-1',
        role: 'STUDENT',
        status: 'ACTIVE',
        name: '张明',
        email: 'zhangming@university.edu.cn',
        notifyInApp: true,
        student: makeStudent(),
      })),
    },
    student: {
      findUnique: jest.fn(async () => makeStudent()),
      update: jest.fn(async () => makeStudent()),
    },
    notification: {
      findFirst: jest.fn(async (): Promise<Record<string, unknown> | null> => null),
      create: jest.fn(async (data?: Record<string, unknown>) => ({ id: 'n-mark', data })),
    },
    auditLog: { create: jest.fn(async (data?: Record<string, unknown>) => ({ data })) },
  };
  const config = {
    get: jest.fn((key: string) =>
      key === 'academicYearStartMonth'
        ? 9
        : key === 'academicYearTimezone'
          ? 'Asia/Shanghai'
          : undefined,
    ),
  } as unknown as ConfigService<AppConfig>;
  const matchQueue = { enqueueStudentChanged: jest.fn() };
  const mailer = {
    configured: false,
    deliverAutoEnableEmail: jest.fn(async (): Promise<'SENT' | 'PENDING'> => 'SENT'),
  };
  const service = new GraduationMatchService(
    prisma as never,
    config,
    matchQueue as never,
    mailer as never,
  );
  service.onModuleInit();
  return { service, prisma, tx, matchQueue, mailer };
}

describe('GraduationMatchService · 自动开启（S0 事务）', () => {
  it('CAS 成功：开启开关 + 站内/邮件事件/审计同事务落库 + 提交后入队重算', async () => {
    const { service, tx, matchQueue } = makeDeps();

    const outcome = await service.autoEnableForStudent({
      userId: 'u-1',
      studentId: 's-1',
      targetGraduationYear: 2027,
      now: T_IN,
    });

    expect(outcome.enabled).toBe(true);
    expect(outcome.reason).toBe('ENABLED');
    // Student 行 CAS：仅翻转 matchAutoEnabled=false 的行（并发串行化口径）
    expect(tx.student.updateMany).toHaveBeenCalledWith({
      where: {
        id: 's-1',
        matchAutoEnabled: false,
        graduationYear: 2027,
        privacyLevel: 'VISIBLE_TO_ENTERPRISE',
        user: { status: 'ACTIVE' },
      },
      data: { matchEnabled: true, matchAutoEnabled: true, matchEnabledAt: T_IN },
    });
    // 站内（SENT）+ 邮件事件行（PENDING 账本，SMTP 未配置时保留 PENDING + errorMessage）
    expect(tx.notification.create).toHaveBeenCalledTimes(2);
    const [inApp, email] = tx.notification.create.mock.calls.map(
      (call) => (call[0] ?? {}) as { data: Record<string, unknown> },
    );
    expect(inApp.data).toMatchObject({
      channel: 'IN_APP',
      deliveryStatus: 'SENT',
      title: '毕业学年匹配已自动开启',
    });
    expect((inApp.data.metadata as Record<string, unknown>).eventKey).toBe(
      't17.graduation_auto_enable:2027',
    );
    expect(email.data).toMatchObject({ channel: 'EMAIL', deliveryStatus: 'PENDING' });
    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'student.match.auto_enable',
        targetId: 's-1',
        result: 'SUCCESS',
      }),
    });
    // 提交后 fire-and-forget 入队重算（稳定 jobId 由 MatchQueueService 侧合并）
    expect(matchQueue.enqueueStudentChanged).toHaveBeenCalledWith(
      's-1',
      'student.match.auto_enable',
    );
  });

  it('eventKey 查重命中（同学年已决 / opt-out 标记）：不重开、不新增通知（S2）', async () => {
    const { service, tx, matchQueue } = makeDeps();
    tx.notification.findFirst.mockResolvedValueOnce({ id: 'n-exists' });

    const outcome = await service.autoEnableForStudent({
      userId: 'u-1',
      studentId: 's-1',
      targetGraduationYear: 2027,
      now: T_IN,
    });

    expect(outcome.enabled).toBe(false);
    expect(outcome.reason).toBe('ALREADY_DECIDED_THIS_ACADEMIC_YEAR');
    expect(tx.student.updateMany).not.toHaveBeenCalled();
    expect(tx.notification.create).not.toHaveBeenCalled();
    expect(matchQueue.enqueueStudentChanged).not.toHaveBeenCalled();
  });

  it('CAS 败者（并发/资格不满足）：count=0 不写任何通知', async () => {
    const { service, tx } = makeDeps();
    tx.student.updateMany.mockResolvedValueOnce({ count: 0 });

    const outcome = await service.autoEnableForStudent({
      userId: 'u-1',
      studentId: 's-1',
      targetGraduationYear: 2027,
      now: T_IN,
    });

    expect(outcome.enabled).toBe(false);
    expect(outcome.reason).toBe('NOT_ELIGIBLE_OR_ALREADY_ENABLED');
    expect(tx.notification.create).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });

  it('S4：手动提前开启（matchEnabled=true, matchAutoEnabled=false）进入毕业学年 → CAS 补齐标记 + 通知恰一次', async () => {
    const { service, tx } = makeDeps();
    tx.student.updateMany.mockResolvedValueOnce({ count: 1 });

    const outcome = await service.autoEnableForStudent({
      userId: 'u-1',
      studentId: 's-1',
      targetGraduationYear: 2027,
      now: T_IN,
    });

    expect(outcome.enabled).toBe(true);
    // CAS WHERE 以 matchAutoEnabled=false 定位：手动开启与自动标记补齐共用同一翻转点
    expect(tx.student.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ matchAutoEnabled: false, graduationYear: 2027 }),
      }),
    );
    expect(tx.notification.create).toHaveBeenCalledTimes(2);
  });

  it('notifyInApp=false：站内不写，邮件事件行仍落库（必备账本）', async () => {
    const { service, tx } = makeDeps();
    tx.user.findUnique.mockResolvedValueOnce({
      notifyInApp: false,
      notifyEmail: true,
      email: 'zhangming@university.edu.cn',
    });

    const outcome = await service.autoEnableForStudent({
      userId: 'u-1',
      studentId: 's-1',
      targetGraduationYear: 2027,
      now: T_IN,
    });

    expect(outcome.enabled).toBe(true);
    expect(tx.notification.create).toHaveBeenCalledTimes(1);
    expect(
      (
        (tx.notification.create.mock.calls[0]![0] ?? {}) as {
          data?: Record<string, unknown>;
        }
      ).data,
    ).toMatchObject({ channel: 'EMAIL' });
  });

  it('S-6 邮件投递分支：SMTP 已配置（mailer.configured=true）→ 提交后触发 deliverAutoEnableEmail；未配置不触发', async () => {
    const { service, mailer } = makeDeps();
    mailer.configured = true;

    const outcome = await service.autoEnableForStudent({
      userId: 'u-1',
      studentId: 's-1',
      targetGraduationYear: 2027,
      now: T_IN,
    });

    expect(outcome.enabled).toBe(true);
    expect(outcome.emailPending).toBe(true);
    expect(mailer.deliverAutoEnableEmail).toHaveBeenCalledTimes(1);
    expect(mailer.deliverAutoEnableEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        notificationId: 'n-tx',
        to: 'zhangming@university.edu.cn',
      }),
    );

    // SMTP 未配置：邮件事件行仍落库（PENDING 账本），但不触发真实投递
    const { service: service2, mailer: mailer2 } = makeDeps();
    const outcome2 = await service2.autoEnableForStudent({
      userId: 'u-1',
      studentId: 's-1',
      targetGraduationYear: 2027,
      now: T_IN,
    });
    expect(outcome2.emailPending).toBe(false);
    expect(mailer2.deliverAutoEnableEmail).not.toHaveBeenCalled();
  });
});

describe('GraduationMatchService · 手动开关（API-5）', () => {
  it('手动开启：不改隐私档位（OP-2）、开关与 manual_enable 审计同事务（S-3）、入队重算；「对企业可见」时无 privacyHint', async () => {
    const { service, tx, prisma, matchQueue } = makeDeps();

    const view = await service.updateMatchEnabledForUser('u-1', true, T_IN);

    expect(view).toMatchObject({
      matchEnabled: true,
      matchAutoEnabled: false,
      matchEnabledAt: T_IN.toISOString(),
    });
    expect(view.privacyHint).toBeUndefined();
    // S-3：开关写入与审计收进同一 $transaction（事务外无独立写）
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.student.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ matchEnabled: true, matchAutoEnabled: false }),
      }),
    );
    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ action: 'student.match.manual_enable', result: 'SUCCESS' }),
    });
    expect(prisma.auditLog.create).not.toHaveBeenCalled();
    expect(matchQueue.enqueueStudentChanged).toHaveBeenCalledWith(
      's-1',
      'student.match.manual_enable',
    );
  });

  it('手动开启但非「对企业可见」：返回隐私引导文案（OP-2，不改隐私档位）', async () => {
    const { service, tx } = makeDeps();
    tx.student.update.mockResolvedValueOnce(makeStudent({ privacyLevel: 'ADMIN_ONLY' }));

    const view = await service.updateMatchEnabledForUser('u-1', true, T_IN);

    expect(view.privacyHint).toContain('对企业可见');
    expect(tx.notification.create).not.toHaveBeenCalled();
  });

  it('毕业学年内手动关闭：opt-out 查重→写标记→置 false 同一事务（B-2）+ manual_disable 审计', async () => {
    const { service, prisma, tx, matchQueue } = makeDeps();

    const view = await service.updateMatchEnabledForUser('u-1', false, T_IN);

    expect(view).toMatchObject({ matchEnabled: false, matchAutoEnabled: false });
    // B-2 原子性：查重与写标记在事务内，事务外无独立写
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.notification.create).toHaveBeenCalledTimes(1);
    expect(prisma.notification.create).not.toHaveBeenCalled();
    const marker = (
      (tx.notification.create.mock.calls[0]![0] ?? {}) as {
        data?: Record<string, unknown>;
      }
    ).data as Record<string, unknown>;
    expect(marker.channel).toBe('IN_APP');
    expect(marker.metadata as Record<string, unknown>).toMatchObject({
      eventKey: 't17.graduation_auto_enable:2027',
      trigger: MANUAL_DISABLE_OPT_OUT_TRIGGER,
      graduationYear: 2027,
    });
    expect(tx.student.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { matchEnabled: false, matchAutoEnabled: false },
      }),
    );
    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ action: 'student.match.manual_disable' }),
    });
    // 事务顺序与设计一致：① 查重 → ② 写标记 → ③ 置 false → ④ 审计
    const order = [
      tx.notification.findFirst.mock.invocationCallOrder[0],
      tx.notification.create.mock.invocationCallOrder[0],
      tx.student.update.mock.invocationCallOrder[0],
      tx.auditLog.create.mock.invocationCallOrder[0],
    ];
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(matchQueue.enqueueStudentChanged).toHaveBeenCalledWith(
      's-1',
      'student.match.manual_disable',
    );
  });

  it('B-2 原子性：opt-out 标记写入失败 → 整体回滚，开关不落库、不入队（无「已关但标记缺失」失效窗口）', async () => {
    const { service, tx, matchQueue } = makeDeps();
    tx.notification.create.mockRejectedValueOnce(new Error('marker write failed'));

    await expect(service.updateMatchEnabledForUser('u-1', false, T_IN)).rejects.toThrow(
      'marker write failed',
    );

    expect(tx.student.update).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
    expect(matchQueue.enqueueStudentChanged).not.toHaveBeenCalled();
  });

  it('非毕业学年手动关闭：不写 opt-out 标记（关闭行为发生在毕业学年前不阻断后续自动开启）', async () => {
    const { service, tx } = makeDeps();

    await service.updateMatchEnabledForUser('u-1', false, T_BEFORE);

    expect(tx.notification.findFirst).not.toHaveBeenCalled();
    expect(tx.notification.create).not.toHaveBeenCalled();
    expect(tx.student.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { matchEnabled: false, matchAutoEnabled: false } }),
    );
  });

  it('重复手动关闭：opt-out 标记查重命中，不重复写标记（SUG-6 每学年至多 1 条）', async () => {
    const { service, tx } = makeDeps();
    tx.notification.findFirst.mockResolvedValue({ id: 'n-mark' });

    await service.updateMatchEnabledForUser('u-1', false, T_IN);
    await service.updateMatchEnabledForUser('u-1', false, T_IN);

    expect(tx.notification.create).not.toHaveBeenCalled();
    expect(tx.notification.findFirst).toHaveBeenCalledTimes(2);
  });
});

describe('GraduationMatchService · 关闭与自动开启的时序（设计 §并发与幂等证明）', () => {
  it('① 毕业学年前手动开启→关闭→进入毕业学年：自动开启恰一次，站内通知恰 1 条', async () => {
    const { service, prisma, tx } = makeDeps();

    // 毕业学年前：手动开启（matchEnabled=true, matchAutoEnabled=false）
    await service.updateMatchEnabledForUser('u-1', true, T_BEFORE);
    // 随后手动关闭：此时不在毕业学年，无 opt-out 标记（manual_disable 审计 detail 不含 eventKey）
    await service.updateMatchEnabledForUser('u-1', false, T_BEFORE);
    const disableAudit =
      (
        (tx.auditLog.create.mock.calls[0]![0] ?? {}) as {
          data?: { detail?: Record<string, unknown> };
        }
      ).data ?? {};
    expect(disableAudit.detail).not.toHaveProperty('eventKey');
    // 非毕业学年关闭：事务内不写任何通知（opt-out 标记不存在）
    expect(tx.notification.create).not.toHaveBeenCalled();
    expect(prisma.notification.create).not.toHaveBeenCalled();

    // 进入毕业学年（target 2026→2027 换键）：自动开启成功恰一次
    const outcome = await service.autoEnableForStudent({
      userId: 'u-1',
      studentId: 's-1',
      targetGraduationYear: 2027,
      now: T_IN,
    });
    expect(outcome.enabled).toBe(true);
    const inAppCreates = tx.notification.create.mock.calls.filter(
      (call) => ((call[0] ?? {}) as { data?: { channel?: string } }).data?.channel === 'IN_APP',
    );
    expect(inAppCreates).toHaveLength(1);
  });

  it('② 毕业学年内手动开启→关闭（opt-out）→定时扫描/惰性兜底均不重开、不新增通知', async () => {
    const { service, prisma, tx } = makeDeps();

    // 毕业学年内手动开启 → 关闭：写 opt-out 标记（S1，B-2 同事务）
    await service.updateMatchEnabledForUser('u-1', true, T_IN);
    await service.updateMatchEnabledForUser('u-1', false, T_IN);
    expect(tx.notification.create).toHaveBeenCalledTimes(1);
    expect(prisma.notification.create).not.toHaveBeenCalled();

    // 定时扫描：eventKey（含 opt-out 标记）查重命中 → 不重开（S2）
    tx.notification.findFirst.mockResolvedValue({ id: 'n-mark' });
    const scanOutcome = await service.autoEnableForStudent({
      userId: 'u-1',
      studentId: 's-1',
      targetGraduationYear: 2027,
      now: T_IN,
    });
    expect(scanOutcome.enabled).toBe(false);
    expect(scanOutcome.reason).toBe('ALREADY_DECIDED_THIS_ACADEMIC_YEAR');
    expect(tx.notification.create).toHaveBeenCalledTimes(1); // 仍只有 opt-out 标记一条

    // 惰性兜底（GET match-status 路径）：同样不重开
    await service.ensureAutoEnabledForUser('u-1', T_IN);
    expect(tx.student.updateMany).not.toHaveBeenCalled();

    // 反复手动关闭：事务内查重命中既有标记，不新增 opt-out 标记（SUG-6）
    await service.updateMatchEnabledForUser('u-1', false, T_IN);
    expect(tx.notification.create).toHaveBeenCalledTimes(1);
  });
});

describe('GraduationMatchService · match-status（API-4）', () => {
  it('非学生账号 / 无学生档案 404（M1 文案）', async () => {
    const { service, prisma } = makeDeps();
    prisma.user.findUnique.mockResolvedValueOnce(null);
    await expect(service.getMatchStatusForUser('u-1', T_IN)).rejects.toThrow(
      new NotFoundException('学生档案不存在，请先完善学生认证资料'),
    );

    prisma.user.findUnique.mockResolvedValueOnce({
      id: 'u-1',
      role: 'ENTERPRISE',
      status: 'ACTIVE',
      student: null,
    });
    await expect(service.getMatchStatusForUser('u-1', T_IN)).rejects.toThrow(NotFoundException);
  });

  it('关闭态：hint 固定文案 + academicYear/targetGraduationYear 按 OP-1 公式（B-4 示例口径）', async () => {
    const { service } = makeDeps();

    const view = await service.getMatchStatusForUser('u-1', T_IN);

    expect(view).toMatchObject({
      matchEnabled: false,
      graduationYear: 2027,
      academicYear: 2026,
      targetGraduationYear: 2027,
      hint: MATCH_STATUS_HINT_DISABLED,
    });
  });

  it('开启态：hint 一律 null（契约 v1.1 收敛）；低年级学生不触发惰性兜底', async () => {
    const { service, prisma, tx } = makeDeps();
    prisma.student.findUnique.mockResolvedValue(
      makeStudent({ graduationYear: 2028, matchEnabled: true, matchAutoEnabled: true }),
    );
    prisma.user.findUnique.mockResolvedValueOnce({
      id: 'u-1',
      role: 'STUDENT',
      status: 'ACTIVE',
      student: makeStudent({ graduationYear: 2028, matchEnabled: true, matchAutoEnabled: true }),
    });

    const view = await service.getMatchStatusForUser('u-1', T_IN);

    expect(view.matchEnabled).toBe(true);
    expect(view.hint).toBeNull();
    expect(tx.student.updateMany).not.toHaveBeenCalled();
  });

  it('毕业学年未开启学生：调用即触发惰性自动开启（SUG-3），随后返回最新状态', async () => {
    const { service, prisma, tx } = makeDeps();
    prisma.student.findUnique.mockResolvedValue(
      makeStudent({ matchEnabled: true, matchAutoEnabled: true, matchEnabledAt: T_IN }),
    );

    const view = await service.getMatchStatusForUser('u-1', T_IN);

    expect(tx.student.updateMany).toHaveBeenCalledTimes(1); // 惰性兜底完成 CAS 翻转
    expect(view).toMatchObject({
      matchEnabled: true,
      matchAutoEnabled: true,
      matchEnabledAt: T_IN.toISOString(),
      hint: null,
    });
  });
});

describe('GraduationMatchService · ensureAutoEnabledForUser（惰性兜底边界）', () => {
  it('已决（开启且带自动标记）跳过；非毕业学年跳过', async () => {
    const { service, prisma } = makeDeps();
    prisma.user.findUnique.mockResolvedValueOnce({
      id: 'u-1',
      role: 'STUDENT',
      status: 'ACTIVE',
      student: makeStudent({ matchEnabled: true, matchAutoEnabled: true }),
    });
    await service.ensureAutoEnabledForUser('u-1', T_IN);
    expect(prisma.$transaction).not.toHaveBeenCalled();

    prisma.user.findUnique.mockResolvedValueOnce({
      id: 'u-1',
      role: 'STUDENT',
      status: 'ACTIVE',
      student: makeStudent({ graduationYear: 2028 }),
    });
    await service.ensureAutoEnabledForUser('u-1', T_IN);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('毕业学年未决：触发自动开启事务', async () => {
    const { service, prisma } = makeDeps();
    await service.ensureAutoEnabledForUser('u-1', T_IN);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });
});
