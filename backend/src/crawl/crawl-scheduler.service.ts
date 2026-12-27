/**
 * F5-05 定时抓取任务（后台）：每日凌晨按各源 cron_expression 调度抓取。
 *
 * 实现：分钟级心跳（setTimeout 对齐到下一个整分钟，避免常驻轮询库依赖）——每分钟
 * 加载「已启用且合规通过」的抓取源，cron 命中当前分钟的依次执行 runCrawl(SCHEDULED)。
 * 单源失败不中断本轮（runCrawl 内部收敛为 FAILED 日志 + 失败告警）。
 *
 * 降级：CRAWL_SCHEDULER_ENABLED=false 时停用（部署多实例时可只在主实例开启）。
 * 心跳在 onModuleDestroy 清理，测试可用 runDueSources(now) 直接触发。
 */
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../config/app.config';
import { PrismaService } from '../prisma/prisma.service';
import { matchesCronExpression } from './crawl-cron';
import { CrawlEngineService } from './crawl-engine.service';

@Injectable()
export class CrawlSchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CrawlSchedulerService.name);

  /** 分钟级心跳定时器 */
  private timer: NodeJS.Timeout | null = null;

  private disposed = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly engine: CrawlEngineService,
    private readonly config: ConfigService<AppConfig>,
  ) {}

  /** 应用启动即开始分钟级心跳（对齐整分钟，秒位 0 触发） */
  onModuleInit(): void {
    if (this.config.get<boolean>('crawlSchedulerEnabled') === false) {
      this.logger.warn('CRAWL_SCHEDULER_ENABLED=false，定时抓取已停用');
      return;
    }
    this.scheduleNextTick();
    this.logger.log('定时抓取调度器已启动（分钟级心跳，按各源 cron 表达式执行）');
  }

  onModuleDestroy(): void {
    this.disposed = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  /** 调度下一分钟的心跳；tick 执行完毕后继续排下一轮（串行，避免任务重叠） */
  private scheduleNextTick(): void {
    if (this.disposed) return;
    const delayMs = 60_000 - (Date.now() % 60_000);
    this.timer = setTimeout(() => {
      void this.tick();
    }, delayMs);
    this.timer.unref?.();
  }

  private async tick(): Promise<void> {
    try {
      const triggered = await this.runDueSources(new Date());
      if (triggered.length > 0) {
        this.logger.log(`本轮定时抓取已触发 ${triggered.length} 个来源：${triggered.join('、')}`);
      }
    } catch (err) {
      this.logger.warn(`定时抓取心跳异常：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.scheduleNextTick();
    }
  }

  /**
   * 执行当前时刻命中的定时抓取（测试入口；now 可注入）。
   * 仅调度 enabled=true 且合规 PASSED 的来源；cron 表达式非法的来源跳过并记日志。
   */
  async runDueSources(now: Date): Promise<string[]> {
    const sources = await this.prisma.crawlSource.findMany({
      where: { enabled: true, complianceStatus: 'PASSED' },
    });
    const triggered: string[] = [];
    for (const source of sources) {
      if (!matchesCronExpression(source.cronExpression, now)) continue;
      try {
        await this.engine.runCrawl(source, 'SCHEDULED');
        triggered.push(source.name);
      } catch (err) {
        this.logger.warn(
          `定时抓取执行异常（source=${source.name}）：${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    return triggered;
  }
}
