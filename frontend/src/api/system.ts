/**
 * F10-02/F10-03 系统管理相关类型与 API：
 * - 系统配置（/system/configs，P50 系统配置区：敏感值掩码显示）；
 * - 操作日志审计（/system/audit-logs，P51 日志审计页：分页/筛选）。
 */

/** 配置项（读取视图：敏感项 value 仅掩码，如 ****abcd） */
export interface SystemConfigItem {
  key: string;
  category: string;
  description: string | null;
  isSecret: boolean;
  value: unknown;
  /** 敏感项是否已配置过（区分「已配置未变更」与「未配置」） */
  hasValue: boolean;
  updatedAt: string | null;
  updatedByName: string | null;
}

/** 保存配置请求体（敏感项 value 为明文提交、后端加密落库；不传保持原值） */
export interface SystemConfigSavePayload {
  value?: unknown;
  category?: string;
  description?: string;
  isSecret?: boolean;
}

/** 审计日志条目（P51 表格：时间、操作人、角色、操作、对象、IP、结果、说明） */
export interface AuditLogItem {
  id: string;
  createdAt: string;
  actorId: string | null;
  actorName: string | null;
  actorRole: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  result: "SUCCESS" | "FAILURE" | "REJECTED" | "DENIED";
  reason: string | null;
  ipAddress: string | null;
  userAgent: string | null;
}

/** 审计日志查询条件（F10-03） */
export interface AuditLogQuery {
  page?: number;
  pageSize?: number;
  /** 操作类型（后端按前缀匹配，如 user.review 命中 user.review.approve） */
  action?: string;
  actorName?: string;
  targetType?: string;
  result?: AuditLogItem["result"];
  start?: string;
  end?: string;
  keyword?: string;
}

export interface PagedAuditLogs {
  total: number;
  page: number;
  pageSize: number;
  items: AuditLogItem[];
}

/** 操作结果展示元信息（P51 结果列 Tag 配色） */
export const AUDIT_RESULT_META: Record<AuditLogItem["result"], { label: string; color: string }> = {
  SUCCESS: { label: "成功", color: "green" },
  FAILURE: { label: "失败", color: "red" },
  REJECTED: { label: "驳回", color: "orange" },
  DENIED: { label: "拒绝", color: "volcano" },
};

/** 常见配置分类元信息（P50 系统配置区 Tab 分组） */
export const CONFIG_CATEGORY_META: Record<string, { label: string; color: string }> = {
  mail: { label: "邮件网关", color: "blue" },
  sms: { label: "短信网关", color: "cyan" },
  ai: { label: "AI 服务", color: "purple" },
  match: { label: "匹配引擎", color: "geekblue" },
  crawl: { label: "抓取引擎", color: "gold" },
  general: { label: "通用", color: "default" },
};

/** 未知的分类回退展示 */
export function categoryMeta(category: string): { label: string; color: string } {
  return CONFIG_CATEGORY_META[category] ?? { label: category, color: "default" };
}

/** ISO 时间转 YYYY-MM-DD HH:mm（P51 时间列展示） */
export function formatAuditTime(iso: string): string {
  return iso.slice(0, 16).replace("T", " ");
}
