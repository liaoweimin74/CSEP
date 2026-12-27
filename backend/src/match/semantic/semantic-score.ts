/**
 * T12 匹配 AI 语义 · 打分模块（纯函数，无 Nest / Prisma / 网络依赖）
 *
 * 两个语义维度（需求规格说明书 F6-1，T11 types.ts 口径一致）：
 * - 岗位方向语义（12%）：求职方向/岗位名称 vs 岗位职责，语义相似度；
 * - 经历相关度语义（8%）：项目/实习经历 vs 岗位职责，语义相关度。
 *
 * 得分口径：
 * - 余弦相似度 ∈ [-1, 1]（embedding 模型通常输出非负相似度 [0,1]，归一化前做 [-1,1] 截断）；
 * - 线性映射到 0-100：score = clamp((cos + 1) / 2) * 100，保证 [-1,1] 全程单调可解释；
 * - 收敛两位小数（与 match-engine roundScore 一致，明细 × 权重 = 总分可复算）。
 */

/** 余弦相似度映射下界（低于该值视为完全不相关） */
const COSINE_MIN = -1;

/** 单个语义维度得分明细 */
export interface SemanticDimensionScore {
  /** 维度得分 0-100（两位小数） */
  score: number;
  /** 原始余弦相似度（[-1,1]，两位小数；兜底路径为 null） */
  cosine: number | null;
  /** 得分来源：embedding=向量检索 / fallback=规则分兜底 */
  source: 'embedding' | 'fallback';
}

/** 打分入口入参（向量由 embedding 服务产出，缺失/长度不一致走兜底） */
export interface SemanticScoreInput {
  /** 岗位方向向量（求职意向文本） */
  directionVector: number[] | null;
  /** 经历相关度向量（项目/实习文本） */
  experienceVector: number[] | null;
  /** 岗位文本向量 */
  jobVector: number[] | null;
}

/** 两个语义维度打分结果（computeMatchScore options.semantic 口径） */
export interface SemanticScores {
  directionSemantic: SemanticDimensionScore;
  experienceSemantic: SemanticDimensionScore;
}

/** 得分收敛：clamp 到 [0,100] 并保留两位小数（与 match-engine/scorers 一致） */
export function roundSemanticScore(n: number): number {
  return Math.round(Math.min(100, Math.max(0, n)) * 100) / 100;
}

/** 相似度收敛：clamp 到 [-1,1] 并保留两位小数 */
function roundCosine(n: number): number {
  return Math.round(Math.min(1, Math.max(-1, n)) * 100) / 100;
}

/**
 * 向量点积（等长假设由调用方校验；非法输入返回 null）
 */
export function dotProduct(a: number[], b: number[]): number | null {
  if (a.length !== b.length || a.length === 0) return null;
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    sum += x * y;
  }
  return sum;
}

/**
 * 余弦相似度（纯函数）：
 * - 任意向量为零向量（模长 0）或长度不一致 → null（无有效方向，走兜底）；
 * - 其余返回 clamp [-1,1] 的相似度。
 */
export function cosineSimilarity(a: number[], b: number[]): number | null {
  const dot = dotProduct(a, b);
  if (dot === null) return null;
  const normA = Math.sqrt(dotProduct(a, a) ?? 0);
  const normB = Math.sqrt(dotProduct(b, b) ?? 0);
  if (normA === 0 || normB === 0) return null;
  return roundCosine(dot / (normA * normB));
}

/** 余弦相似度 → 0-100 得分（线性映射，[-1,1] → [0,100]） */
export function cosineToScore(cosine: number): number {
  return roundSemanticScore(((Math.min(1, Math.max(COSINE_MIN, cosine)) - COSINE_MIN) / 2) * 100);
}

/**
 * 规则分兜底（API 失败/向量缺失时保持匹配链路可用，语义维度按保守中性分计）：
 * - 岗位方向：求职意向文本与岗位标题有字符级交集 → 60，否则 40（弱命中中性偏上/偏下）；
 * - 经历相关度：项目经历非空 → 50（中性），空 → 40。
 * 兜底分不假装是语义分：dimension_reasons 摘要由 service 层标注 fallback 来源。
 */
export function fallbackDirectionScore(intentionText: string, jobText: string): number {
  const a = intentionText.replace(/\s+/g, '').toLowerCase();
  const b = jobText.replace(/\s+/g, '').toLowerCase();
  if (!a || !b) return 40;
  const overlap = [...new Set([...a])].filter((ch) => b.includes(ch));
  return overlap.length >= Math.min(4, [...new Set([...a])].length) ? 60 : 40;
}

export function fallbackExperienceScore(hasExperience: boolean): number {
  return hasExperience ? 50 : 40;
}

/**
 * 语义维度打分入口（纯函数）：
 * - 双方向量与岗位向量齐备 → embedding 余弦得分；
 * - 任一向量缺失/非法 → 该维度走规则兜底（source: fallback，cosine: null）。
 */
export function computeSemanticScores(input: SemanticScoreInput): SemanticScores {
  const dirCosine =
    input.directionVector && input.jobVector
      ? cosineSimilarity(input.directionVector, input.jobVector)
      : null;
  const expCosine =
    input.experienceVector && input.jobVector
      ? cosineSimilarity(input.experienceVector, input.jobVector)
      : null;

  return {
    directionSemantic: {
      score: dirCosine != null ? cosineToScore(dirCosine) : fallbackDirectionScore('', ''),
      cosine: dirCosine,
      source: dirCosine != null ? 'embedding' : 'fallback',
    },
    experienceSemantic: {
      score: expCosine != null ? cosineToScore(expCosine) : fallbackExperienceScore(false),
      cosine: expCosine,
      source: expCosine != null ? 'embedding' : 'fallback',
    },
  };
}
