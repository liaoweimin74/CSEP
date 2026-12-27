/**
 * T17 自动开启扫描 · 进程内轻量指标（与 MatchQueueMetricsService 同风格计数器，
 * 字段前缀 student_match_，设计 §5 指标表；GET /match/queue/metrics 同页面可并入消费）。
 *
 * OBS-2：student_match_scan_failed 纳入日检——累计计数 persistedSnapshot() 供
 * 运维日检读取（含本轮与累计两个口径），单学生事务失败不中断整批但必须可观测。
 */
import { Injectable } from '@nestjs/common';

/** 单轮扫描摘要（runDailyScan 返回值，亦为 completed 指标来源） */
export interface StudentMatchScanSummary {
  /** 是否因队列降级未执行（matchQueueEnabled=false / Redis 不可用） */
  disabled: boolean;
  /** 是否因 Advisory 锁被他实例持有而跳过 */
  lockSkipped: boolean;
  /** 是否触及 maxPages 上限（断点续跑） */
  truncated: boolean;
  scanned: number;
  enabled: number;
  skippedEventKey: number;
  /** 单学生事务失败数（本轮） */
  failed: number;
  /** 因背压/降级跳过重算入队数（本轮，转 deferred 补偿） */
  enqueueDeferred: number;
  /** 邮件记 PENDING 数（本轮） */
  emailPending: number;
  /** 本轮总耗时（毫秒；disabled/lockSkipped 时为 0） */
  durationMs: number;
}

/** 进程内累计指标快照 */
export interface StudentMatchMetricsSnapshot {
  student_match_scan_scanned: number;
  student_match_scan_enabled: number;
  student_match_scan_skipped_eventkey: number;
  student_match_scan_failed: number;
  student_match_scan_disabled: number;
  student_match_scan_truncated: number;
  student_match_enqueue_deferred: number;
  student_match_email_pending: number;
  student_match_scan_last_duration_ms: number;
}

@Injectable()
export class StudentMatchMetricsService {
  private scanned = 0;
  private enabled = 0;
  private skippedEventKey = 0;
  private failed = 0;
  private disabled = 0;
  private truncated = 0;
  private enqueueDeferred = 0;
  private emailPending = 0;
  private lastDurationMs = 0;

  /** 记录一轮扫描结果（OBS-2：failed 计入累计，供日检） */
  recordScanRun(summary: StudentMatchScanSummary): void {
    this.scanned += summary.scanned;
    this.enabled += summary.enabled;
    this.skippedEventKey += summary.skippedEventKey;
    this.failed += summary.failed;
    this.enqueueDeferred += summary.enqueueDeferred;
    this.emailPending += summary.emailPending;
    this.lastDurationMs = summary.durationMs;
    if (summary.disabled) this.disabled += 1;
    if (summary.truncated) this.truncated += 1;
  }

  /** 记录一次降级（Queue/Worker 未创建或探测失败） */
  recordScanDisabled(): void {
    this.disabled += 1;
  }

  /** 当前累计快照 */
  snapshot(): StudentMatchMetricsSnapshot {
    return {
      student_match_scan_scanned: this.scanned,
      student_match_scan_enabled: this.enabled,
      student_match_scan_skipped_eventkey: this.skippedEventKey,
      student_match_scan_failed: this.failed,
      student_match_scan_disabled: this.disabled,
      student_match_scan_truncated: this.truncated,
      student_match_enqueue_deferred: this.enqueueDeferred,
      student_match_email_pending: this.emailPending,
      student_match_scan_last_duration_ms: this.lastDurationMs,
    };
  }
}
