/**
 * F10-01 账号权限管理（对应后端 /system/accounts 路由，系统管理员专属）。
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
