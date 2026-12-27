/** 四类角色（与后端 UserRole 枚举一致） */
export type Role = "STUDENT" | "ENTERPRISE" | "EMPLOYMENT_ADMIN" | "SYSTEM_ADMIN";

/** 角色中文名 */
export const ROLE_LABELS: Record<Role, string> = {
  STUDENT: "学生",
  ENTERPRISE: "企业",
  EMPLOYMENT_ADMIN: "就业办管理员",
  SYSTEM_ADMIN: "系统管理员",
};

/** 登录后各角色的工作台首页 */
export const ROLE_HOME: Record<Role, string> = {
  STUDENT: "/student/dashboard",
  ENTERPRISE: "/company/dashboard",
  EMPLOYMENT_ADMIN: "/admin/dashboard",
  SYSTEM_ADMIN: "/sys/accounts",
};

/** 当前登录用户（/auth/me 返回结构） */
export interface CurrentUser {
  id: string;
  username: string;
  role: Role;
  name: string;
  studentNo?: string;
  enterpriseName?: string;
}
