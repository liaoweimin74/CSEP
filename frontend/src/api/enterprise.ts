/**
 * 企业认证相关类型与接口（对应后端 T05 /enterprise 路由）。
 */

/** 企业规模（与 Prisma EnterpriseScale 一致） */
export type EnterpriseScale = "UNDER_20" | "SIZE_20_100" | "SIZE_100_500" | "OVER_500";

/** 企业账号状态（与 Prisma AccountStatus 一致） */
export type EnterpriseStatus = "PENDING_REVIEW" | "ACTIVE" | "REJECTED" | "DISABLED";

/** 营业执照上传响应 */
export interface LicenseUploadResult {
  objectKey: string;
  fileName: string;
  mimeType: string;
  size: number;
}

/** 企业注册请求体 */
export interface EnterpriseRegisterPayload {
  username: string;
  password: string;
  name: string;
  unifiedSocialCreditCode: string;
  industry?: string;
  scale?: EnterpriseScale;
  contactName: string;
  contactPhone: string;
  email?: string;
  license: {
    objectKey: string;
    fileName?: string;
    mimeType?: string;
    size?: number;
  };
}

/** 企业注册响应 */
export interface EnterpriseRegisterResult {
  userId: string;
  enterpriseId: string;
  status: string;
  message: string;
}

/** 审核列表行 */
export interface AdminEnterpriseItem {
  id: string;
  name: string;
  unifiedSocialCreditCode: string;
  industry: string | null;
  scale: string | null;
  contactName: string;
  contactPhone: string | null;
  status: EnterpriseStatus;
  rejectionReason: string | null;
  createdAt: string;
  account: { username: string; email: string | null; status: string };
  license: { objectKey: string; fileName: string | null; mimeType: string | null };
}

/** 审核列表响应 */
export interface AdminEnterpriseList {
  total: number;
  page: number;
  pageSize: number;
  items: AdminEnterpriseItem[];
}

/** 企业详情（就业办视角，含执照预签名 URL） */
export interface AdminEnterpriseDetail {
  id: string;
  userId: string;
  name: string;
  unifiedSocialCreditCode: string;
  industry: string | null;
  scale: string | null;
  contactName: string;
  contactPhone: string | null;
  description: string | null;
  status: EnterpriseStatus;
  rejectionReason: string | null;
  createdAt: string;
  account: { username: string; name: string; email: string | null; status: string };
  license: {
    objectKey: string;
    fileName: string | null;
    mimeType: string | null;
    uploadedAt: string | null;
    url: string;
  };
}

/** 审核响应 */
export interface EnterpriseReviewResult {
  id: string;
  status: string;
  message: string;
}

/** 企业端自查响应（T08 P21 资料页数据源，license.url 为只读预览预签名地址） */
export interface OwnEnterprise {
  id: string;
  name: string;
  unifiedSocialCreditCode: string;
  industry: string | null;
  scale: string | null;
  contactName: string;
  contactPhone: string | null;
  description: string | null;
  status: EnterpriseStatus;
  rejectionReason: string | null;
  license: {
    objectKey: string;
    fileName: string | null;
    mimeType: string | null;
    uploadedAt: string | null;
    /** 营业执照只读预览地址（MinIO 预签名，10 分钟有效） */
    url: string;
  };
  account: { username: string; email: string | null; status: string };
}

/** 企业资料维护请求体（P21/F3-01：企业名称与统一社会信用代码不可修改） */
export interface EnterpriseProfilePayload {
  industry?: string;
  scale?: EnterpriseScale;
  contactName: string;
  contactPhone: string;
  email?: string;
  description?: string;
}

/** 企业工作台聚合数据（P10 企业版：岗位计数 + 投递统计 + 最近投递） */
export interface EnterpriseDashboard {
  enterpriseName: string;
  jobs: {
    total: number;
    byStatus: Partial<Record<"DRAFT" | "PENDING_REVIEW" | "PUBLISHED" | "OFFLINE" | "EXPIRED" | "REJECTED", number>>;
  };
  applications: { total: number; pending: number };
  recentApplications: Array<{
    id: string;
    status: string;
    createdAt: string;
    job: { id: string; title: string };
    student: { id: string; name: string | null; studentNo: string };
  }>;
}

/** 状态 → 展示文案/颜色 */
export const ENTERPRISE_STATUS_META: Record<EnterpriseStatus, { label: string; color: string }> = {
  PENDING_REVIEW: { label: "待审核", color: "gold" },
  ACTIVE: { label: "正常", color: "green" },
  REJECTED: { label: "已驳回", color: "red" },
  DISABLED: { label: "已禁用", color: "default" },
};

/** 企业规模文案 */
export const ENTERPRISE_SCALE_LABELS: Record<EnterpriseScale, string> = {
  UNDER_20: "20 人以下",
  SIZE_20_100: "20-100 人",
  SIZE_100_500: "100-500 人",
  OVER_500: "500 人以上",
};

/** 行业选项（与原型 P03 一致） */
export const INDUSTRY_OPTIONS = [
  "互联网/信息技术",
  "制造业",
  "数据服务",
  "智能制造",
  "金融",
  "教育",
  "其他",
].map((v) => ({ value: v, label: v }));
