/**
 * T17 StudentMatchScheduler 批量路径单测（S-6，Prisma/队列/GraduationMatchService 全打桩）：
 * - 游标分页与断点续跑（orderBy id asc + id gt lastId）、跨学年游标重置；
 * - OBS-2：单学生事务失败计 failed 不中断整批；
 * - 背压：队列等待超阈值 → skipEnqueue=true → deferred id 集合追加持久化 + 上限截断；
 * - OBS-1：deferred 补偿逐个入队、成功才移除 id、失败保留；
 * - S-5：deferred 补偿统一在 Advisory 锁分支前——锁被他实例持有跳过扫描时补偿仍执行。
 */
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../config/app.config';
import type { StudentMatchScanSummary } from './student-match.metrics.service';
import {
  SCAN_CURSOR_KEY,
  SCAN_DEFERRED_KEY,
  StudentMatchScheduler,
  mapWithConcurrency,
} from './student-match.scheduler';
/** 毕业学年内（2026 学年上学期，target=2027） */
const T_IN = new Date('2026-10-15T04:00:00Z');
const TARGET = 2027;

function makeConfig(overrides: Record<string, unknown> = {}) {
  const values: Record<string, unknown> = {
    academicYearStartMonth: 9,
    academicYearTimezone: 'Asia/Shanghai',
    studentMatchScanBatchSize: 2,
    studentMatchScanMaxPages: 5,
    studentMatchScanConcurrency: 2,
    studentMatchEnqueuePaceMs: 0,
    studentMatchQueueBacklogThreshold: 2000,
    studentMatchDeferredLimit: 10_000,
    matchJobMaxAttempts: 3,
    redisUrl: 'redis://test-invalid:6379',
    ...overrides,
  };
  return {
    get: jest.fn((key: string) => values[key]),
  } as unknown as ConfigService<AppConfig>;
}

function makeDeps(overrides: Record<string, unknown> = {}) {
  const prisma = {
    student: {
      findMany: jest.fn(async () => [] as Array<{ id: string; userId: string }>),
    },
    systemConfig: {
      findUnique: jest.fn(async (): Promise<{ value: unknown } | null> => null),
      upsert: jest.fn(async () => ({})),
      deleteMany: jest.fn(async () => ({ count: 1 })),
    },
  };
  const queueAdd = jest.fn(async () => ({}));
  const waiting = jest.fn(async () => 0);
  const graduation = {
    autoEnableForStudent: jest.fn(
      async () => ({ enabled: true, reason: 'ENABLED', emailPending: false }) as const,
    ),
  };
  const metrics = {
    recordScanRun: jest.fn((summary: StudentMatchScanSummary) => summary),
    recordScanDisabled: jest.fn(),
  };
  const matchQueue = {
    isAvailable: true,
    currentQueue: { add: queueAdd, getWaitingCount: waiting },
  };
  const scheduler = new StudentMatchScheduler(
    prisma as never,
    makeConfig(overrides),
    matchQueue as never,
    graduation as never,
    metrics as never,
  );
  // Advisory 锁客户端注入桩（避免真实 Redis 连接）：默认获取成功、释放正常
  const lockSet = jest.fn(async (): Promise<string | null> => 'OK');
  const lockEval = jest.fn(async () => 1);
  (
    scheduler as unknown as {
      lockClient: Record<string, jest.Mock> | null;
    }
  ).lockClient = {
    ping: jest.fn(async () => 'PONG'),
    set: lockSet,
    eval: lockEval,
    quit: jest.fn(async () => undefined),
  };
  return {
    scheduler,
    prisma,
    queueAdd,
    waiting,
    graduation,
    metrics,
    matchQueue,
    lockSet,
    lockEval,
  };
}

describe('StudentMatchScheduler · runDailyScan（游标分页 + 断点续跑）', () => {
  it('单批扫描完成：CAS 开启 + 游标保存后清空（扫描完毕）+ 指标记录', async () => {
    const { scheduler, prisma, graduation, metrics } = makeDeps();
    prisma.student.findMany.mockResolvedValueOnce([{ id: 's-1', userId: 'u-1' }]);

    const summary = await scheduler.runDailyScan(T_IN);

    expect(summary.disabled).toBe(false);
    expect(summary.lockSkipped).toBe(false);
    expect(summary.scanned).toBe(1);
    expect(summary.enabled).toBe(1);
    expect(summary.failed).toBe(0);
    expect(graduation.autoEnableForStudent).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'u-1',
        studentId: 's-1',
        targetGraduationYear: TARGET,
        skipEnqueue: false,
      }),
    );
    // 游标：保存断点 → 尾页不满批即清空
    expect(prisma.systemConfig.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ where: { key: SCAN_CURSOR_KEY } }),
    );
    expect(prisma.systemConfig.deleteMany).toHaveBeenCalledWith({
      where: { key: SCAN_CURSOR_KEY },
    });
    expect(metrics.recordScanRun).toHaveBeenCalledTimes(1);
  });

  it('游标断点续跑：同学年断点以 id gt lastStudentId 续扫（游标分页同 B-3 模式）', async () => {
    const { scheduler, prisma } = makeDeps();
    (prisma.systemConfig.findUnique as jest.Mock).mockImplementation(
      async ({ where }: { where: { key: string } }) =>
        where.key === SCAN_CURSOR_KEY
          ? {
              value: {
                targetGraduationYear: TARGET,
                lastStudentId: 's-9',
                updatedAt: T_IN.toISOString(),
              },
            }
          : null,
    );
    prisma.student.findMany.mockResolvedValueOnce([]);

    await scheduler.runDailyScan(T_IN);

    const firstPage = (prisma.student.findMany as jest.Mock).mock.calls[0][0] as {
      where: { graduationYear: number; id?: { gt: string } };
      orderBy: { id: string };
      take: number;
    };
    expect(firstPage.where).toEqual({ graduationYear: TARGET, id: { gt: 's-9' } });
    expect(firstPage.orderBy).toEqual({ id: 'asc' });
    expect(firstPage.take).toBe(2);
  });

  it('跨学年游标重置：旧学年断点丢弃从头扫描', async () => {
    const { scheduler, prisma } = makeDeps();
    (prisma.systemConfig.findUnique as jest.Mock).mockImplementation(
      async ({ where }: { where: { key: string } }) =>
        where.key === SCAN_CURSOR_KEY
          ? {
              value: {
                targetGraduationYear: TARGET - 1,
                lastStudentId: 's-old',
                updatedAt: '2025-10-01',
              },
            }
          : null,
    );
    prisma.student.findMany.mockResolvedValueOnce([]);

    await scheduler.runDailyScan(T_IN);

    const firstPage = (prisma.student.findMany as jest.Mock).mock.calls[0][0] as {
      where: { graduationYear: number; id?: { gt: string } };
    };
    expect(firstPage.where).toEqual({ graduationYear: TARGET }); // 无 id 过滤 → 从头开始
  });

  it('OBS-2：单学生事务失败计 failed 不中断整批，其余学生继续开启', async () => {
    const { scheduler, prisma, graduation } = makeDeps();
    prisma.student.findMany.mockResolvedValueOnce([
      { id: 's-1', userId: 'u-1' },
      { id: 's-2', userId: 'u-2' },
    ]);
    graduation.autoEnableForStudent
      .mockRejectedValueOnce(new Error('tx timeout'))
      .mockResolvedValueOnce({ enabled: true, reason: 'ENABLED', emailPending: false });

    const summary = await scheduler.runDailyScan(T_IN);

    expect(summary.scanned).toBe(2);
    expect(summary.failed).toBe(1);
    expect(summary.enabled).toBe(1);
    expect(graduation.autoEnableForStudent).toHaveBeenCalledTimes(2);
  });
});

describe('StudentMatchScheduler · 背压 → deferred（OBS-1 / SUG-7）', () => {
  it('队列等待超阈值：skipEnqueue=true + enabled 学生转 deferred 持久化', async () => {
    const { scheduler, prisma, graduation, waiting } = makeDeps();
    waiting.mockResolvedValue(5000); // > 阈值 2000
    prisma.student.findMany.mockResolvedValueOnce([{ id: 's-1', userId: 'u-1' }]);

    const summary = await scheduler.runDailyScan(T_IN);

    expect(graduation.autoEnableForStudent).toHaveBeenCalledWith(
      expect.objectContaining({ skipEnqueue: true }),
    );
    expect(summary.enabled).toBe(1);
    expect(summary.enqueueDeferred).toBe(1);
    // deferred id 集合持久化（system_configs，键 t17.match_enqueue_deferred）
    expect(prisma.systemConfig.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { key: SCAN_DEFERRED_KEY },
        update: { value: ['s-1'] },
      }),
    );
  });

  it('deferred 上限截断：既有 + 新增超限保留前 limit 条（溢出转既有清理/全量重算兜底）', async () => {
    const { scheduler, prisma, waiting } = makeDeps({ studentMatchDeferredLimit: 3 });
    waiting.mockResolvedValue(5000);
    (prisma.systemConfig.findUnique as jest.Mock).mockImplementation(
      async ({ where }: { where: { key: string } }) =>
        where.key === SCAN_DEFERRED_KEY ? { value: ['d-1', 'd-2'] } : null,
    );
    prisma.student.findMany.mockResolvedValueOnce([
      { id: 's-1', userId: 'u-1' },
      { id: 's-2', userId: 'u-2' },
    ]);

    const summary = await scheduler.runDailyScan(T_IN);

    // 合并 [d-1,d-2,s-1,s-2] 超上限 3 → 截断保留前 3 条
    const deferredWrite = (prisma.systemConfig.upsert as jest.Mock).mock.calls
      .map((call) => call[0] as { where: { key: string }; update: { value: string[] } })
      .find((arg) => arg.where.key === SCAN_DEFERRED_KEY);
    expect(deferredWrite?.update.value).toEqual(['d-1', 'd-2', 's-1']);
    expect(summary.enqueueDeferred).toBeGreaterThanOrEqual(1);
  });

  it('OBS-1：deferred 补偿逐个入队，成功才移除 id；失败保留待下次', async () => {
    const { scheduler, prisma, queueAdd } = makeDeps();
    prisma.systemConfig.findUnique.mockResolvedValueOnce({ value: ['a', 'b', 'c'] });
    queueAdd.mockResolvedValueOnce({}); // a 成功
    queueAdd.mockRejectedValueOnce(new Error('redis write failed')); // b 失败保留

    const result = await scheduler.processDeferredEnqueue();

    expect(result.enqueued).toBe(2);
    expect(result.retained).toBe(1);
    expect(queueAdd).toHaveBeenCalledTimes(3);
    // 逐个入队：稳定 jobId + 补偿来源标记
    expect(queueAdd).toHaveBeenNthCalledWith(
      1,
      'match.calculate',
      expect.objectContaining({
        scope: 'STUDENT',
        studentId: 'a',
        source: 'student.match.deferred_reenqueue',
      }),
      expect.objectContaining({ jobId: 'match-calc-student-a', attempts: 3 }),
    );
    // 仅失败的 b 保留持久化，a/c 移除
    expect(prisma.systemConfig.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { key: SCAN_DEFERRED_KEY },
        update: { value: ['b'] },
      }),
    );
  });
});

describe('StudentMatchScheduler · S-5 与 Advisory 锁', () => {
  it('S-5：锁被他实例持有提前返回时，deferred 补偿仍在锁分支前执行', async () => {
    const { scheduler, prisma, queueAdd, lockSet } = makeDeps();
    lockSet.mockResolvedValue(null); // 锁被其他实例持有
    prisma.systemConfig.findUnique.mockResolvedValueOnce({ value: ['x-1'] });

    const summary = await scheduler.runDailyScan(T_IN);

    expect(summary.lockSkipped).toBe(true);
    expect(summary.scanned).toBe(0);
    // 修复前：锁跳过 → 扫描结束处 deferred 补偿一并被跳过（单日缺口）
    expect(queueAdd).toHaveBeenCalledTimes(1);
    expect(queueAdd).toHaveBeenCalledWith(
      'match.calculate',
      expect.objectContaining({ studentId: 'x-1', source: 'student.match.deferred_reenqueue' }),
      expect.anything(),
    );
    // 补偿完成后 deferred 集合清空
    expect(prisma.systemConfig.deleteMany).toHaveBeenCalledWith({
      where: { key: SCAN_DEFERRED_KEY },
    });
  });

  it('队列降级（Redis 不可用）：不扫描、计 disabled，依赖 match-status / match jobs 惰性兜底补偿', async () => {
    const { scheduler, prisma, metrics, matchQueue } = makeDeps();
    matchQueue.isAvailable = false;

    const summary = await scheduler.runDailyScan(T_IN);

    expect(summary.disabled).toBe(true);
    expect(summary.scanned).toBe(0);
    expect(metrics.recordScanDisabled).not.toHaveBeenCalled(); // 降级由队列服务侧计
    expect(metrics.recordScanRun).toHaveBeenCalledTimes(1);
    expect(prisma.student.findMany).not.toHaveBeenCalled();
  });
});

describe('mapWithConcurrency（导出工具）', () => {
  it('保序执行：结果与输入顺序一致（并发不改变下标映射）', async () => {
    const result = await mapWithConcurrency([30, 5, 20, 1], 2, async (ms: number) => {
      await new Promise((resolve) => setTimeout(resolve, ms));
      return ms * 10;
    });
    expect(result).toEqual([300, 50, 200, 10]);
  });

  it('并发上限约束：在途任务数不超过 concurrency', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    await mapWithConcurrency(
      Array.from({ length: 8 }, (_, i) => i),
      3,
      async () => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        inFlight -= 1;
        return true;
      },
    );
    expect(maxInFlight).toBeLessThanOrEqual(3);
  });
});
