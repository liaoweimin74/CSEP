/**
 * F12-04 毕业学年自动开启匹配 · 每日心跳调度器。
 *
 * 实现：每日定时心跳（setTimeout 对齐到下一个 RUN_HOUR 点整，避免常驻轮询库依赖）
 * ——每天执行一轮 autoEnableGraduatingStudents(now)，覆盖「毕业年份到达/学年更新、
 * 年级变化」场景：新学年开学与每年毕业批次到来时自动补齐匹配开关。
 *
 * 降级：MATCH_AUTO_SCHEDULER_ENABLED=false 时停用心跳（多实例部署可只在主实例开启；
 * 关闭后仍可通过 runAutoEnable 手动/事件触发）。心跳在 onModuleDestroy 清理，
 * 测试可用 runAutoEnable(now) 直接触发。
 */
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../config/app.config';
import { MatchAutoService } from './match-auto.service';

/** 每日心跳的执行时刻（本地时区，24 小时制） */
const RUN_HOUR = 3;

@Injectable()
export class MatchAutoSchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MatchAutoSchedulerService.name);

  /** 每日心跳定时器 */
  private timer: NodeJS.Timeout | null = null;

  private disposed = false;

  constructor(
    private readonly matchAuto: MatchAutoService,
    private readonly config: ConfigService<AppConfig>,
  ) {}

  /** 应用启动即排下一日 03:00 心跳（不在启动瞬间执行，避免与部署高峰重叠） */
  onModuleInit(): void {
    if (this.config.get<boolean>('matchAutoSchedulerEnabled') === false) {
      this.logger.warn('MATCH_AUTO_SCHEDULER_ENABLED=false，毕业学年自动开启匹配已停用');
      return;
    }
    this.scheduleNextTick(new Date());
    this.logger.log(`毕业学年自动开启匹配调度器已启动（每日 ${RUN_HOUR}:00 心跳）`);
  }

  onModuleDestroy(): void {
    this.disposed = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  /** 排下一次心跳；tick 执行完毕后继续排下一轮（串行，避免任务重叠） */
  private scheduleNextTick(now: Date): void {
    if (this.disposed) return;
    const delayMs = nextDailyDelayMs(now, RUN_HOUR);
    this.timer = setTimeout(() => {
      void this.tick();
    }, delayMs);
    this.timer.unref?.();
  }

  private async tick(): Promise<void> {
    const now = new Date();
    try {
      const result = await this.matchAuto.autoEnableGraduatingStudents(now);
      if (result.enabled > 0) {
        this.logger.log(
          `本轮毕业学年自动开启匹配完成：开启 ${result.enabled} 人` +
            `（扫描 ${result.scanned}，跳过 ${result.skipped}）`,
        );
      }
    } catch (err) {
      this.logger.warn(
        `毕业学年自动开启匹配心跳异常：${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      this.scheduleNextTick(now);
    }
  }
}

/** 距下一个 RUN_HOUR 点整的毫秒数（纯函数，便于单测） */
export function nextDailyDelayMs(now: Date, hour: number): number {
  const next = new Date(now);
  next.setHours(hour, 0, 0, 0);
  if (next.getTime() <= now.getTime()) {
    next.setDate(next.getDate() + 1);
  }
  return next.getTime() - now.getTime();
}
