/**
 * T13 异步匹配流水线 · 队列监控指标（进程内计数 + 队列实时状态快照）
 *
 * 指标口径（技术路线 §3.4 可观测：请求量/队列积压/AI 调用耗时）：
 * - 入队：enqueued（成功）/ enqueueSkipped（未启用或 Redis 不可用被跳过，事件丢失需
 *   通过全量重算补齐）/ enqueueFailed（Redis 写入失败）；
 * - 处理：completed / failed（按任务类型分列）+ 各类型耗时（平均/最大）；
 * - 结果：pairsComputed（参与计算的对数）、resultsUpserted（match_results 写入数）、
 *   resultsRemoved（退出匹配清理数）、semanticDegraded（语义维度降级对数）；
 * - 队列状态：waiting/active/delayed/failed 等实时计数（来自 BullMQ getJobCounts，
 *   completed 因 removeOnComplete 即时移除恒为 0，历史量看 counters）；
 * - 全量重算：lastRecalcAll 最近一次执行摘要（进度/耗时/产出）。
 *
 * 计数器为进程内存口径（重启清零）；多实例部署时 Prometheus 聚合各实例指标即可，
 * 本服务提供 JSON 快照接口（GET /match/queue/metrics，就业办看板 P40/T22 消费）。
 */
import { Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';
import {
  MATCH_JOB_CALCULATE,
  MATCH_JOB_CLEANUP,
  MATCH_JOB_RECALCULATE_ALL,
} from './match-queue.constants';
import type { MatchTaskKind } from './match-queue.constants';

/** 单任务类型的耗时统计 */
export interface MatchTaskDurationStats {
  /** 完成次数（failed 不计入耗时，另见 counters.failed） */
  count: number;
  totalMs: number;
  avgMs: number;
  maxMs: number;
}

/** 进程内计数器（跨重启不持久化，重置由进程重启完成） */
export interface MatchQueueMetricsCounters {
  enqueued: Record<MatchTaskKind, number>;
  /** 队列未启用/Redis 不可用导致的入队跳过（触发事件丢失，需全量重算补齐） */
  enqueueSkipped: Record<MatchTaskKind, number>;
  /** 入队写入失败（Redis 异常） */
  enqueueFailed: Record<MatchTaskKind, number>;
  completed: Record<MatchTaskKind, number>;
  failed: Record<MatchTaskKind, number>;
  pairsComputed: number;
  resultsUpserted: number;
  resultsRemoved: number;
  semanticDegraded: number;
}

/** 最近一次全量重算摘要（match.recalculateAll 完成后记录） */
export interface MatchQueueLastRecalcAll {
  at: string;
  reason: string;
  durationMs: number;
  studentsScanned: number;
  jobsScanned: number;
  pairsComputed: number;
  resultsUpserted: number;
  resultsRemoved: number;
}

/** 队列实时状态（BullMQ getJobCounts，未启用时为 null） */
export interface MatchQueueLiveCounts {
  waiting: number;
  active: number;
  completed: number;
  failed: number;
  delayed: number;
  paused: number;
}

/** 指标快照（GET /match/queue/metrics 响应体） */
export interface MatchQueueMetricsSnapshot {
  /** 队列是否可用（启用且 Redis 就绪） */
  enabled: boolean;
  /** 不可用原因（enabled=true 时为 null） */
  disabledReason: string | null;
  counters: MatchQueueMetricsCounters;
  durations: Record<MatchTaskKind, MatchTaskDurationStats>;
  lastRecalcAll: MatchQueueLastRecalcAll | null;
  queue: MatchQueueLiveCounts | null;
}

function zeroKindCounters(): Record<MatchTaskKind, number> {
  return {
    [MATCH_JOB_CALCULATE]: 0,
    [MATCH_JOB_RECALCULATE_ALL]: 0,
    [MATCH_JOB_CLEANUP]: 0,
  };
}

function emptyDurations(): Record<MatchTaskKind, MatchTaskDurationStats> {
  return {
    [MATCH_JOB_CALCULATE]: { count: 0, totalMs: 0, avgMs: 0, maxMs: 0 },
    [MATCH_JOB_RECALCULATE_ALL]: { count: 0, totalMs: 0, avgMs: 0, maxMs: 0 },
    [MATCH_JOB_CLEANUP]: { count: 0, totalMs: 0, avgMs: 0, maxMs: 0 },
  };
}

@Injectable()
export class MatchQueueMetricsService {
  private counters: MatchQueueMetricsCounters = {
    enqueued: zeroKindCounters(),
    enqueueSkipped: zeroKindCounters(),
    enqueueFailed: zeroKindCounters(),
    completed: zeroKindCounters(),
    failed: zeroKindCounters(),
    pairsComputed: 0,
    resultsUpserted: 0,
    resultsRemoved: 0,
    semanticDegraded: 0,
  };

  private durations = emptyDurations();

  private lastRecalcAll: MatchQueueLastRecalcAll | null = null;

  private enabled = false;

  private disabledReason: string | null = '匹配队列尚未初始化';

  /** 队列可用性（由 MatchQueueService 在初始化/降级时设置） */
  setAvailability(enabled: boolean, reason: string | null): void {
    this.enabled = enabled;
    this.disabledReason = enabled ? null : reason;
  }

  recordEnqueued(kind: MatchTaskKind): void {
    this.counters.enqueued[kind] += 1;
  }

  /** 清理结果计数（处理器在删除失配结果时累加） */
  recordResultsRemoved(count: number): void {
    this.counters.resultsRemoved += count;
  }

  recordEnqueueSkipped(kind: MatchTaskKind): void {
    this.counters.enqueueSkipped[kind] += 1;
  }

  recordEnqueueFailed(kind: MatchTaskKind): void {
    this.counters.enqueueFailed[kind] += 1;
  }

  recordFailed(kind: MatchTaskKind): void {
    this.counters.failed[kind] += 1;
  }

  /** 任务成功完成：累计耗时统计 + 结果产出计数 */
  recordCompleted(
    kind: MatchTaskKind,
    durationMs: number,
    summary: {
      pairsComputed?: number;
      resultsUpserted?: number;
      resultsRemoved?: number;
      semanticDegraded?: number;
    } = {},
  ): void {
    this.counters.completed[kind] += 1;
    const stat = this.durations[kind];
    stat.count += 1;
    stat.totalMs += durationMs;
    stat.avgMs = stat.count > 0 ? Math.round(stat.totalMs / stat.count) : 0;
    stat.maxMs = Math.max(stat.maxMs, Math.round(durationMs));
    this.counters.pairsComputed += summary.pairsComputed ?? 0;
    this.counters.resultsUpserted += summary.resultsUpserted ?? 0;
    this.counters.resultsRemoved += summary.resultsRemoved ?? 0;
    this.counters.semanticDegraded += summary.semanticDegraded ?? 0;
  }

  /** 全量重算完成摘要（覆盖旧值，仅保留最近一次） */
  recordRecalcAll(summary: MatchQueueLastRecalcAll): void {
    this.lastRecalcAll = summary;
  }

  /** 组装快照；传入队列实例时附带实时计数（失败不阻塞快照返回） */
  async snapshot(queue?: Queue | null): Promise<MatchQueueMetricsSnapshot> {
    let live: MatchQueueLiveCounts | null = null;
    if (queue) {
      try {
        const counts = await queue.getJobCounts();
        live = {
          waiting: counts.waiting ?? 0,
          active: counts.active ?? 0,
          completed: counts.completed ?? 0,
          failed: counts.failed ?? 0,
          delayed: counts.delayed ?? 0,
          paused: counts.paused ?? 0,
        };
      } catch {
        live = null;
      }
    }
    return {
      enabled: this.enabled,
      disabledReason: this.disabledReason,
      counters: { ...this.counters },
      durations: { ...this.durations },
      lastRecalcAll: this.lastRecalcAll,
      queue: live,
    };
  }
}
