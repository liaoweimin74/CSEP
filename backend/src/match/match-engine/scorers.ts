/**
 * T11 匹配规则引擎 · 4 个规则维度打分（纯函数，无 Nest / Prisma 依赖）
 *
 * 打分口径（与 prisma/seed.ts computeMatch 保持一致，保证种子演示数据可被引擎复算）：
 * - 技能：岗位技能标签被学生命中的比例；岗位未填技能标签 → 中性分 60；
 * - 学历/专业：学历达标 60 分 + 专业对口 40 分（岗位不限 → 视为达标）；
 * - 地点：期望城市命中 100 / 未命中 0；未填期望城市 → 中性分 50；
 * - 薪资：岗位薪资覆盖期望 100 / 未覆盖 40；缺少可比较数据 → 中性分 60。
 * 所有得分收敛到 [0,100]、保留两位小数。
 */
import type { JobMatchInput, StudentMatchInput } from './types';

/** 学历层次从低到高（ANY 不参与比较，仅岗位要求可取） */
export const EDUCATION_RANK: Record<string, number> = {
  ASSOCIATE: 1,
  BACHELOR: 2,
  MASTER: 3,
  DOCTORATE: 4,
};

/** 技能维度打分结果 */
export interface SkillScoreDetail {
  score: number;
  /** 命中的岗位技能标签（原文，展示用） */
  matched: string[];
  /** 未命中的岗位技能标签（原文，展示用） */
  missing: string[];
}

/** 学历/专业维度打分结果 */
export interface EducationMajorScoreDetail {
  score: number;
  /** 学历是否达标 */
  degreeOk: boolean;
  /** 专业是否对口 */
  majorOk: boolean;
}

/** 地点维度打分结果 */
export interface LocationScoreDetail {
  score: number;
  /** 命中的城市（未命中/中性分为 null） */
  matchedCity: string | null;
}

/** 薪资维度打分结果 */
export interface SalaryScoreDetail {
  score: number;
  /** covered=覆盖期望 / below=未达期望 / unknown=缺少可比较数据 */
  basis: 'covered' | 'below' | 'unknown';
}

/** 得分收敛：clamp 到 [0,100] 并保留两位小数 */
export function roundScore(n: number): number {
  return Math.round(Math.min(100, Math.max(0, n)) * 100) / 100;
}

/** 技能名归一化：去首尾空白 + 小写（大小写/空格差异不扣分） */
export function normalizeSkill(s: string): string {
  return s.trim().toLowerCase();
}

/** 城市归一化：去首尾空白 */
export function normalizeCity(s: string): string {
  return s.trim();
}

/** 文本包含比较（去空白 + 忽略大小写），用于专业对口判断 */
function containsText(a: string, b: string): boolean {
  const na = a.trim().toLowerCase();
  const nb = b.trim().toLowerCase();
  return na.length > 0 && nb.length > 0 && (na.includes(nb) || nb.includes(na));
}

/**
 * 维度一 · 技能匹配（F6-1：学生技能 vs 岗位技能标签）：
 * 得分 = 命中的岗位标签数 / 岗位标签总数 × 100（标签去空白 + 忽略大小写后精确匹配；
 * 岗位标签去重后计数）。岗位未填技能标签 → 中性分 60。
 */
export function scoreSkill(studentSkills: string[], jobSkillTags: string[]): SkillScoreDetail {
  // 岗位标签按归一化结果去重（重复标签不重复计分），展示保留原文
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const tag of jobSkillTags) {
    if (!tag || !tag.trim()) continue;
    const key = normalizeSkill(tag);
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(tag.trim());
  }

  if (tags.length === 0) {
    return { score: roundScore(60), matched: [], missing: [] };
  }

  const studentSet = new Set(
    studentSkills
      .map((s) => s.trim())
      .filter((s) => s.length > 0)
      .map(normalizeSkill),
  );
  const matched: string[] = [];
  const missing: string[] = [];
  for (const tag of tags) {
    if (studentSet.has(normalizeSkill(tag))) {
      matched.push(tag);
    } else {
      missing.push(tag);
    }
  }

  return { score: roundScore((matched.length / tags.length) * 100), matched, missing };
}

/**
 * 维度二 · 学历/专业匹配（F6-1：学生教育经历 vs 岗位学历/专业要求）：
 * - 学历（60 分）：岗位要求 ANY（不限）或学生学历 ≥ 岗位要求 → 达标；
 * - 专业（40 分）：岗位未填专业要求 → 视为对口；否则双向包含（去空白忽略大小写）→ 对口。
 */
export function scoreEducationMajor(
  studentDegree: StudentMatchInput['degree'],
  studentMajor: string,
  jobEducationRequirement: JobMatchInput['educationRequirement'],
  jobMajorRequirement: string | null,
): EducationMajorScoreDetail {
  const requiredRank =
    jobEducationRequirement && jobEducationRequirement !== 'ANY'
      ? (EDUCATION_RANK[jobEducationRequirement] ?? null)
      : null;
  const studentRank = EDUCATION_RANK[studentDegree] ?? null;
  const degreeOk = requiredRank === null || (studentRank !== null && studentRank >= requiredRank);

  const requirement = jobMajorRequirement?.trim() ?? '';
  const majorOk = requirement.length === 0 || containsText(requirement, studentMajor ?? '');

  return { score: roundScore((degreeOk ? 60 : 0) + (majorOk ? 40 : 0)), degreeOk, majorOk };
}

/**
 * 维度三 · 求职地点匹配（F6-1：期望城市 vs 岗位地点）：
 * - 命中（城市相等，或互为包含以兼容「北京 / 北京市」写法）→ 100；
 * - 未填期望城市 → 中性分 50；学生填了期望但岗位未填城市 → 0；未命中 → 0。
 */
export function scoreLocation(
  expectedCities: string[],
  jobCity: string | null,
): LocationScoreDetail {
  const expected = expectedCities.map(normalizeCity).filter((c) => c.length > 0);

  if (expected.length === 0) {
    return { score: roundScore(50), matchedCity: null };
  }

  const city = jobCity ? normalizeCity(jobCity) : '';
  if (!city) {
    return { score: roundScore(0), matchedCity: null };
  }

  const hit = expected.some((c) => c === city || c.includes(city) || city.includes(c));
  return { score: roundScore(hit ? 100 : 0), matchedCity: hit ? jobCity : null };
}

/**
 * 维度四 · 薪资匹配（F6-1：期望薪资 vs 岗位薪资范围，元/月）：
 * - 期望下限 + 岗位上限可比：岗位上限 ≥ 期望下限 → 100（覆盖期望），否则 40（未达期望）；
 * - 否则期望上限 + 岗位下限可比：岗位下限 ≤ 期望上限 → 100，否则 40；
 * - 缺少可比较数据（期望未填或岗位薪资边界缺失）→ 中性分 60。
 */
export function scoreSalary(
  expectedMin: number | null,
  expectedMax: number | null,
  jobMin: number | null,
  jobMax: number | null,
): SalaryScoreDetail {
  if (expectedMin != null && jobMax != null) {
    return jobMax >= expectedMin
      ? { score: roundScore(100), basis: 'covered' }
      : { score: roundScore(40), basis: 'below' };
  }
  if (expectedMax != null && jobMin != null) {
    return jobMin <= expectedMax
      ? { score: roundScore(100), basis: 'covered' }
      : { score: roundScore(40), basis: 'below' };
  }
  return { score: roundScore(60), basis: 'unknown' };
}
