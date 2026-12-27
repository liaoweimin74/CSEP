/**
 * T11 匹配规则引擎 · 权重模型与校验（纯函数，无 Nest 依赖）
 *
 * 约定：
 * - 存储/计算口径：6 维小数权重（0-1），总和恒等于 1（=100%）；
 * - 交互口径（P44 滑杆与 API）：百分比（0-100），总和恒等于 100；
 * - `match.weights` 落库结构与 prisma/seed.ts DEFAULT_WEIGHTS 一致（小数），
 *   保证 seed 演示数据与引擎复算口径兼容。
 */
import { MATCH_DIMENSIONS } from './types';
import type { MatchDimension, MatchWeights } from './types';

/** 小数权重求和校验容差（浮点累计误差） */
export const WEIGHT_SUM_TOLERANCE = 1e-6;

/** 百分比权重求和校验容差（P44 滑杆为整数，API 亦接受一位小数） */
export const PERCENT_SUM_TOLERANCE = 1e-6;

/** 小数权重落库精度（4 位小数 = 0.01% 步长） */
const WEIGHT_PRECISION = 4;

/** F6-1 系统预设权重：技能 30 / 学历专业 20 / 地点 15 / 薪资 15 / 方向语义 12 / 经历语义 8 */
export const DEFAULT_WEIGHTS: MatchWeights = {
  skill: 0.3,
  educationMajor: 0.2,
  location: 0.15,
  salary: 0.15,
  directionSemantic: 0.12,
  experienceSemantic: 0.08,
};

/** 系统预设清单（P44「套用预设」；每个预设 6 维总和=1） */
export const WEIGHT_PRESETS: Array<{ key: string; name: string; weights: MatchWeights }> = [
  { key: 'default', name: '均衡（系统默认）', weights: DEFAULT_WEIGHTS },
  {
    key: 'skill_first',
    name: '技能优先',
    weights: {
      skill: 0.4,
      educationMajor: 0.2,
      location: 0.15,
      salary: 0.15,
      directionSemantic: 0.07,
      experienceSemantic: 0.03,
    },
  },
  {
    key: 'education_first',
    name: '学历专业优先',
    weights: {
      skill: 0.2,
      educationMajor: 0.35,
      location: 0.15,
      salary: 0.15,
      directionSemantic: 0.1,
      experienceSemantic: 0.05,
    },
  },
];

/** 权重校验结果：ok=false 时 errors 为中文错误明细；ok=true 时 weights 为规范化后的权重 */
export interface WeightValidation {
  ok: boolean;
  errors: string[];
  weights: MatchWeights | null;
}

const DIMENSION_LABELS: Record<MatchDimension, string> = {
  skill: '技能匹配',
  educationMajor: '学历/专业',
  location: '求职地点',
  salary: '薪资匹配',
  directionSemantic: '岗位方向语义',
  experienceSemantic: '经历相关度语义',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 按落库精度（4 位小数）取整 */
function roundWeight(n: number): number {
  return Math.round(n * 10 ** WEIGHT_PRECISION) / 10 ** WEIGHT_PRECISION;
}

/** 按 4 位小数取整后逐维装配权重表（非数值维度回退 0） */
function buildWeights(values: Record<string, number>): MatchWeights {
  const weights = {} as MatchWeights;
  for (const dim of MATCH_DIMENSIONS) {
    const v = values[dim];
    weights[dim] = typeof v === 'number' && Number.isFinite(v) ? roundWeight(v) : 0;
  }
  return weights;
}

/**
 * 校验 6 维小数权重（存储/计算口径）：每维 0-1、总和=1（容差内）。
 * 纯函数，不抛异常；errors 为空即合法。
 */
export function validateWeights(raw: unknown): WeightValidation {
  if (!isRecord(raw)) {
    return { ok: false, errors: ['权重配置须为对象'], weights: null };
  }

  const errors: string[] = [];
  const values: Record<string, number> = {};

  for (const dim of MATCH_DIMENSIONS) {
    const value = raw[dim];
    const label = DIMENSION_LABELS[dim];
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      errors.push(`${label}权重缺失或不是数字`);
      continue;
    }
    if (value < 0 || value > 1) {
      errors.push(`${label}权重须在 0-100% 之间`);
      continue;
    }
    values[dim] = value;
  }

  if (errors.length > 0) {
    return { ok: false, errors, weights: null };
  }

  const weights = buildWeights(values);
  const sum = MATCH_DIMENSIONS.reduce((acc, dim) => acc + weights[dim], 0);
  if (Math.abs(sum - 1) > WEIGHT_SUM_TOLERANCE) {
    return {
      ok: false,
      errors: [`权重总和必须等于 100%（当前 ${(sum * 100).toFixed(2)}%）`],
      weights: null,
    };
  }

  return { ok: true, errors: [], weights };
}

/**
 * 校验并换算百分比权重（P44 交互/API 口径）：每维 0-100、总和=100；
 * 合法时返回换算后的小数权重（4 位小数精度，残余误差补到最大维度，保证总和=1）。
 */
export function validatePercentWeights(raw: unknown): WeightValidation {
  if (!isRecord(raw)) {
    return { ok: false, errors: ['权重配置须为对象'], weights: null };
  }

  const errors: string[] = [];
  const values: Record<string, number> = {};

  for (const dim of MATCH_DIMENSIONS) {
    const value = raw[dim];
    const label = DIMENSION_LABELS[dim];
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      errors.push(`${label}权重缺失或不是数字`);
      continue;
    }
    if (value < 0 || value > 100) {
      errors.push(`${label}权重须在 0-100% 之间`);
      continue;
    }
    values[dim] = value;
  }

  if (errors.length > 0) {
    return { ok: false, errors, weights: null };
  }

  const total = MATCH_DIMENSIONS.reduce((acc, dim) => acc + (values[dim] ?? 0), 0);
  if (Math.abs(total - 100) > PERCENT_SUM_TOLERANCE) {
    return {
      ok: false,
      errors: [`权重总和必须等于 100%（当前 ${round2(total)}%）`],
      weights: null,
    };
  }

  // 百分比 → 小数（4 位小数），残余误差补偿到最大维度，使总和精确为 1
  const weights = buildWeights(values);
  for (const dim of MATCH_DIMENSIONS) {
    weights[dim] = roundWeight((values[dim] ?? 0) / 100);
  }
  const sum = MATCH_DIMENSIONS.reduce((acc, dim) => acc + weights[dim], 0);
  const residual = roundWeight(1 - sum);
  if (residual !== 0) {
    let maxDim: MatchDimension = 'skill';
    for (const dim of MATCH_DIMENSIONS) {
      if (weights[dim] > weights[maxDim]) maxDim = dim;
    }
    weights[maxDim] = roundWeight(weights[maxDim] + residual);
  }

  return { ok: true, errors: [], weights };
}

/** 小数权重 → 百分比（两位小数；供 P44 滑杆展示） */
export function weightsToPercent(weights: MatchWeights): MatchWeights {
  const percent = {} as MatchWeights;
  for (const dim of MATCH_DIMENSIONS) {
    percent[dim] = round2(weights[dim] * 100);
  }
  return percent;
}

/** 规则维度权重合计（小数 0-1） */
export function sumRuleWeights(weights: MatchWeights): number {
  return weights.skill + weights.educationMajor + weights.location + weights.salary;
}

/** AI 语义维度权重合计（小数 0-1） */
export function sumSemanticWeights(weights: MatchWeights): number {
  return weights.directionSemantic + weights.experienceSemantic;
}

/** 当前权重命中的预设 key（未命中任何预设时为 null） */
export function matchPresetKey(weights: MatchWeights): string | null {
  const found = WEIGHT_PRESETS.find((preset) =>
    MATCH_DIMENSIONS.every((dim) => Math.abs(preset.weights[dim] - weights[dim]) <= 1e-9),
  );
  return found ? found.key : null;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
