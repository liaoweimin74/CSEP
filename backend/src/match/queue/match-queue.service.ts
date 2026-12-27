/**
 * T13 异步匹配流水线 · MatchQueueService（队列装配 + 生产者）
 *
 * 生命周期：
 * - onModuleInit：探测 Redis → 创建 BullMQ Queue + Worker（消费者为 MatchProcessorService）。
 *   Redis 不可达或 MATCH_QUEUE_ENABLED=false 时自动降级：队列停用、触发事件跳过并计入
 *   enqueueSkipped 指标，业务接口不受影响（丢失的触发可通过全量重算补齐，见交付说明）。
 * - onModuleDestroy：优雅关闭（先停 Worker 再关 Queue，不丢在途任务）。
 *
 * 生产者（触发钩子，F6-2 实时触发）：
 * - enqueueStudentChanged：学生简历/隐私/审核变更 → match.calculate(STUDENT)；
 * - enqueueJobChanged：岗位创建/编辑/提交/审核/下架变更 → match.calculate(JOB)；
 * - enqueueFullRecalculation：权重变更 → match.recalculateAll（F6-08，异步不阻塞请求）；
 * - enqueueCleanup：懒惰过期等场景的失配结果批量清理。
 *
 * 去重：稳定 jobId（见 match-queue.constants.ts）+ removeOnComplete/removeOnFail——
 * 同一学生/岗位/重算的待处理任务在队列中至多一个，短时重复变更合并为一次计算；
 * 处理器按 (student_id, job_id) 唯一键 upsert，重放与并发均幂等。
 *
 * 入队为 fire-and-forget（void 返回 + 内部捕获）：Redis 抖动不阻塞业务写路径。
 */
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue, Worker } from 'bullmq';
import type { AppConfig } from '../../config/app.config';
import { MatchProcessorService, type MatchTaskSummary } from './match-processor';
import {
  CLEANUP_JOB_ID,
  MATCH_JOB_CALCULATE,
  MATCH_JOB_CLEANUP,
  MATCH_JOB_RECALCULATE_ALL,
  MATCH_QUEUE_NAME,
  RECALCULATE_ALL_JOB_ID,
  jobCalculateJobId,
  studentCalculateJobId,
} from './match-queue.constants';
import type { MatchQueueJobData, MatchTaskKind } from './match-queue.constants';
import { MatchQueueMetricsService } from './match-queue-metrics.service';

/** Redis 连接探测超时（毫秒）：超过即降级停用队列 */
export const REDIS_PROBE_TIMEOUT_MS = 3000;

/** Worker 并发默认值（每实例同时处理的任务数） */
export const DEFAULT_WORKER_CONCURRENCY = 2;

/** 重算全量扫描的每页学生数默认值 */
export const DEFAULT_RECALC_PAGE_SIZE = 100;

/** withTimeout：为 Promise 加超时（超时拒绝，底层不取消） */
export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  message: string,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  // 超时后败者的迟到拒绝不再冒泡（避免 unhandledRejection）
  promise.catch(() => undefined);
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** 手动触发入队的结果（POST /match/recalculate 响应） */
export interface MatchEnqueueResult {
  queued: boolean;
  jobId: string | null;
  /** 未入队原因（queued=true 时为 null） */
  reason: string | null;
}

@Injectable()
export class MatchQueueService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MatchQueueService.name);

  private queue: Queue<MatchQueueJobData> | null = null;

  private worker: Worker<MatchQueueJobData> | null = null;

  private enabled = false;

  private disabledReason: string | null = '匹配队列尚未初始化';

  private initPromise: Promise<void> | null = null;

  constructor(
    private readonly config: ConfigService<AppConfig>,
    private readonly processor: MatchProcessorService,
    private readonly metrics: MatchQueueMetricsService,
  ) {}

  // -------------------------------------------------------------------------
  // 生命周期
  // -------------------------------------------------------------------------

  /** 初始化队列与 Worker；失败自动降级（不阻塞应用启动） */
  async onModuleInit(): Promise<void> {
    await this.ensureInit();
  }

  /** 优雅关闭：先停 Worker（等待在途任务完成）再关 Queue */
  async onModuleDestroy(): Promise<void> {
    if (this.worker) {
      await this.worker.close().catch((err: unknown) => this.warn('关闭匹配 Worker 失败', err));
      this.worker = null;
    }
    if (this.queue) {
      await this.queue.close().catch((err: unknown) => this.warn('关闭匹配队列失败', err));
      this.queue = null;
    }
  }

  private ensureInit(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = this.initialize();
    }
    return this.initPromise;
  }

  private async initialize(): Promise<void> {
    if (this.config.get<boolean>('matchQueueEnabled') === false) {
      this.markDisabled('MATCH_QUEUE_ENABLED=false，匹配队列已停用');
      return;
    }

    const queue = new Queue<MatchQueueJobData>(MATCH_QUEUE_NAME, {
      connection: {
        url: this.config.get<string>('redisUrl') ?? 'redis://localhost:6379',
        maxRetriesPerRequest: null,
      },
      defaultJobOptions: { removeOnComplete: true, removeOnFail: true },
    });
    const backend = queue.getBackend();
    // error 事件必须监听（未监听的 error 事件会导致进程崩溃）
    queue.on('error', (err: Error) => {
      this.warn('匹配队列连接异常', err);
    });
    backend.connection.on('error', (err: Error) => {
      this.warn('Redis 连接异常', err);
    });

    try {
      const client = (await withTimeout(
        backend.connection.client,
        REDIS_PROBE_TIMEOUT_MS,
        'Redis 连接超时',
      )) as { ping?: () => Promise<unknown> };
      await withTimeout(
        client.ping?.() ?? Promise.resolve(),
        REDIS_PROBE_TIMEOUT_MS,
        'Redis PING 超时',
      );
    } catch (err) {
      await this.discardQueue(queue, backend);
      this.markDisabled(
        `Redis 不可用，匹配队列降级停用（${err instanceof Error ? err.message : String(err)}）`,
      );
      return;
    }

    this.queue = queue;
    this.enabled = true;
    this.disabledReason = null;

    const concurrency =
      this.config.get<number>('matchWorkerConcurrency') ?? DEFAULT_WORKER_CONCURRENCY;
    const worker = new Worker<MatchQueueJobData, MatchTaskSummary>(
      MATCH_QUEUE_NAME,
      (job) => this.processor.process(job),
      {
        connection: {
          url: this.config.get<string>('redisUrl') ?? 'redis://localhost:6379',
          maxRetriesPerRequest: null,
        },
        concurrency,
        // 全量重算为长任务：延长锁时长，配合 BullMQ 锁自动续期防误判 stall
        lockDuration: 120_000,
      },
    );
    worker.on('completed', (job, summary) => {
      const durationMs = Date.now() - (job.processedOn ?? job.timestamp);
      this.metrics.recordCompleted(job.data.kind, durationMs, summary ?? {});
    });
    worker.on('failed', (job, err) => {
      if (job) {
        this.metrics.recordFailed(job.data.kind);
      }
      this.warn(`匹配任务失败：${job?.name ?? '?'}（${job?.id ?? '?'}）`, err);
    });
    worker.on('error', (err: Error) => {
      this.warn('匹配 Worker 异常', err);
    });
    this.worker = worker;

    this.metrics.setAvailability(true, null);
    this.logger.log(`匹配队列已启动（queue=${MATCH_QUEUE_NAME}，concurrency=${concurrency}）`);
  }

  /** 降级：标记停用并计入指标（触发事件将按 skip 计数，不抛错） */
  private markDisabled(reason: string): void {
    this.enabled = false;
    this.disabledReason = reason;
    this.metrics.setAvailability(false, reason);
    this.logger.warn(reason);
  }

  /** 探测失败后丢弃半初始化的队列连接 */
  private async discardQueue(
    queue: Queue<MatchQueueJobData>,
    backend: { connection: { disconnect: (wait?: boolean) => Promise<void> } },
  ): Promise<void> {
    try {
      await withTimeout(
        backend.connection.disconnect(true),
        REDIS_PROBE_TIMEOUT_MS,
        'disconnect 超时',
      );
    } catch {
      // 忽略：连接从未建立
    }
    try {
      await withTimeout(queue.close(), REDIS_PROBE_TIMEOUT_MS, 'queue.close 超时');
    } catch {
      // 忽略：尽力而为
    }
  }

  private warn(message: string, err?: unknown): void {
    const detail = err instanceof Error ? err.message : err != null ? String(err) : '';
    this.logger.warn(detail ? `${message}：${detail}` : message);
  }

  // -------------------------------------------------------------------------
  // 生产者：触发钩子（学生/岗位保存时发任务）
  // -------------------------------------------------------------------------

  /** 学生信息变更（简历/隐私/审核）→ match.calculate(STUDENT)；去重合并短时重复触发 */
  enqueueStudentChanged(studentId: string, source: string): void {
    void this.add(
      { kind: MATCH_JOB_CALCULATE, scope: 'STUDENT', studentId, source },
      studentCalculateJobId(studentId),
    );
  }

  /** 岗位信息变更（创建/编辑/提交/审核/下架）→ match.calculate(JOB)；去重合并短时重复触发 */
  enqueueJobChanged(jobId: string, source: string): void {
    void this.add(
      { kind: MATCH_JOB_CALCULATE, scope: 'JOB', jobId, source },
      jobCalculateJobId(jobId),
    );
  }

  /** 失配结果批量清理（懒惰过期等场景）；去重：同一时刻至多一个清理任务待处理 */
  enqueueCleanup(reason: string, source: string): void {
    void this.add({ kind: MATCH_JOB_CLEANUP, reason, source }, CLEANUP_JOB_ID);
  }

  /** 权重变更 → 全量重算（fire-and-forget；业务侧无需等待结果） */
  enqueueFullRecalculation(reason: string, source: string): void {
    void this.add({ kind: MATCH_JOB_RECALCULATE_ALL, reason, source }, RECALCULATE_ALL_JOB_ID);
  }

  /** 手动触发全量重算（awaitable）：返回是否成功入队，供接口响应 */
  async recalculateAll(reason: string, source: string): Promise<MatchEnqueueResult> {
    try {
      const job = await this.add(
        { kind: MATCH_JOB_RECALCULATE_ALL, reason, source },
        RECALCULATE_ALL_JOB_ID,
      );
      return job != null
        ? { queued: true, jobId: job.id ?? null, reason: null }
        : { queued: false, jobId: null, reason: this.disabledReason };
    } catch (err) {
      return {
        queued: false,
        jobId: null,
        reason: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /** 当前队列实例（metrics 快照读取实时计数用；未启用为 null） */
  get currentQueue(): Queue<MatchQueueJobData> | null {
    return this.queue;
  }

  /** 队列是否可用（启用且 Redis 就绪） */
  get isAvailable(): boolean {
    return this.enabled;
  }

  // -------------------------------------------------------------------------
  // 内部：入队（fire-and-forget，失败只计指标与日志）
  // -------------------------------------------------------------------------

  /**
   * 入队：等待初始化（含 Redis 探测，最多 3s）→ 队列可用则 add（稳定 jobId 去重）→
   * 成功/跳过/失败分别计入指标；任何异常不外抛（业务写路径不受队列故障影响）。
   */
  private async add(data: MatchQueueJobData, jobId: string): Promise<{ id?: string } | null> {
    const kind: MatchTaskKind = data.kind;
    try {
      await this.ensureInit();
      if (!this.queue) {
        this.metrics.recordEnqueueSkipped(kind);
        return null;
      }
      const job = await this.queue.add(kind, data, {
        jobId,
        ...this.jobOptions(data.kind),
      });
      this.metrics.recordEnqueued(kind);
      return job;
    } catch (err) {
      this.metrics.recordEnqueueFailed(kind);
      this.warn(`匹配任务入队失败（${kind}，jobId=${jobId}）`, err);
      return null;
    }
  }

  /** 各任务类型的重试与保留策略 */
  private jobOptions(kind: MatchTaskKind): {
    attempts: number;
    backoff?: { type: string; delay: number };
  } {
    const maxAttempts = this.config.get<number>('matchJobMaxAttempts') ?? 3;
    switch (kind) {
      case MATCH_JOB_CALCULATE:
        // 单对计算失败（DB 抖动等）自动重试；处理器幂等，重放安全
        return { attempts: maxAttempts, backoff: { type: 'exponential', delay: 3000 } };
      case MATCH_JOB_RECALCULATE_ALL:
        // 长任务不自动重试（避免重复的大范围计算）；可经权重保存/手动接口重新触发
        return { attempts: 1 };
      case MATCH_JOB_CLEANUP:
        return { attempts: 2, backoff: { type: 'fixed', delay: 5000 } };
      default:
        return { attempts: maxAttempts };
    }
  }
}
