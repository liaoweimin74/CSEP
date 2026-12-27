/**
 * 投递闭环相关类型与常量（对应后端 T15 /applications 路由）：
 * 一键投递（P14）、学生投递管理（P16）、企业候选人管理（P25）。
 * 投递状态机（F2-5）：已投递 / 已查看 / 面试邀约 / 已录用 / 已拒绝 / 已撤销。
 */

/** 投递状态（与 Prisma ApplicationStatus 枚举一致） */
export type ApplicationStatus =
  | "SUBMITTED"
  | "VIEWED"
  | "INTERVIEW_INVITED"
  | "OFFERED"
  | "REJECTED"
  | "WITHDRAWN";

/** 状态 → 展示文案/颜色（与原型 P16 标签色一致） */
export const APPLICATION_STATUS_META: Record<ApplicationStatus, { label: string; color: string }> = {
  SUBMITTED: { label: "已投递", color: "default" },
  VIEWED: { label: "已查看", color: "blue" },
  INTERVIEW_INVITED: { label: "面试邀约", color: "green" },
  OFFERED: { label: "已录用", color: "gold" },
  REJECTED: { label: "已拒绝", color: "red" },
  WITHDRAWN: { label: "已撤销", color: "default" },
};

export function applicationStatusLabel(status: string): string {
  return APPLICATION_STATUS_META[status as ApplicationStatus]?.label ?? status;
}

/** 企业端候选人状态分组（P25 左侧 Tabs） */
export type EnterpriseCandidateGroup = "ALL" | "PENDING" | "INTERVIEW" | "OFFERED" | "REJECTED";

/** 分组 → 后端 status 查询参数（逗号分隔；ALL 不传） */
export const ENTERPRISE_GROUP_STATUS: Record<Exclude<EnterpriseCandidateGroup, "ALL">, string> = {
  PENDING: "SUBMITTED,VIEWED",
  INTERVIEW: "INTERVIEW_INVITED",
  OFFERED: "OFFERED",
  REJECTED: "REJECTED",
};

/** 学生端状态 Tab（P16） */
export const STUDENT_STATUS_TABS: Array<{ key: "ALL" | ApplicationStatus; label: string }> = [
  { key: "ALL", label: "全部" },
  { key: "SUBMITTED", label: "已投递" },
  { key: "VIEWED", label: "已查看" },
  { key: "INTERVIEW_INVITED", label: "面试邀约" },
  { key: "OFFERED", label: "已录用" },
  { key: "REJECTED", label: "已拒绝" },
  { key: "WITHDRAWN", label: "已撤销" },
];

/** 企业端状态分组 Tab（P25） */
export const ENTERPRISE_GROUP_TABS: Array<{ key: EnterpriseCandidateGroup; label: string }> = [
  { key: "ALL", label: "全部" },
  { key: "PENDING", label: "待处理" },
  { key: "INTERVIEW", label: "面试中" },
  { key: "OFFERED", label: "已录用" },
  { key: "REJECTED", label: "已拒绝" },
];

/** 进行中的投递（可撤销；同岗位唯一） */
export const ACTIVE_APPLICATION_STATUSES: ApplicationStatus[] = [
  "SUBMITTED",
  "VIEWED",
  "INTERVIEW_INVITED",
  "OFFERED",
];

export function isActiveApplication(status: string): boolean {
  return ACTIVE_APPLICATION_STATUSES.includes(status as ApplicationStatus);
}

// ---------------------------------------------------------------------------
// 数据契约（与后端 ApplicationService 视图一致）
// ---------------------------------------------------------------------------

/** 投递快照中的岗位简要信息 */
export interface ApplicationJobBrief {
  id: string;
  title: string;
  companyName: string;
  city: string | null;
  location: string;
  salaryMin: number | null;
  salaryMax: number | null;
  employmentType: string;
  deadline: string | null;
  publishedAt: string | null;
}

/** 状态时间线条目（applications.status_history） */
export interface ApplicationStatusEntry {
  status: ApplicationStatus;
  at: string;
  byUserId?: string | null;
  byRole?: string | null;
  note?: string | null;
}

/** 投递附件快照（含预签名下载 URL 时可下载） */
export interface ApplicationAttachmentMeta {
  objectKey: string;
  fileName: string;
  mimeType: string;
  size: number;
  uploadedAt: string;
  url: string | null;
}

/** 学生投递列表条目（P16 表格行） */
export interface StudentApplicationItem {
  id: string;
  status: ApplicationStatus;
  createdAt: string;
  updatedAt: string;
  matchScoreSnapshot: number | null;
  attachment: { fileName: string; size: number } | null;
  job: ApplicationJobBrief;
}

export interface StudentApplicationList {
  total: number;
  page: number;
  pageSize: number;
  items: StudentApplicationItem[];
}

/** 学生投递详情（时间线 + 附件 URL；不含企业备注） */
export interface StudentApplicationDetail extends StudentApplicationItem {
  statusHistory: ApplicationStatusEntry[];
  attachment: ApplicationAttachmentMeta | null;
}

/** P14 一键投递按钮态（同岗位当前投递状态） */
export interface ApplicationByJobState {
  applied: boolean;
  status: ApplicationStatus | null;
  applicationId: string | null;
  createdAt: string | null;
  canReapply: boolean;
}

/** 企业候选人列表条目（P25 左侧列表） */
export interface EnterpriseApplicationItem {
  id: string;
  jobId: string;
  jobTitle: string;
  status: ApplicationStatus;
  createdAt: string;
  updatedAt: string;
  employerNote: string | null;
  matchScoreSnapshot: number | null;
  student: {
    studentId: string;
    name: string;
    studentNo: string;
    major: string;
    degree: string;
    graduationYear: number;
    school: string;
  };
}

export interface EnterpriseApplicationList {
  total: number;
  page: number;
  pageSize: number;
  items: EnterpriseApplicationItem[];
}

/** 企业候选人详情（P25 右侧：学生简历 + 时间线 + 备注） */
export interface EnterpriseApplicationDetail {
  id: string;
  status: ApplicationStatus;
  createdAt: string;
  updatedAt: string;
  employerNote: string | null;
  matchScoreSnapshot: number | null;
  statusHistory: ApplicationStatusEntry[];
  resumeSnapshot: Record<string, unknown> | null;
  attachment: ApplicationAttachmentMeta | null;
  job: ApplicationJobBrief;
  student: {
    studentId: string;
    name: string;
    studentNo: string;
    major: string;
    degree: string;
    graduationYear: number;
    school: string;
    gender: string;
    summary: string | null;
    skills: Array<{ name: string; level?: string }>;
    projects: Array<{
      name: string;
      role: string;
      type?: string;
      startDate: string;
      endDate: string;
      description: string;
      link?: string;
    }>;
    educationExperiences: Array<{
      school: string;
      major: string;
      degree: string;
      startDate: string;
      endDate: string;
      gpa?: number;
    }>;
    portfolioLinks: Array<{ name: string; url: string }>;
    intention: {
      expectedJobDirection: string | null;
      expectedCities: string[];
      expectedSalaryMin: number | null;
      expectedSalaryMax: number | null;
      employmentType: string;
    };
  };
}

/** 投递附件上传返回（未绑定） */
export interface ApplicationAttachmentUploadResult {
  objectKey: string;
  fileName: string;
  mimeType: string;
  size: number;
}

/** 企业可推进的目标状态 */
export type EnterpriseTargetStatus = Extract<
  ApplicationStatus,
  "VIEWED" | "INTERVIEW_INVITED" | "OFFERED" | "REJECTED"
>;

// ---------------------------------------------------------------------------
// API 调用
// ---------------------------------------------------------------------------

import { api } from "./client";

export interface StudentApplicationQuery {
  status?: ApplicationStatus;
  page?: number;
  pageSize?: number;
}

export interface EnterpriseApplicationQuery {
  jobId?: string;
  status?: string; // 逗号分隔（如 SUBMITTED,VIEWED）
  keyword?: string;
  page?: number;
  pageSize?: number;
}

export const applicationApi = {
  /** 一键投递（attachment 不传 = 自动携带当前简历绑定附件） */
  apply: (data: {
    jobId: string;
    attachment?: { objectKey: string; fileName: string; mimeType: string; size: number };
  }) => api.post<{ id: string; status: ApplicationStatus; jobId: string }>("/applications", data),

  /** 投递附件上传（multipart，PDF/Word ≤5MB），返回对象 Key（未绑定） */
  uploadAttachment: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return api.post<ApplicationAttachmentUploadResult>("/applications/attachment/upload", form, {
      timeout: 30000,
    });
  },

  /** 同岗位当前投递状态（P14 按钮态；未投递返回 applied=false） */
  byJob: (jobId: string) =>
    api.get<ApplicationByJobState>(`/applications/mine/by-job/${jobId}`),

  /** 我的投递列表（状态筛选 + 分页，P16） */
  listMine: (params: StudentApplicationQuery) =>
    api.get<StudentApplicationList>("/applications/mine", { params }),

  /** 我的投递详情（状态时间线 + 附件下载） */
  mineDetail: (id: string) => api.get<StudentApplicationDetail>(`/applications/mine/${id}`),

  /** 撤销投递 */
  withdraw: (id: string) =>
    api.post<{ id: string; status: string }>(`/applications/mine/${id}/withdraw`),

  /** 候选人列表（岗位/状态/关键字筛选 + 分页，P25） */
  enterpriseList: (params: EnterpriseApplicationQuery) =>
    api.get<EnterpriseApplicationList>("/applications/enterprise", { params }),

  /** 候选人详情（首次查看自动「已查看」；含附件下载 URL） */
  enterpriseDetail: (id: string) =>
    api.get<EnterpriseApplicationDetail>(`/applications/enterprise/${id}`),

  /** 候选人备注（仅企业可见；空串清除） */
  updateNote: (id: string, note: string) =>
    api.put<{ id: string; employerNote: string | null }>(
      `/applications/enterprise/${id}/note`,
      { note },
    ),

  /** 投递状态变更（面试邀约/录用/拒绝/标记已查看） */
  changeStatus: (id: string, status: EnterpriseTargetStatus, note?: string) =>
    api.post<{ id: string; status: ApplicationStatus }>(
      `/applications/enterprise/${id}/status`,
      { status, note },
    ),
};
