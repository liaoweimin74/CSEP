/**
 * 岗位全流程相关类型与常量（对应后端 T09 /jobs 路由）：
 * 企业发布/管理（P22/P23）、就业办审核（P43）、岗位库（P30）。
 */

/** 岗位状态（与 Prisma JobStatus 一致） */
export type JobStatus =
  | "DRAFT"
  | "PENDING_REVIEW"
  | "PUBLISHED"
  | "OFFLINE"
  | "EXPIRED"
  | "REJECTED";

/** 岗位来源类型（手工 / 抓取） */
export type JobSourceType = "MANUAL" | "CRAWLED";

/** 工作性质 */
export type EmploymentType = "FULL_TIME" | "INTERNSHIP" | "PART_TIME";

/** 学历要求（ANY=不限） */
export type EducationLevel = "ASSOCIATE" | "BACHELOR" | "MASTER" | "DOCTORATE" | "ANY";

/** 提交动作：保存草稿 / 提交审核 */
export type JobAction = "DRAFT" | "SUBMIT";

/** 状态 → 展示文案/颜色 */
export const JOB_STATUS_META: Record<JobStatus, { label: string; color: string }> = {
  DRAFT: { label: "草稿", color: "default" },
  PENDING_REVIEW: { label: "待审核", color: "gold" },
  PUBLISHED: { label: "已发布", color: "green" },
  OFFLINE: { label: "已下架", color: "default" },
  EXPIRED: { label: "已过期", color: "orange" },
  REJECTED: { label: "已驳回", color: "red" },
};

/** 学历要求选项 */
export const EDUCATION_LEVEL_OPTIONS: Array<{ value: EducationLevel; label: string }> = [
  { value: "ANY", label: "不限" },
  { value: "ASSOCIATE", label: "专科" },
  { value: "BACHELOR", label: "本科" },
  { value: "MASTER", label: "硕士" },
  { value: "DOCTORATE", label: "博士" },
];

export const EDUCATION_LEVEL_LABELS: Record<EducationLevel, string> = {
  ANY: "不限",
  ASSOCIATE: "专科",
  BACHELOR: "本科",
  MASTER: "硕士",
  DOCTORATE: "博士",
};

/** 工作性质选项与文案 */
export const EMPLOYMENT_TYPE_OPTIONS: Array<{ value: EmploymentType; label: string }> = [
  { value: "FULL_TIME", label: "全职" },
  { value: "INTERNSHIP", label: "实习" },
  { value: "PART_TIME", label: "兼职" },
];

export const EMPLOYMENT_TYPE_LABELS: Record<EmploymentType, string> = {
  FULL_TIME: "全职",
  INTERNSHIP: "实习",
  PART_TIME: "兼职",
};

/** 来源筛选选项（F4-02） */
export const SOURCE_TYPE_OPTIONS: Array<{ value: JobSourceType; label: string }> = [
  { value: "MANUAL", label: "手工发布" },
  { value: "CRAWLED", label: "互联网抓取" },
];

/** 来源标签颜色（F4-04：手工 / 抓取 + 源名） */
export function sourceTagColor(type: JobSourceType): string {
  return type === "MANUAL" ? "green" : "geekblue";
}

/** 城市选项（与原型演示数据一致，可清空） */
export const CITY_OPTIONS = ["北京", "上海", "广州", "深圳", "合肥", "杭州", "成都", "武汉", "西安", "南京"].map(
  (v) => ({ value: v, label: v }),
);

/** 常用技能标签建议（Select tags 模式的候选） */
export const SKILL_TAG_SUGGESTIONS = [
  "Java",
  "Spring Boot",
  "MySQL",
  "Redis",
  "React",
  "TypeScript",
  "Node.js",
  "Python",
  "SQL",
  "C++",
  "嵌入式",
  "Linux",
  "Go",
  "Docker",
  "数据分析",
  "软件测试",
  "深度学习",
].map((v) => ({ value: v, label: v }));

/** 薪资展示：元/月 → 「15-25K」；缺失时显示「面议」 */
export function formatSalary(min: number | null, max: number | null): string {
  if (min == null && max == null) return "面议";
  const toK = (v: number | null, fallback: string) =>
    v == null ? fallback : v >= 1000 ? `${Math.round(v / 100) / 10}K` : `${v}元`;
  if (min != null && max != null) return `${toK(min, "")}-${toK(max, "")}`;
  return toK(min ?? max, "面议");
}

/** 截止时间展示（含过期标识由后端状态保证，这里只格式化日期） */
export function formatDeadline(deadline: string | null | undefined): string {
  return deadline ? `截止 ${deadline.slice(0, 10)}` : "长期有效";
}

// ---------------------------------------------------------------------------
// 请求/响应类型
// ---------------------------------------------------------------------------

/** 岗位发布/编辑请求体（字段口径：F3-2） */
export interface JobUpsertPayload {
  title?: string;
  description?: string;
  salaryMin?: number;
  salaryMax?: number;
  location?: string;
  city?: string;
  educationRequirement?: EducationLevel;
  majorRequirement?: string;
  skillTags?: string[];
  employmentType?: EmploymentType;
  headcount?: number;
  /** ISO 8601；提交审核时必须晚于当前时间 */
  deadline?: string;
  action: JobAction;
}

export interface JobActionResult {
  id: string;
  status: string;
  message: string;
}

/** 岗位库条目（P30 卡片） */
export interface JobLibraryItem {
  id: string;
  title: string;
  companyName: string;
  salaryMin: number | null;
  salaryMax: number | null;
  location: string;
  city: string | null;
  educationRequirement: EducationLevel;
  majorRequirement: string | null;
  skillTags: string[];
  employmentType: EmploymentType;
  deadline: string | null;
  publishedAt: string | null;
  source: { type: JobSourceType; label: string; sourceName: string | null };
}

export interface JobLibraryList {
  total: number;
  page: number;
  pageSize: number;
  items: JobLibraryItem[];
}

/** 岗位库筛选参数（F4-02 多条件组合） */
export interface JobLibraryQuery {
  keyword?: string;
  city?: string;
  sourceType?: JobSourceType;
  employmentType?: EmploymentType;
  educationRequirement?: EducationLevel;
  salaryMin?: number;
  salaryMax?: number;
  sort?: "TIME" | "SALARY";
  page?: number;
  pageSize?: number;
}

/** 公开岗位详情（仅已发布岗位可见） */
export interface JobPublicDetail {
  id: string;
  title: string;
  companyName: string;
  description: string;
  salaryMin: number | null;
  salaryMax: number | null;
  location: string;
  city: string | null;
  educationRequirement: EducationLevel;
  majorRequirement: string | null;
  skillTags: string[];
  employmentType: EmploymentType;
  headcount: number | null;
  deadline: string | null;
  publishedAt: string | null;
  status: string;
  sourceType: JobSourceType;
  sourceName: string | null;
  sourceUrl: string | null;
}

// ---------------------------------------------------------------------------
// 岗位搜索（T10：P13 推荐岗位列表 / P14 岗位详情入口）
// ---------------------------------------------------------------------------

/** 岗位搜索排序：MATCH=匹配度（学生；匿名按全文相关度回退）、TIME=发布时间、SALARY=薪资 */
export type JobSearchSort = "MATCH" | "TIME" | "SALARY";

/** 岗位方向候选（原型 P13 方向下拉；后端作为检索词作用于岗位名称/技能标签/职责要求） */
export const JOB_DIRECTION_OPTIONS = [
  "后端开发",
  "前端开发",
  "算法",
  "数据分析",
  "软件测试",
  "运维开发",
  "嵌入式",
  "产品",
  "运营",
].map((v) => ({ value: v, label: v }));

/** 排序选项（P13：匹配度 / 发布时间 / 薪资） */
export const JOB_SEARCH_SORT_OPTIONS: Array<{ value: JobSearchSort; label: string }> = [
  { value: "MATCH", label: "匹配度 ↓" },
  { value: "TIME", label: "发布时间 ↓" },
  { value: "SALARY", label: "薪资上限 ↓" },
];

/** 岗位搜索查询参数（对应后端 JobSearchQueryDto） */
export interface JobSearchQuery {
  keyword?: string;
  direction?: string;
  city?: string;
  major?: string;
  salaryMin?: number;
  salaryMax?: number;
  educationRequirement?: EducationLevel;
  employmentType?: EmploymentType;
  sourceType?: JobSourceType;
  /** ISO 日期（YYYY-MM-DD，含当天起） */
  publishedFrom?: string;
  /** ISO 日期（YYYY-MM-DD，含当天止） */
  publishedTo?: string;
  sort?: JobSearchSort;
  page?: number;
  pageSize?: number;
}

/** 岗位搜索条目：登录学生附匹配度与匹配理由摘要 */
export interface JobSearchItem {
  id: string;
  title: string;
  companyName: string;
  salaryMin: number | null;
  salaryMax: number | null;
  location: string;
  city: string | null;
  educationRequirement: EducationLevel;
  majorRequirement: string | null;
  skillTags: string[];
  employmentType: EmploymentType;
  deadline: string | null;
  publishedAt: string | null;
  source: { type: JobSourceType; label: string; sourceName: string | null };
  matchScore: number | null;
  matchReason: string | null;
}

export interface JobSearchList {
  total: number;
  page: number;
  pageSize: number;
  items: JobSearchItem[];
}

/** 企业端岗位条目（P23 管理列表 / 编辑回填） */
export interface JobOwnItem {
  id: string;
  title: string;
  companyName: string;
  status: JobStatus;
  rejectionReason: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  location: string;
  city: string | null;
  educationRequirement: EducationLevel;
  majorRequirement: string | null;
  skillTags: string[];
  employmentType: EmploymentType;
  headcount: number | null;
  deadline: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  applicationCount: number;
}

export interface JobOwnList {
  total: number;
  page: number;
  pageSize: number;
  items: JobOwnItem[];
}

/** 企业端岗位详情（含职责全文与来源信息） */
export type JobOwnDetail = JobOwnItem & {
  description: string;
  sourceType: JobSourceType;
  sourceName: string | null;
};

/** 企业端岗位列表查询 */
export interface JobOwnListQuery {
  status?: JobStatus;
  /** 岗位名称关键字（模糊匹配） */
  keyword?: string;
  page?: number;
  pageSize?: number;
}

/** 就业办岗位条目（P43 审核列表，含职责全文用于详情抽屉） */
export type JobAdminItem = JobOwnDetail;
export interface JobAdminList {
  total: number;
  page: number;
  pageSize: number;
  items: JobAdminItem[];
}

/** 就业办岗位列表查询 */
export interface JobAdminListQuery {
  status?: JobStatus;
  sourceType?: JobSourceType;
  keyword?: string;
  page?: number;
  pageSize?: number;
}

/** 岗位审核请求（F8-04：驳回理由必填） */
export interface JobReviewPayload {
  result: "APPROVE" | "REJECT";
  reason?: string;
}
