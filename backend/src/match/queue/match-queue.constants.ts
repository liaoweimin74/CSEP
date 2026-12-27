/**
 * T13 异步匹配流水线 · 队列常量与任务载荷类型（纯数据，无 Nest 依赖，便于单测）
 *
 * 匹配链路（技术路线 §3.3-3）：学生/岗位信息变更 → 发 match.calculate 任务 →
 * 规则 4 维（T11）+ AI 语义 2 维（T12）按权重加权 → 结果 upsert match_results 表。
 *
 * 去重与幂等口径：
 * - 任务使用稳定 jobId（studentCalculateJobId 等）：BullMQ 对「同 jobId 且仍在
 *   waiting/delayed/active」的添加去重——同一学生/岗位短时间多次变更只会触发一次计算；
 * - 任务完成即移除（removeOnComplete/removeOnFail），稳定 jobId 可在下次变更时复用；
 * - 处理器按 (student_id, job_id) 唯一键 upsert match_results，重放/并发不产生重复行。
 */

/** BullMQ 队列名（Redis 键前缀 bull:match） */
export const MATCH_QUEUE_NAME = 'match';

/** 任务名：学生/岗位信息变更触发的匹配计算（F6-2 实时触发） */
export const MATCH_JOB_CALCULATE = 'match.calculate';
/** 任务名：权重调整 / 手动触发的全量重算（F6-08） */
export const MATCH_JOB_RECALCULATE_ALL = 'match.recalculateAll';
/** 任务名：过期/下架/隐私退出等失配结果的批量清理 */
export const MATCH_JOB_CLEANUP = 'match.cleanup';

/** match.calculate 计算范围：按学生（该学生 × 全部在招岗位）/ 按岗位（全部可参与学生 × 该岗位） */
export const MATCH_CALCULATE_SCOPES = ['STUDENT', 'JOB'] as const;
export type MatchCalculateScope = (typeof MATCH_CALCULATE_SCOPES)[number];

/** match.calculate 载荷（scope=STUDENT 时必填 studentId；scope=JOB 时必填 jobId） */
export interface MatchCalculateJobData {
  kind: typeof MATCH_JOB_CALCULATE;
  scope: MatchCalculateScope;
  studentId?: string;
  jobId?: string;
  /** 触发来源（观测口径，如 resume.skills.replace / job.review.approve） */
  source: string;
}

/** match.recalculateAll 载荷（全量重算：全部可参与学生 × 全部在招岗位） */
export interface MatchRecalculateAllJobData {
  kind: typeof MATCH_JOB_RECALCULATE_ALL;
  /** 触发原因（如 权重配置变更 / 手动触发） */
  reason: string;
  source: string;
}

/** match.cleanup 载荷（清理不再参与匹配的失配结果） */
export interface MatchCleanupJobData {
  kind: typeof MATCH_JOB_CLEANUP;
  reason: string;
  source: string;
}

/** 队列任务载荷联合类型（任务名 = kind，处理器按 kind 分发） */
export type MatchQueueJobData =
  MatchCalculateJobData | MatchRecalculateAllJobData | MatchCleanupJobData;

/** 任务类型（metrics 计数口径） */
export type MatchTaskKind = MatchQueueJobData['kind'];

// ---------------------------------------------------------------------------
// 稳定 jobId 构造：短时间内的重复变更合并为一次计算（见文件头「去重」说明）
// 注：BullMQ v6 的自定义 jobId 不允许包含「:」，分隔符使用「-」
// ---------------------------------------------------------------------------

/** 学生维度计算任务的稳定 jobId */
export const studentCalculateJobId = (studentId: string): string =>
  `match-calc-student-${studentId}`;

/** 岗位维度计算任务的稳定 jobId */
export const jobCalculateJobId = (jobId: string): string => `match-calc-job-${jobId}`;

/** 全量重算任务的稳定 jobId */
export const RECALCULATE_ALL_JOB_ID = 'match-recalc-all';

/** 失配结果清理任务的稳定 jobId */
export const CLEANUP_JOB_ID = 'match-cleanup';
