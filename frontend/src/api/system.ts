/**
 * F10 系统管理前端类型与 API：
 * - F10-01 账号权限管理（对应后端 /system/accounts 路由，系统管理员专属）；
 * - F10-02 系统配置（/system/configs，P50 系统配置区：敏感值掩码显示）；
 * - F10-03 操作日志审计（/system/audit-logs，P51 日志审计页：分页/筛选）。
 */

import type { Role } from "../auth/roles";

export type { Role };

/** 账号状态（与 Prisma AccountStatus 一致） */
export type AccountStatus = "PENDING_REVIEW" | "ACTIVE" | "REJECTED" | "DISABLED";

/** 状态 → 展示文案/颜色 */
export const ACCOUNT_STATUS_META: Record<AccountStatus, { label: string; color: string }> = {
  PENDING_REVIEW: { label: "待审核", color: "gold" },
  ACTIVE: { label: "正常", color: "green" },
  REJECTED: { label: "已驳回", color: "red" },
  DISABLED: { label: "已禁用", color: "default" },
};

/** 新建/改角色可选的管理角色（学生/企业账号由注册流程产生） */
export const MANAGEABLE_ROLES: Role[] = ["EMPLOYMENT_ADMIN", "SYSTEM_ADMIN"];

/** 账号列表行 */
export interface AccountItem {
  id: string;
  username: string;
  name: string;
  role: Role;
  status: AccountStatus;
  email: string | null;
  phone: string | null;
  rejectionReason: string | null;
  lastLoginAt: string | null;
  createdAt: string;
  /** 关联档案提示：学生学号 / 企业名称 */
  profileBrief: string | null;
}

/** 账号列表响应 */
export interface AccountList {
  total: number;
  page: number;
  pageSize: number;
  items: AccountItem[];
}

/** 新建管理账号请求体 */
export interface CreateAccountPayload {
  username: string;
  name: string;
  role: Role;
  password: string;
  email?: string;
  phone?: string;
}

/** 禁用/启用请求体 */
export interface UpdateAccountStatusPayload {
  status: "ACTIVE" | "DISABLED";
  reason?: string;
}

/** 角色修改请求体 */
export interface UpdateAccountRolePayload {
  role: Role;
  reason?: string;
}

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
