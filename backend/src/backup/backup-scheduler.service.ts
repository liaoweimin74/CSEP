/**
 * F10-04 每日自动备份调度（后台任务）：
 *
 * 实现：对齐下一个「每日备份时刻」（BACKUP_DAILY_HOUR，默认凌晨 3 点，本地时间）的
 * setTimeout 心跳——到点执行 runDailyBackup（当天已有备份则跳过），随后排下一天。
 * 不引入 @nestjs/schedule 依赖（与 F5 调度器同一套轻量做法）。
 *
 * 降级：BACKUP_SCHEDULER_ENABLED=false 时停用（多实例部署可只在主实例开启）。
 * 心跳在 onModuleDestroy 清理；测试可用 runOnce(now) 直接触发。
 */
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../config/app.config';
import { BackupService } from './backup.service';

@Injectable()
export class BackupSchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BackupSchedulerService.name);

  /** 每日心跳定时器 */
  private timer: NodeJS.Timeout | null = null;

  private disposed = false;

  constructor(
    private readonly backupService: BackupService,
    private readonly config: ConfigService<AppConfig>,
  ) {}

  /** 应用启动即排下一次每日备份（到点前不常驻轮询） */
  onModuleInit(): void {
    if (this.config.get<boolean>('backupSchedulerEnabled') === false) {
      this.logger.warn('BACKUP_SCHEDULER_ENABLED=false，每日自动备份已停用');
      return;
    }
    this.scheduleNextRun();
    const hour = this.config.get<number>('backupDailyHour') ?? 3;
    this.logger.log(`每日自动备份调度器已启动（每日 ${hour}:00 检查执行）`);
  }

  onModuleDestroy(): void {
    this.disposed = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  /** 排下一个备份时刻（每日 dailyHour:00 本地时间）；到点执行后继续排下一轮（串行不重叠） */
  private scheduleNextRun(): void {
    if (this.disposed) return;
    const hour = this.config.get<number>('backupDailyHour') ?? 3;
    const delayMs = msUntilNextDailyHour(hour, new Date());
    this.timer = setTimeout(() => {
      void this.tick();
    }, delayMs);
    this.timer.unref?.();
  }

  private async tick(): Promise<void> {
    try {
      const result = await this.runOnce(new Date());
      if (!result.skipped && result.item) {
        this.logger.log(`每日自动备份完成：${result.item.filename}`);
      }
    } catch (err) {
      this.logger.warn(`每日自动备份异常：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.scheduleNextRun();
    }
  }

  /** 执行一次「每日备份」判定（测试入口；now 可注入）：当天已有备份则跳过 */
  async runOnce(
    now: Date,
  ): Promise<{ skipped: boolean; item: Awaited<ReturnType<BackupService['create']>> | null }> {
    return this.backupService.runDailyBackup(now);
  }
}

/** 距下一个「每日 hour:00（本地时间）」的毫秒数（已过当日时刻则排明天） */
export function msUntilNextDailyHour(hour: number, now: Date): number {
  const next = new Date(now);
  next.setHours(hour, 0, 0, 0);
  if (next.getTime() <= now.getTime()) {
    next.setDate(next.getDate() + 1);
  }
  return next.getTime() - now.getTime();
}
