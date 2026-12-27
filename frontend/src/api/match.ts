/**
 * 匹配相关类型与常量：
 * - 权重配置（T11 /match/weights 路由，原型 P44）；
 * - 匹配结果查询与展示（T14 /match/me/jobs、/match/jobs/:jobId/students，原型 P10/P13/P14/P24）。
 * 6 个匹配维度（F6-1）：规则 4 维（技能/学历专业/地点/薪资）+ AI 语义 2 维
 * （岗位方向/经历相关度，得分由 T12 提供）。
 */

/** 匹配维度标识（与后端 match-engine、match_results 列一致） */
export type MatchDimension =
  | "skill"
  | "educationMajor"
  | "location"
  | "salary"
  | "directionSemantic"
  | "experienceSemantic";

/** 权重（百分比口径 0-100，总和恒等于 100） */
export type MatchWeightsPercent = Record<MatchDimension, number>;

/** 维度类型：规则打分 / AI 语义 */
export type MatchDimensionKind = "RULE" | "AI";

/** 维度展示元信息（顺序与原型 P44 滑杆一致） */
export const MATCH_DIMENSIONS_META: Array<{
  key: MatchDimension;
  label: string;
  kind: MatchDimensionKind;
  description: string;
}> = [
  {
    key: "skill",
    label: "技能匹配",
    kind: "RULE",
    description: "学生技能 vs 岗位技能标签命中比例",
  },
  {
    key: "educationMajor",
    label: "学历/专业",
    kind: "RULE",
    description: "学生学历、专业与岗位要求符合度",
  },
  {
    key: "location",
    label: "工作地点",
    kind: "RULE",
    description: "学生期望城市 vs 岗位所在城市",
  },
  {
    key: "salary",
    label: "薪资匹配",
    kind: "RULE",
    description: "岗位薪资范围对期望薪资的覆盖度",
  },
  {
    key: "directionSemantic",
    label: "岗位方向语义",
    kind: "AI",
    description: "求职方向与岗位职责语义相似度（T12 AI）",
  },
  {
    key: "experienceSemantic",
    label: "经历相关度语义",
    kind: "AI",
    description: "项目/实习经历与岗位相关度（T12 AI）",
  },
];

export const RULE_DIMENSIONS: MatchDimension[] = [
  "skill",
  "educationMajor",
  "location",
  "salary",
];

export const SEMANTIC_DIMENSIONS: MatchDimension[] = ["directionSemantic", "experienceSemantic"];

/** 权重合计面板（原型 P44 右侧：规则维度合计 / AI 维度合计 / 总和） */
export interface WeightSums {
  rules: number;
  semantic: number;
  total: number;
}

/** 系统预设（后端下发，可一键套用） */
export interface WeightPreset {
  key: string;
  name: string;
  weights: MatchWeightsPercent;
}

/** 权重配置响应（GET /match/weights 与 PUT 成功响应同构） */
export interface MatchWeightConfig {
  weights: MatchWeightsPercent;
  sums: WeightSums;
  /** 当前权重命中的预设 key（自定义配置为 null） */
  presetKey: string | null;
  presets: WeightPreset[];
  updatedAt: string | null;
  updatedByName: string | null;
  /** stored=读取库中配置；default=未配置或配置损坏，已回退系统预设 */
  source: "stored" | "default";
  /** 保存接口返回的提示语（GET 为 null） */
  message: string | null;
}

/** 计算权重合计（前端实时展示用，与后端 sums 口径一致） */
export function computeSums(weights: MatchWeightsPercent): WeightSums {
  const sum = (dims: MatchDimension[]) =>
    Math.round(dims.reduce((acc, dim) => acc + (Number(weights[dim]) || 0), 0) * 100) / 100;
  const rules = sum(RULE_DIMENSIONS);
  const semantic = sum(SEMANTIC_DIMENSIONS);
  return { rules, semantic, total: Math.round((rules + semantic) * 100) / 100 };
}

/** 是否满足「总和=100%」保存条件（F6-03 校验口径，与后端一致） */
export function sumsTo100(weights: MatchWeightsPercent): boolean {
  return Math.abs(computeSums(weights).total - 100) < 1e-6;
}

/** 草稿与服务端权重是否一致（用于「未修改禁用保存」） */
export function sameWeights(a: MatchWeightsPercent, b: MatchWeightsPercent): boolean {
  return MATCH_DIMENSIONS_META.every(({ key }) => Number(a[key]) === Number(b[key]));
}

// ---------------------------------------------------------------------------
// 匹配结果查询与展示（T14：P10/P13/P14/P24；对应后端 /match/me/jobs、/match/jobs/:jobId/students）
// ---------------------------------------------------------------------------

/** 学生端推荐岗位排序（F6-5：匹配度降序为默认，可切换发布时间/薪资） */
export type MatchJobSort = "MATCH" | "TIME" | "SALARY";

/** 企业端推荐学生排序（F3-3：匹配度降序为默认，可切换最近更新） */
export type MatchStudentSort = "MATCH" | "TIME";

/** 单维度可解释明细（后端 MatchDimensionReasonView） */
export interface MatchDimensionReasonView {
  score: number;
  summary: string;
  /** 技能维度：命中的岗位技能标签 */
  matched?: string[];
  /** 技能维度：未命中的岗位技能标签 */
  missing?: string[];
  /** AI 语义维度：余弦相似度 */
  cosine?: number | null;
  /** AI 语义维度：得分来源（embedding | fallback） */
  source?: string | null;
}

/** 6 维明细表（键为 MatchDimension） */
export type MatchDimensionsView = Record<MatchDimension, MatchDimensionReasonView>;

/** AI 语义附加元信息（降级原因/模型） */
export interface MatchSemanticMeta {
  degraded: boolean | null;
  degradeReason: string | null;
  model: string | null;
}

/** 匹配岗位简要信息（推荐卡片 / 匹配分析上下文） */
export interface MatchedJobBrief {
  id: string;
  title: string;
  companyName: string;
  salaryMin: number | null;
  salaryMax: number | null;
  location: string;
  city: string | null;
  educationRequirement: string;
  majorRequirement: string | null;
  skillTags: string[];
  employmentType: string;
  headcount: number | null;
  deadline: string | null;
  publishedAt: string | null;
  source: { type: string; label: string; sourceName: string | null };
}

/** 学生端推荐岗位条目（T17 双态 DTO：未开启态 matchId/matchScore/reason/computedAt 均为 null） */
export interface MatchedJobItem {
  matchId: string | null;
  matchScore: number | null;
  reason: string | null;
  computedAt: string | null;
  job: MatchedJobBrief;
}

export interface MatchedJobList {
  total: number;
  page: number;
  pageSize: number;
  /** T17 新增：当前匹配开关状态（未开启态为 false 且带 hint） */
  matchEnabled: boolean;
  /** T17 新增：未开启态提示文案；开启态 null */
  hint: string | null;
  items: MatchedJobItem[];
}

/** 学生端推荐岗位查询参数（GET /match/me/jobs） */
export interface StudentMatchJobsQuery {
  sort?: MatchJobSort;
  page?: number;
  pageSize?: number;
  direction?: string;
  city?: string;
  salaryMin?: number;
  salaryMax?: number;
  educationRequirement?: string;
  employmentType?: string;
  sourceType?: string;
}

/** 企业端可见的学生简要信息（P24 卡片 / 明细抽屉上下文） */
export interface MatchedStudentBrief {
  studentId: string;
  name: string;
  major: string;
  degree: string;
  graduationYear: number;
  school: string;
  skills: string[];
  summary: string | null;
  expectedJobDirection: string | null;
  updatedAt: string;
}

/** 企业端推荐学生条目 */
export interface MatchedStudentItem {
  matchId: string;
  matchScore: number;
  reason: string;
  computedAt: string;
  student: MatchedStudentBrief;
}

export interface MatchedStudentList {
  total: number;
  page: number;
  pageSize: number;
  items: MatchedStudentItem[];
}

/** 企业端推荐学生查询参数（GET /match/jobs/:jobId/students） */
export interface EnterpriseMatchStudentsQuery {
  sort?: MatchStudentSort;
  page?: number;
  pageSize?: number;
  major?: string;
  degree?: string;
  city?: string;
}

/** 单对匹配完整明细（P14 匹配分析面板 / P24 匹配明细抽屉） */
export interface MatchDetailResponse {
  matchId: string;
  matchScore: number;
  reason: string;
  computedAt: string;
  algorithmVersion: string;
  dimensions: MatchDimensionsView;
  /** 计算时使用的权重快照（百分比口径） */
  weights: MatchWeightsPercent;
  semantic: MatchSemanticMeta | null;
  /** 学生视角附带岗位信息；企业视角为 null */
  job: MatchedJobBrief | null;
  /** 企业视角附带学生信息；学生视角为 null */
  student: MatchedStudentBrief | null;
}

/** 排序选项（学生端推荐岗位） */
export const MATCH_JOB_SORT_OPTIONS: Array<{ value: MatchJobSort; label: string }> = [
  { value: "MATCH", label: "匹配度 ↓" },
  { value: "TIME", label: "发布时间 ↓" },
  { value: "SALARY", label: "薪资 ↓" },
];

/** 排序选项（企业端推荐学生） */
export const MATCH_STUDENT_SORT_OPTIONS: Array<{ value: MatchStudentSort; label: string }> = [
  { value: "MATCH", label: "匹配度 ↓" },
  { value: "TIME", label: "最近更新 ↓" },
];

/** 匹配度档位文案（P14：高度匹配 / 较为匹配 / 匹配度一般 / 匹配度偏低） */
export function matchLevelLabel(score: number): string {
  if (score >= 80) return "高度匹配";
  if (score >= 60) return "较为匹配";
  if (score >= 40) return "匹配度一般";
  return "匹配度偏低";
}
