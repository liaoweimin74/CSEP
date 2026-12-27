import { BackupSchedulerService, msUntilNextDailyHour } from './backup-scheduler.service';

describe('BackupSchedulerService（F10-04 每日自动备份调度）', () => {
  it('msUntilNextDailyHour：未到当日时刻排今天，已过则排明天', () => {
    const before = new Date(2026, 11, 27, 1, 30, 0);
    const after = new Date(2026, 11, 27, 3, 0, 1);

    const today = new Date(before.getTime() + msUntilNextDailyHour(3, before));
    expect(today.getHours()).toBe(3);
    expect(today.getDate()).toBe(27);
    expect(msUntilNextDailyHour(3, before) % 60_000).toBe(0); // 对齐整点（分/秒/毫秒为 0）

    const tomorrow = new Date(after.getTime() + msUntilNextDailyHour(3, after));
    expect(tomorrow.getDate()).toBe(28);
    expect(tomorrow.getHours()).toBe(3);
  });

  it('runOnce 委托 BackupService.runDailyBackup（当天无备份则生成）', async () => {
    const backupService = {
      runDailyBackup: jest.fn(async () => ({
        skipped: false,
        item: { filename: 'backup-20261227-030000.json' },
      })),
    };
    const config = { get: jest.fn(() => true) };
    const scheduler = new BackupSchedulerService(backupService as never, config as never);

    const result = await scheduler.runOnce(new Date(2026, 11, 27, 3, 0, 0));

    expect(result.skipped).toBe(false);
    expect(backupService.runDailyBackup).toHaveBeenCalledTimes(1);
  });

  it('BACKUP_SCHEDULER_ENABLED=false 时 onModuleInit 不排心跳', () => {
    const backupService = { runDailyBackup: jest.fn() };
    const config = {
      get: jest.fn((key: string) => (key === 'backupSchedulerEnabled' ? false : 3)),
    };
    const scheduler = new BackupSchedulerService(backupService as never, config as never);

    scheduler.onModuleInit();
    scheduler.onModuleDestroy();

    expect(backupService.runDailyBackup).not.toHaveBeenCalled();
    expect(config.get).toHaveBeenCalledWith('backupSchedulerEnabled');
  });
});
