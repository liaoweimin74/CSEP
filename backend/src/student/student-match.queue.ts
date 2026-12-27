/**
 * T17 毕业学年自动开启 · 定时扫描队列（REV-5 方向 ① 最小 Worker）。
 *
 * 与 T13 匹配队列（match-queue.service.ts）完全独立：
 * - 队列名 csep.student-match，仅承载一个 repeatable 任务 student.match.auto_enable_daily
 *   （jobId student-match:auto-enable-daily，每日 01:00，时区与学年判定同源 ACADEMIC_YEAR_TIMEZONE）；
 * - Worker concurrency=1，processor 仅调用 StudentMatchScheduler.runDailyScan(new Date())——
 *   扫描逻辑（游标分页/Advisory 锁/断点续跑/背压/deferred）全部在 Scheduler 内；
 * - 降级（MATCH_QUEUE_ENABLED=false / Redis 不可达 / 注册失败）：仅 WARN + 计
 *   student_match_scan_disabled，由学生端 match-status / GET /match/me/jobs 惰性兜底
 *   补偿（B-1 已接线：MatchQueryService 列表入口触发 ensureAutoEnabledForUser）；
 * - 多实例去重四层保险：repeatable 任务单份注册（重复 add 幂等）→ 单队列单消费者
 *   （concurrency=1）→ Advisory 锁 → eventKey + CAS 数据层幂等。
 */
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue, Worker } from 'bullmq';
import type { AppConfig } from '../config/app.config';
import { StudentMatchScheduler } from './student-match.scheduler';
import { StudentMatchMetricsService } from './student-match.metrics.service';

/** BullMQ 队列名（Redis 键前缀 bull:csep.student-match） */
export const STUDENT_MATCH_QUEUE_NAME = 'csep.student-match';

/** 任务名：毕业学年自动开启每日扫描 */
export const STUDENT_MATCH_JOB_NAME = 'student.match.auto_enable_daily';

/** repeatable 任务稳定 jobId（BullMQ v6 自定义 jobId 不允许「:」→ 用「-」） */
export const STUDENT_MATCH_REPEAT_JOB_ID = 'student-match:auto-enable-daily';

/** 每日 01:00 执行（学年时区） */
export const STUDENT_MATCH_SCAN_CRON = '0 1 * * *';

@Injectable()
export class StudentMatchQueueService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StudentMatchQueueService.name);

  private queue: Queue | null = null;

  private worker: Worker | null = null;

  constructor(
    private readonly config: ConfigService<AppConfig>,
    private readonly scheduler: StudentMatchScheduler,
    private readonly metrics: StudentMatchMetricsService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (this.config.get<boolean>('matchQueueEnabled') === false) {
      this.markDisabled('MATCH_QUEUE_ENABLED=false，毕业学年自动开启定时扫描停用');
      return;
    }
    const connection = {
      url: this.config.get<string>('redisUrl') ?? 'redis://localhost:6379',
      maxRetriesPerRequest: null,
    };
    const queue = new Queue(STUDENT_MATCH_QUEUE_NAME, { connection });
    queue.on('error', (err: Error) => {
      this.warn('学生匹配扫描队列连接异常', err);
    });
    try {
      // Redis 探测（与 MatchQueueService 同模式）：连接不可达即降级停用
      const backend = queue.getBackend();
      backend.connection.on('error', (err: Error) => {
        this.warn('Redis 连接异常', err);
      });
      const client = (await backend.connection.client) as { ping?: () => Promise<unknown> };
      await client.ping?.();
      // repeatable 任务注册（BullMQ v6 Job Scheduler）：同 schedulerId 重复 upsert 幂等
      await queue.upsertJobScheduler(
        STUDENT_MATCH_REPEAT_JOB_ID,
        {
          pattern: STUDENT_MATCH_SCAN_CRON,
          tz: this.config.get<string>('academicYearTimezone') ?? 'Asia/Shanghai',
        },
        {
          name: STUDENT_MATCH_JOB_NAME,
          data: {},
          opts: { removeOnComplete: { count: 7 }, removeOnFail: { count: 30 } },
        },
      );
      // REV-5 方向 ①：最小 Worker（concurrency=1），processor 只调 runDailyScan
      const worker = new Worker<void>(
        STUDENT_MATCH_QUEUE_NAME,
        () => this.scheduler.runDailyScan(new Date()),
        { connection, concurrency: 1, lockDuration: 120_000 },
      );
      worker.on('failed', (job, err) => {
        this.warn(`毕业学年自动开启扫描任务失败（${job?.id ?? '?'}）`, err);
      });
      worker.on('error', (err: Error) => {
        this.warn('学生匹配扫描 Worker 异常', err);
      });
      this.queue = queue;
      this.worker = worker;
      this.logger.log(
        `学生匹配扫描队列已启动（queue=${STUDENT_MATCH_QUEUE_NAME}，cron=${STUDENT_MATCH_SCAN_CRON}）`,
      );
    } catch (err) {
      await this.close();
      this.markDisabled(
        `Redis 不可用，毕业学年自动开启定时扫描降级停用（${
          err instanceof Error ? err.message : String(err)
        }）`,
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.close();
  }

  private async close(): Promise<void> {
    if (this.worker) {
      await this.worker
        .close()
        .catch((err: unknown) => this.warn('关闭学生匹配扫描 Worker 失败', err));
      this.worker = null;
    }
    if (this.queue) {
      await this.queue.close().catch((err: unknown) => this.warn('关闭学生匹配扫描队列失败', err));
      this.queue = null;
    }
  }

  private markDisabled(reason: string): void {
    this.metrics.recordScanDisabled();
    this.logger.warn(reason);
  }

  private warn(message: string, err?: unknown): void {
    const detail = err instanceof Error ? err.message : err != null ? String(err) : '';
    this.logger.warn(detail ? `${message}：${detail}` : message);
  }
}
