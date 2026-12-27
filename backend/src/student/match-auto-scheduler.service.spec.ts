import { MatchAutoSchedulerService, nextDailyDelayMs } from './match-auto-scheduler.service';
import type { MatchAutoEnableResult } from './match-auto.service';

/** 模拟 MatchAutoService（仅记录调用） */
function makeMatchAutoMock() {
  return {
    autoEnableGraduatingStudents: jest.fn(async (): Promise<MatchAutoEnableResult> => ({
      scanned: 1,
      enabled: 1,
      skipped: 0,
    })),
  };
}

/** 模拟 ConfigService */
function makeConfigMock(overrides: Record<string, unknown> = {}) {
  return { get: jest.fn((key: string) => overrides[key]) };
}

describe('MatchAutoSchedulerService（F12-04 每日心跳调度）', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('心跳到期 → 执行一轮自动开启（当前时刻注入，串行不重叠）', async () => {
    jest.setSystemTime(new Date('2026-06-01T02:00:00+08:00'));
    const matchAuto = makeMatchAutoMock();
    const service = new MatchAutoSchedulerService(matchAuto as never, makeConfigMock() as never);

    service.onModuleInit();
    // 心跳对齐到 03:00
    jest.advanceTimersByTime(60 * 60 * 1000);
    await Promise.resolve();
    await Promise.resolve();

    expect(matchAuto.autoEnableGraduatingStudents).toHaveBeenCalledTimes(1);
    service.onModuleDestroy();
  });

  it('MATCH_AUTO_SCHEDULER_ENABLED=false → 停用（不建立心跳）', () => {
    jest.setSystemTime(new Date('2026-06-01T02:00:00+08:00'));
    const matchAuto = makeMatchAutoMock();
    const config = makeConfigMock({ matchAutoSchedulerEnabled: false });
    const service = new MatchAutoSchedulerService(matchAuto as never, config as never);

    service.onModuleInit();

    expect(config.get).toHaveBeenCalledWith('matchAutoSchedulerEnabled');
    jest.advanceTimersByTime(24 * 60 * 60 * 1000);
    expect(matchAuto.autoEnableGraduatingStudents).not.toHaveBeenCalled();
  });

  it('onModuleDestroy 清理心跳定时器', () => {
    jest.setSystemTime(new Date('2026-06-01T02:00:00+08:00'));
    const matchAuto = makeMatchAutoMock();
    const service = new MatchAutoSchedulerService(matchAuto as never, makeConfigMock() as never);

    service.onModuleInit();
    service.onModuleDestroy();
    jest.advanceTimersByTime(24 * 60 * 60 * 1000);

    expect(matchAuto.autoEnableGraduatingStudents).not.toHaveBeenCalled();
  });

  it('本轮执行异常不中断调度（下一轮心跳继续）', async () => {
    jest.setSystemTime(new Date('2026-06-01T02:00:00+08:00'));
    const matchAuto = makeMatchAutoMock();
    matchAuto.autoEnableGraduatingStudents
      .mockRejectedValueOnce(new Error('db down'))
      .mockResolvedValueOnce({ scanned: 0, enabled: 0, skipped: 0 });
    const service = new MatchAutoSchedulerService(matchAuto as never, makeConfigMock() as never);

    service.onModuleInit();
    jest.advanceTimersByTime(60 * 60 * 1000);
    await Promise.resolve();
    await Promise.resolve();
    jest.advanceTimersByTime(24 * 60 * 60 * 1000);
    await Promise.resolve();
    await Promise.resolve();

    expect(matchAuto.autoEnableGraduatingStudents).toHaveBeenCalledTimes(2);
    service.onModuleDestroy();
  });
});

describe('nextDailyDelayMs（每日心跳对齐）', () => {
  it('未到执行时刻 → 对齐当天 03:00', () => {
    const now = new Date('2026-06-01T02:30:00+08:00');
    const delay = nextDailyDelayMs(now, 3);
    expect(delay).toBe(30 * 60 * 1000);
  });

  it('已过执行时刻 → 对齐次日 03:00', () => {
    const now = new Date('2026-06-01T03:00:00+08:00');
    const delay = nextDailyDelayMs(now, 3);
    expect(delay).toBe(24 * 60 * 60 * 1000);
  });
});
