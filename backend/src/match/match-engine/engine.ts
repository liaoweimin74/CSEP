/**
 * T11 匹配规则引擎 · 打分入口（纯函数编排，无 Nest / Prisma 依赖）
 *
 * computeMatchScore(student, job, weights, options?)：
 * 1. 校验权重（总和=100%），非法抛 WeightValidationError；
 * 2. 4 个规则维度逐维打分（scorers.ts 纯函数）；
 * 3. AI 语义 2 维取调用方传入得分（T12 语义引擎产出，见 semantic/），未传按 0 分占位参与加权；
 * 4. 各维度得分 × 权重求和 → 最终匹配度 0-100（两位小数）；
 * 5. 输出与 match_results 列一一对应的得分 + 权重快照 + 逐维度可解释明细。
 */
import { scoreEducationMajor, scoreLocation, roundScore, scoreSalary, scoreSkill } from './scorers';
import { ALGORITHM_VERSION } from './types';
import type {
  DimensionReason,
  DimensionReasons,
  JobMatchInput,
  MatchScoreResult,
  MatchWeights,
  SemanticScoresInput,
  StudentMatchInput,
} from './types';
import { validateWeights } from './weights';

/** 权重非法（总和≠100% / 取值越界 / 缺失维度）时抛出，携带逐条中文错误 */
export class WeightValidationError extends Error {
  readonly errors: string[];

  constructor(errors: string[]) {
    super(`匹配权重不合法：${errors.join('；')}`);
    this.name = 'WeightValidationError';
    this.errors = errors;
  }
}

/** 技能维度命中明细（写入 dimensionReasons.skill 的 matched/missing） */
interface SkillReasonExtra {
  matched: string[];
  missing: string[];
}

function buildSkillReason(score: number, extra: SkillReasonExtra): DimensionReason {
  const total = extra.matched.length + extra.missing.length;
  const summary =
    total === 0
      ? '岗位未填写技能标签，按中性分计'
      : `技能命中 ${extra.matched.length}/${total} 项${
          extra.matched.length > 0 ? `（${extra.matched.join('、')}）` : ''
        }`;
  return { score, summary, matched: extra.matched, missing: extra.missing };
}

function buildEducationMajorReason(
  score: number,
  degreeOk: boolean,
  majorOk: boolean,
  job: JobMatchInput,
): DimensionReason {
  const degreeText =
    job.educationRequirement === 'ANY' || !job.educationRequirement
      ? '岗位不限学历'
      : degreeOk
        ? '学历符合岗位要求'
        : '学历低于岗位要求';
  const majorText = !job.majorRequirement?.trim()
    ? '岗位不限专业'
    : majorOk
      ? '专业对口'
      : '专业不对口';
  return { score, summary: `${degreeText}，${majorText}` };
}

function buildLocationReason(
  score: number,
  matchedCity: string | null,
  job: JobMatchInput,
): DimensionReason {
  const summary = matchedCity
    ? `期望城市命中「${job.city ?? ''}」`
    : score === 50
      ? '未填写期望城市，按中性分计'
      : job.city
        ? `期望城市未命中「${job.city}」`
        : '岗位未填写城市，无法匹配期望城市';
  return { score, summary };
}

function buildSalaryReason(score: number, basis: 'covered' | 'below' | 'unknown'): DimensionReason {
  const summary =
    basis === 'covered'
      ? '岗位薪资覆盖期望区间'
      : basis === 'below'
        ? '岗位薪资未达到期望下限'
        : '薪资信息不足，按中性分计';
  return { score, summary };
}

function buildSemanticReason(
  score: number,
  provided: boolean,
  dimension: 'direction' | 'experience',
): DimensionReason {
  const label = dimension === 'direction' ? '岗位方向语义' : '经历相关度语义';
  return {
    score,
    summary: provided
      ? `${label}得分由 T12 embedding 语义引擎提供（余弦相似度）`
      : `${label}维度待语义引擎计算，当前按 0 分计入`,
  };
}

/**
 * 规则匹配打分（T11，F6-1 规则 4 维 + T12 语义 2 维占位）。
 * 纯函数：不读写数据库、不依赖时钟，同一输入恒得同一输出，便于单测与复算。
 */
export function computeMatchScore(
  student: StudentMatchInput,
  job: JobMatchInput,
  weights: MatchWeights,
  options: { semantic?: SemanticScoresInput } = {},
): MatchScoreResult {
  const validation = validateWeights(weights);
  if (!validation.ok || !validation.weights) {
    throw new WeightValidationError(validation.errors);
  }

  // 4 个规则维度逐维打分（0-100）
  const skill = scoreSkill(student.skills, job.skillTags);
  const educationMajor = scoreEducationMajor(
    student.degree,
    student.major,
    job.educationRequirement,
    job.majorRequirement,
  );
  const location = scoreLocation(student.expectedCities, job.city);
  const salary = scoreSalary(
    student.expectedSalaryMin,
    student.expectedSalaryMax,
    job.salaryMin,
    job.salaryMax,
  );

  // AI 语义维度（T12 产出；未提供按 0 分占位，仍占权重）
  const semanticProvided =
    options.semantic?.directionSemantic != null || options.semantic?.experienceSemantic != null;
  const directionSemantic = roundScore(options.semantic?.directionSemantic ?? 0);
  const experienceSemantic = roundScore(options.semantic?.experienceSemantic ?? 0);

  // 加权求和（维度得分先收敛两位小数，保证「明细 × 权重 = 总分」可解释）
  const matchScore = roundScore(
    skill.score * validation.weights.skill +
      educationMajor.score * validation.weights.educationMajor +
      location.score * validation.weights.location +
      salary.score * validation.weights.salary +
      directionSemantic * validation.weights.directionSemantic +
      experienceSemantic * validation.weights.experienceSemantic,
  );

  const dimensionReasons: DimensionReasons = {
    skill: buildSkillReason(skill.score, { matched: skill.matched, missing: skill.missing }),
    educationMajor: buildEducationMajorReason(
      educationMajor.score,
      educationMajor.degreeOk,
      educationMajor.majorOk,
      job,
    ),
    location: buildLocationReason(location.score, location.matchedCity, job),
    salary: buildSalaryReason(salary.score, salary.basis),
    directionSemantic: buildSemanticReason(directionSemantic, semanticProvided, 'direction'),
    experienceSemantic: buildSemanticReason(experienceSemantic, semanticProvided, 'experience'),
  };

  // 匹配理由：规则维度逐维摘要 + 语义维度说明（学生端/企业端卡片展示）
  const ruleSummaries = [
    dimensionReasons.skill.summary,
    dimensionReasons.educationMajor.summary,
    dimensionReasons.location.summary,
    dimensionReasons.salary.summary,
  ].join('；');
  const reason = semanticProvided
    ? `${ruleSummaries}；AI 语义得分由 embedding 引擎提供（方向 ${directionSemantic} / 经历 ${experienceSemantic}）。`
    : `${ruleSummaries}；AI 语义维度待语义引擎计算，当前按 0 分计入。`;

  return {
    matchScore,
    skillScore: skill.score,
    educationMajorScore: educationMajor.score,
    locationScore: location.score,
    salaryScore: salary.score,
    directionSemanticScore: directionSemantic,
    experienceSemanticScore: experienceSemantic,
    reason,
    dimensionReasons,
    weightsSnapshot: { ...validation.weights },
    algorithmVersion: ALGORITHM_VERSION,
  };
}
