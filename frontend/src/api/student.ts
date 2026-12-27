import { api, silentConfig } from "./client";

/**
 * 学生档案 / 匹配开关相关类型与常量（T17 / F1-01、F2-01、F2-08、F12-04）。
 * 接口依据：JING-5 API 契约 v1.1（API-1~API-5），不自行假设字段。
 */

/** 培养阶段/年级 8 值枚举（与后端 TrainingStage 一致：本科大一~大四 / 硕士研一~研三 / 博士） */
export type TrainingStage =
  | "BACHELOR_1"
  | "BACHELOR_2"
  | "BACHELOR_3"
  | "BACHELOR_4"
  | "MASTER_1"
  | "MASTER_2"
  | "MASTER_3"
  | "DOCTORATE";

/** 培养阶段/年级下拉选项（P02 注册必选 / P11 基本信息可选维护） */
export const GRADE_STAGE_OPTIONS: Array<{ value: TrainingStage; label: string }> = [
  { value: "BACHELOR_1", label: "本科大一" },
  { value: "BACHELOR_2", label: "本科大二" },
  { value: "BACHELOR_3", label: "本科大三" },
  { value: "BACHELOR_4", label: "本科大四" },
  { value: "MASTER_1", label: "硕士研一" },
  { value: "MASTER_2", label: "硕士研二" },
  { value: "MASTER_3", label: "硕士研三" },
  { value: "DOCTORATE", label: "博士" },
];

export function gradeStageLabel(value: string | null | undefined): string {
  if (!value) return "—";
  return GRADE_STAGE_OPTIONS.find((o) => o.value === value)?.label ?? value;
}

/**
 * API-4 · GET /api/students/me/match-status（契约 v1.1）：
 * 匹配开关状态与提示口径；调用即触发毕业学年惰性兜底（幂等）。
 * hint 仅 matchEnabled=false 时为提示文案，开启态一律 null。
 */
export interface MatchStatusView {
  gradeStage: TrainingStage;
  graduationYear: number;
  privacyLevel: "VISIBLE_TO_ENTERPRISE" | "ADMIN_ONLY" | "PRIVATE";
  matchEnabled: boolean;
  matchAutoEnabled: boolean;
  matchEnabledAt: string | null;
  academicYear: number;
  targetGraduationYear: number;
  hint: string | null;
}

/**
 * API-5 · PUT /api/students/me/match-enabled（契约 v1.1）：
 * privacyHint 仅当 matchEnabled=true 且隐私档位非「对企业可见」时返回（否则字段缺省）。
 */
export interface MatchEnabledUpdateView {
  matchEnabled: boolean;
  matchAutoEnabled: boolean;
  matchEnabledAt: string | null;
  privacyHint?: string;
}

/** 匹配开关未开启态提示文案（契约原文，仅作 hint 缺失时的兜底展示） */
export const MATCH_HINT_DISABLED = "进入毕业学年自动开启，可手动提前开启";

// ---------------------------------------------------------------------------
// API 调用（匹配开关状态 + 手动开关）
// ---------------------------------------------------------------------------

export const studentMatchApi = {
  /** 开关状态（含毕业学年惰性兜底副作用；404=无学生档案由调用方静默处理） */
  getStatus: () =>
    api.get<MatchStatusView>("/students/me/match-status", silentConfig()),

  /** 手动开启/关闭企业双向匹配（不改动隐私档位；可随时撤回） */
  updateEnabled: (matchEnabled: boolean) =>
    api.put<MatchEnabledUpdateView>("/students/me/match-enabled", { matchEnabled }),
};
