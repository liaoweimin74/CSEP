/**
 * T11 匹配规则引擎 · 类型定义（纯数据形状，无 Nest 依赖，便于单测与复用）
 *
 * 维度与权重口径（需求规格说明书 F6-1，与 prisma/seed.ts、backend/docs/数据模型说明.md 一致）：
 * - 规则维度 4 个：技能 30% / 学历专业 20% / 地点 15% / 薪资 15%（系统预设，就业办可在 P44 调整）；
 * - AI 语义维度 2 个：岗位方向语义 12% / 经历相关度语义 8%（T12 实现，T11 阶段按 0 分占位参与加权）；
 * - 各维度得分 0-100，按权重加权求和得最终匹配度 0-100；
 * - 权重以小数（0-1）存储并参与计算，总和恒等于 1（即 100%，校验见 weights.ts）。
 */

/** 6 个匹配维度标识（与 match_results 列、system_configs 'match.weights'、seed.ts 口径一致） */
export const MATCH_DIMENSIONS = [
  'skill',
  'educationMajor',
  'location',
  'salary',
  'directionSemantic',
  'experienceSemantic',
] as const;

export type MatchDimension = (typeof MATCH_DIMENSIONS)[number];

/** 规则维度（T11 纯函数打分实现） */
export const RULE_DIMENSIONS = ['skill', 'educationMajor', 'location', 'salary'] as const;
export type RuleDimension = (typeof RULE_DIMENSIONS)[number];

/** AI 语义维度（T12 embedding 实现：余弦相似度 0-100 映射 + 规则分兜底） */
export const SEMANTIC_DIMENSIONS = ['directionSemantic', 'experienceSemantic'] as const;
export type SemanticDimension = (typeof SEMANTIC_DIMENSIONS)[number];

/** 学历层次（学生学历不含 ANY；ANY 仅用于岗位学历要求「不限」） */
export type MatchEducationLevel = 'ASSOCIATE' | 'BACHELOR' | 'MASTER' | 'DOCTORATE' | 'ANY';

/** 学生学历（不含 ANY） */
export type StudentEducationLevel = Exclude<MatchEducationLevel, 'ANY'>;

/**
 * 权重表：6 维小数权重（0-1），总和=1。
 * 就业办后台 P44 以百分比（0-100，总和=100）交互，接口层换算为小数落库。
 */
export type MatchWeights = Record<MatchDimension, number>;

/** 学生匹配输入（来自 students 表字段，与 Prisma 行解耦的纯数据形状） */
export interface StudentMatchInput {
  /** 技能名称列表（students.skills[].name，匹配时仅取 name） */
  skills: string[];
  /** 专业（students.major） */
  major: string;
  /** 学历（students.degree） */
  degree: StudentEducationLevel;
  /** 期望城市（students.expected_cities） */
  expectedCities: string[];
  /** 期望薪资下限（元/月，未填为 null） */
  expectedSalaryMin: number | null;
  /** 期望薪资上限（元/月，未填为 null） */
  expectedSalaryMax: number | null;
}

/** 岗位匹配输入（来自 jobs 表字段） */
export interface JobMatchInput {
  /** 技能标签（jobs.skill_tags） */
  skillTags: string[];
  /** 学历要求（ANY=不限） */
  educationRequirement: MatchEducationLevel;
  /** 专业要求（空=不限） */
  majorRequirement: string | null;
  /** 所在城市（空=未填写，用于地点匹配） */
  city: string | null;
  /** 薪资下限（元/月，未填为 null） */
  salaryMin: number | null;
  /** 薪资上限（元/月，未填为 null） */
  salaryMax: number | null;
}

/** AI 语义维度得分输入（T12 embedding 引擎产出；调用方可不传，按 0 分计入） */
export interface SemanticScoresInput {
  /** 岗位方向语义得分 0-100（求职方向 vs 岗位职责语义相似度，余弦相似度映射） */
  directionSemantic?: number | null;
  /** 经历相关度语义得分 0-100（项目/实习 vs 岗位职责语义相关度，余弦相似度映射） */
  experienceSemantic?: number | null;
}

/** 逐维度可解释明细（match_results.dimension_reasons，见 backend/docs/数据模型说明.md §3.3） */
export interface DimensionReason {
  /** 维度得分 0-100（两位小数） */
  score: number;
  /** 可解释摘要（学生端/企业端明细展示） */
  summary: string;
  /** 技能维度：命中的岗位技能标签（原文） */
  matched?: string[];
  /** 技能维度：未命中的岗位技能标签（原文） */
  missing?: string[];
}

/** 逐维度明细表（6 维齐全） */
export type DimensionReasons = Record<MatchDimension, DimensionReason>;

/** 算法版本标识（写入 match_results.algorithm_version） */
export const ALGORITHM_VERSION = 'v1';

/** 规则引擎打分结果（字段与 match_results 列一一对应，供 T13 异步任务落库） */
export interface MatchScoreResult {
  /** 最终匹配度 0-100（6 维加权总和，两位小数） */
  matchScore: number;
  skillScore: number;
  educationMajorScore: number;
  locationScore: number;
  salaryScore: number;
  /** T12 语义维度；未提供时为 0 */
  directionSemanticScore: number;
  experienceSemanticScore: number;
  /** 匹配理由摘要（卡片展示） */
  reason: string;
  /** 逐维度可解释明细 */
  dimensionReasons: DimensionReasons;
  /** 计算时使用的权重快照（审计可复算） */
  weightsSnapshot: MatchWeights;
  algorithmVersion: string;
}
