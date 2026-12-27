/**
 * T11 匹配规则引擎（纯函数集合）统一出口：
 * - computeMatchScore：规则打分入口（4 规则维度 + 2 语义维度占位，加权总分）；
 * - scoreSkill / scoreEducationMajor / scoreLocation / scoreSalary：单维度打分；
 * - validateWeights / validatePercentWeights / DEFAULT_WEIGHTS / WEIGHT_PRESETS：权重模型；
 * - 类型见 ./types。
 */
export * from './types';
export * from './weights';
export * from './scorers';
export * from './engine';
