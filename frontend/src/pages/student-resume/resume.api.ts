import { api } from "../../api/client";
import type { TrainingStage } from "../../api/student";

/** 性别（与后端 Gender 枚举一致） */
export type Gender = "MALE" | "FEMALE" | "OTHER" | "UNDISCLOSED";

/** 学历（学生可选值，不含 ANY） */
export type Degree = "ASSOCIATE" | "BACHELOR" | "MASTER" | "DOCTORATE";

/** 工作性质（与后端 EmploymentType 枚举一致） */
export type EmploymentType = "FULL_TIME" | "INTERNSHIP" | "PART_TIME";

/** 技能熟练度（原型 P11：了解/掌握/熟练/精通） */
export type SkillLevel = "BEGINNER" | "INTERMEDIATE" | "ADVANCED" | "EXPERT";

export const GENDER_OPTIONS: Array<{ value: Gender; label: string }> = [
  { value: "MALE", label: "男" },
  { value: "FEMALE", label: "女" },
  { value: "OTHER", label: "其他" },
  { value: "UNDISCLOSED", label: "保密" },
];

export const DEGREE_OPTIONS: Array<{ value: Degree; label: string }> = [
  { value: "ASSOCIATE", label: "专科" },
  { value: "BACHELOR", label: "本科" },
  { value: "MASTER", label: "硕士" },
  { value: "DOCTORATE", label: "博士" },
];

export const EMPLOYMENT_TYPE_OPTIONS: Array<{ value: EmploymentType; label: string }> = [
  { value: "FULL_TIME", label: "全职" },
  { value: "INTERNSHIP", label: "实习" },
  { value: "PART_TIME", label: "兼职" },
];

export const SKILL_LEVEL_OPTIONS: Array<{ value: SkillLevel; label: string }> = [
  { value: "BEGINNER", label: "了解" },
  { value: "INTERMEDIATE", label: "掌握" },
  { value: "ADVANCED", label: "熟练" },
  { value: "EXPERT", label: "精通" },
];

export const PROJECT_TYPE_OPTIONS: Array<{ value: "PROJECT" | "INTERNSHIP"; label: string }> = [
  { value: "PROJECT", label: "项目" },
  { value: "INTERNSHIP", label: "实习" },
];

export function degreeLabel(value: string): string {
  return DEGREE_OPTIONS.find((o) => o.value === value)?.label ?? value;
}

export function genderLabel(value: string): string {
  return GENDER_OPTIONS.find((o) => o.value === value)?.label ?? value;
}

export function employmentTypeLabel(value: string): string {
  return EMPLOYMENT_TYPE_OPTIONS.find((o) => o.value === value)?.label ?? value;
}

export function skillLevelLabel(value: string | undefined): string {
  if (!value) return "";
  return SKILL_LEVEL_OPTIONS.find((o) => o.value === value)?.label ?? value;
}

// ---------------------------------------------------------------------------
// 数据契约（与后端 ResumeView 一致）
// ---------------------------------------------------------------------------

export interface BasicInfo {
  name: string;
  gender: Gender;
  studentNo: string;
  email: string | null;
  phone: string | null;
  major: string;
  degree: Degree;
  /** T17 新增：培养阶段/年级（8 值；学号/邮箱不可改，本字段可选维护） */
  gradeStage: TrainingStage;
  enrollmentYear: number;
  graduationYear: number;
  summary: string | null;
}

export interface EducationExperience {
  school: string;
  major: string;
  degree: Degree | string;
  startDate: string;
  endDate: string;
  gpa?: number;
}

export interface Skill {
  name: string;
  level?: SkillLevel;
}

export interface ProjectExperience {
  name: string;
  role: string;
  type?: "PROJECT" | "INTERNSHIP";
  startDate: string;
  endDate: string;
  description: string;
  link?: string;
}

export interface Intention {
  expectedJobDirection: string | null;
  expectedCities: string[];
  expectedSalaryMin: number | null;
  expectedSalaryMax: number | null;
  employmentType: EmploymentType;
}

export interface PortfolioLink {
  name: string;
  url: string;
}

export interface ResumeAttachmentMeta {
  objectKey: string;
  fileName: string;
  mimeType: string;
  size: number;
  uploadedAt: string;
}

export interface ResumeView {
  basicInfo: BasicInfo;
  educationExperiences: EducationExperience[];
  skills: Skill[];
  projects: ProjectExperience[];
  intention: Intention;
  portfolioLinks: PortfolioLink[];
  resumeAttachment: ResumeAttachmentMeta | null;
  profileCompleteness: number;
}

/** 附件上传接口返回（未绑定） */
export interface AttachmentUploadResult {
  objectKey: string;
  fileName: string;
  mimeType: string;
  size: number;
}

/** 附件预览/下载 URL 接口返回 */
export interface AttachmentUrlResult {
  url: string;
  fileName: string;
  mimeType: string | null;
  expiresIn: number;
}

// ---------------------------------------------------------------------------
// API 调用（简历七组字段 + 附件）
// ---------------------------------------------------------------------------

const RESUME_BASE = "/students/me/resume";

export const resumeApi = {
  /** 简历总览（七组字段 + 完整度） */
  get: () => api.get<ResumeView>(RESUME_BASE),

  /** 基本信息（性别/手机号/简介/培养阶段；学号/邮箱不可改——提交白名单外字段将 400） */
  updateBasicInfo: (data: {
    gender?: Gender;
    phone?: string;
    summary?: string;
    gradeStage?: TrainingStage;
  }) => api.put<ResumeView>(`${RESUME_BASE}/basic-info`, data),

  /** 教育经历全量保存（= 增删改） */
  replaceEducation: (items: EducationExperience[]) =>
    api.put<ResumeView>(`${RESUME_BASE}/education`, { items }),

  /** 技能全量保存 */
  replaceSkills: (items: Skill[]) => api.put<ResumeView>(`${RESUME_BASE}/skills`, { items }),

  /** 项目/实习全量保存 */
  replaceProjects: (items: ProjectExperience[]) =>
    api.put<ResumeView>(`${RESUME_BASE}/projects`, { items }),

  /** 求职意向保存 */
  updateIntention: (data: {
    expectedJobDirection: string;
    expectedCities: string[];
    expectedSalaryMin: number;
    expectedSalaryMax: number;
    employmentType: EmploymentType;
  }) => api.put<ResumeView>(`${RESUME_BASE}/intention`, data),

  /** 作品链接全量保存 */
  replacePortfolio: (items: PortfolioLink[]) =>
    api.put<ResumeView>(`${RESUME_BASE}/portfolio`, { items }),

  /** 附件上传（multipart，PDF/Word ≤5MB），返回对象 Key（未绑定） */
  uploadAttachment: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return api.post<AttachmentUploadResult>(`${RESUME_BASE}/attachment/upload`, form, {
      headers: { "Content-Type": "multipart/form-data" },
      timeout: 30000,
    });
  },

  /** 绑定附件元信息（覆盖旧附件） */
  bindAttachment: (meta: {
    objectKey: string;
    fileName: string;
    mimeType: string;
    size: number;
  }) => api.put<ResumeView>(`${RESUME_BASE}/attachment`, meta),

  /** 获取附件预览/下载预签名 URL */
  attachmentUrl: (mode: "preview" | "download") =>
    api.get<AttachmentUrlResult>(`${RESUME_BASE}/attachment/url`, { params: { mode } }),

  /** 删除附件 */
  removeAttachment: () => api.delete<ResumeView>(`${RESUME_BASE}/attachment`),
};

/** 格式化文件大小（B/KB/MB） */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
