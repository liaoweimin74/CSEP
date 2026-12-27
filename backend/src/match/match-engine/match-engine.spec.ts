/**
 * T11 匹配规则引擎单元测试（纯函数，无数据库/框架依赖）：
 * - 权重模型：小数/百分比校验、总和=100% 校验、换算与预设；
 * - 4 个规则维度打分口径（技能/学历专业/地点/薪资）；
 * - computeMatchScore 加权总分、语义占位、权重快照与可解释明细。
 */
import {
  computeMatchScore,
  DEFAULT_WEIGHTS,
  EDUCATION_RANK,
  matchPresetKey,
  normalizeCity,
  normalizeSkill,
  roundScore,
  scoreEducationMajor,
  scoreLocation,
  scoreSalary,
  scoreSkill,
  validatePercentWeights,
  validateWeights,
  WeightValidationError,
  WEIGHT_PRESETS,
  weightsToPercent,
} from './index';
import type { JobMatchInput, StudentMatchInput } from './types';

/** 与 prisma/seed.ts 张明 × Java开发工程师 一致的口径校验场景 */
const ZHANG: StudentMatchInput = {
  skills: ['Java', 'Spring Boot', 'MySQL', 'Python'],
  major: '计算机科学与技术',
  degree: 'BACHELOR',
  expectedCities: ['北京'],
  expectedSalaryMin: 15000,
  expectedSalaryMax: 20000,
};

const JAVA_JOB: JobMatchInput = {
  skillTags: ['Java', 'Spring Boot', 'MySQL'],
  majorRequirement: '计算机',
  educationRequirement: 'BACHELOR',
  city: '北京',
  salaryMin: 15000,
  salaryMax: 25000,
};

const ALL_MATCH = (job: Partial<JobMatchInput> = {}): JobMatchInput => ({
  skillTags: ['A'],
  educationRequirement: 'ANY',
  majorRequirement: null,
  city: null,
  salaryMin: null,
  salaryMax: null,
  ...job,
});

const PERFECT_STUDENT = (overrides: Partial<StudentMatchInput> = {}): StudentMatchInput => ({
  skills: ['A'],
  major: 'x',
  degree: 'BACHELOR',
  expectedCities: [],
  expectedSalaryMin: null,
  expectedSalaryMax: null,
  ...overrides,
});

describe('权重模型（weights.ts）', () => {
  it('系统默认权重与 F6-1 口径一致（30/20/15/15/12/8，总和=1）', () => {
    expect(DEFAULT_WEIGHTS).toEqual({
      skill: 0.3,
      educationMajor: 0.2,
      location: 0.15,
      salary: 0.15,
      directionSemantic: 0.12,
      experienceSemantic: 0.08,
    });
    const sum = Object.values(DEFAULT_WEIGHTS).reduce((a, b) => a + b, 0);
    expect(Math.abs(sum - 1)).toBeLessThan(1e-9);
  });

  it('全部系统预设总和均为 100%', () => {
    for (const preset of WEIGHT_PRESETS) {
      const sum = Object.values(preset.weights).reduce((a, b) => a + b, 0);
      expect(Math.abs(sum - 1)).toBeLessThan(1e-9);
      expect(matchPresetKey(preset.weights)).toBe(preset.key);
    }
  });

  it('validateWeights：合法权重通过并原样返回', () => {
    const result = validateWeights(DEFAULT_WEIGHTS);
    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.weights).toEqual(DEFAULT_WEIGHTS);
  });

  it('validateWeights：缺失维度/越界/总和≠100% 均被拒绝', () => {
    const missing = validateWeights({ ...DEFAULT_WEIGHTS, salary: undefined });
    expect(missing.ok).toBe(false);
    expect(missing.errors.join('；')).toContain('薪资匹配');

    const outOfRange = validateWeights({ ...DEFAULT_WEIGHTS, skill: 1.5 });
    expect(outOfRange.ok).toBe(false);
    expect(outOfRange.errors.join('；')).toContain('技能匹配');

    const badSum = validateWeights({ ...DEFAULT_WEIGHTS, location: 0.1 });
    expect(badSum.ok).toBe(false);
    expect(badSum.errors.join('；')).toContain('100%');

    expect(validateWeights(null).ok).toBe(false);
    expect(validateWeights('x').ok).toBe(false);
    expect(validateWeights([DEFAULT_WEIGHTS]).ok).toBe(false);
  });

  it('validatePercentWeights：百分比输入合法并换算为小数（总和=1）', () => {
    const result = validatePercentWeights({
      skill: 30,
      educationMajor: 20,
      location: 15,
      salary: 15,
      directionSemantic: 12,
      experienceSemantic: 8,
    });
    expect(result.ok).toBe(true);
    expect(result.weights).toEqual(DEFAULT_WEIGHTS);
  });

  it('validatePercentWeights：总和≠100% 被拒绝且错误信息给出当前总和', () => {
    const result = validatePercentWeights({
      skill: 30,
      educationMajor: 20,
      location: 15,
      salary: 15,
      directionSemantic: 12,
      experienceSemantic: 0, // 总和 92
    });
    expect(result.ok).toBe(false);
    expect(result.errors.join('；')).toContain('92%');
  });

  it('validatePercentWeights：每维越界被拒绝', () => {
    const result = validatePercentWeights({
      skill: 130,
      educationMajor: 20,
      location: 15,
      salary: 15,
      directionSemantic: 12,
      experienceSemantic: -92,
    });
    expect(result.ok).toBe(false);
    expect(result.errors.length).toBe(2);
  });

  it('validatePercentWeights：小数百分比换算后总和精确为 1（残余补偿）', () => {
    const result = validatePercentWeights({
      skill: 30.33,
      educationMajor: 20.33,
      location: 15,
      salary: 15,
      directionSemantic: 12,
      experienceSemantic: 7.34,
    });
    expect(result.ok).toBe(true);
    const sum = Object.values(result.weights as Record<string, number>).reduce((a, b) => a + b, 0);
    expect(Math.abs(sum - 1)).toBeLessThan(1e-9);
  });

  it('weightsToPercent：小数 → 百分比展示口径', () => {
    expect(weightsToPercent(DEFAULT_WEIGHTS)).toEqual({
      skill: 30,
      educationMajor: 20,
      location: 15,
      salary: 15,
      directionSemantic: 12,
      experienceSemantic: 8,
    });
  });

  it('matchPresetKey：自定义配置不命中预设', () => {
    const custom = validatePercentWeights({
      skill: 50,
      educationMajor: 10,
      location: 10,
      salary: 10,
      directionSemantic: 15,
      experienceSemantic: 5,
    });
    expect(matchPresetKey(custom.weights!)).toBeNull();
  });
});

describe('维度打分（scorers.ts）', () => {
  it('roundScore：clamp 到 [0,100] 并保留两位小数', () => {
    expect(roundScore(-5)).toBe(0);
    expect(roundScore(120)).toBe(100);
    expect(roundScore(66.6666)).toBe(66.67);
  });

  it('技能：全部命中=100，部分命中按比例，未命中=0', () => {
    expect(scoreSkill(['Java', 'Spring', 'MySQL'], ['Java', 'Spring', 'MySQL']).score).toBe(100);
    const partial = scoreSkill(['Java'], ['Java', 'Spring', 'MySQL']);
    expect(partial.score).toBeCloseTo(33.33);
    expect(partial.matched).toEqual(['Java']);
    expect(partial.missing).toEqual(['Spring', 'MySQL']);
    expect(scoreSkill([], ['Java']).score).toBe(0);
  });

  it('技能：大小写与首尾空格差异不扣分', () => {
    const result = scoreSkill([' java ', 'spring boot '], ['Java', 'SPRING BOOT']);
    expect(result.score).toBe(100);
    expect(normalizeSkill(' Java ')).toBe('java');
  });

  it('技能：重复标签去重后计分', () => {
    const result = scoreSkill(['Java'], ['Java', 'java', 'JAVA']);
    expect(result.score).toBe(100);
    expect(result.missing).toEqual([]);
  });

  it('技能：岗位未填技能标签 → 中性分 60', () => {
    const result = scoreSkill(['Java'], []);
    expect(result.score).toBe(60);
    expect(result.matched).toEqual([]);
    expect(result.missing).toEqual([]);
  });

  it('学历/专业：学历达标 60 + 专业对口 40 = 100', () => {
    const result = scoreEducationMajor('BACHELOR', '计算机科学与技术', 'BACHELOR', '计算机');
    expect(result).toMatchObject({ score: 100, degreeOk: true, majorOk: true });
  });

  it('学历/专业：要求不限（ANY/空专业）视为达标', () => {
    expect(scoreEducationMajor('ASSOCIATE', '市场营销', 'ANY', null).score).toBe(100);
    expect(scoreEducationMajor('MASTER', '计算机科学与技术', 'MASTER', '  ').score).toBe(100);
  });

  it('学历/专业：学历低于要求扣 60 分', () => {
    const result = scoreEducationMajor('ASSOCIATE', '计算机科学与技术', 'MASTER', '计算机');
    expect(result).toMatchObject({ score: 40, degreeOk: false, majorOk: true });
  });

  it('学历/专业：专业不对口扣 40 分，双向包含判定', () => {
    // 岗位要求「计算机科学与技术」包含学生专业「计算机」→ 对口
    expect(scoreEducationMajor('BACHELOR', '计算机', 'BACHELOR', '计算机科学与技术').majorOk).toBe(
      true,
    );
    const mismatch = scoreEducationMajor('BACHELOR', '会计学', 'BACHELOR', '计算机');
    expect(mismatch).toMatchObject({ score: 60, degreeOk: true, majorOk: false });
    expect(scoreEducationMajor('ASSOCIATE', '会计学', 'DOCTORATE', '法律').score).toBe(0);
  });

  it('学历层级顺序：专科 < 本科 < 硕士 < 博士', () => {
    expect(EDUCATION_RANK.ASSOCIATE).toBeLessThan(EDUCATION_RANK.BACHELOR);
    expect(EDUCATION_RANK.BACHELOR).toBeLessThan(EDUCATION_RANK.MASTER);
    expect(EDUCATION_RANK.MASTER).toBeLessThan(EDUCATION_RANK.DOCTORATE);
  });

  it('地点：命中=100（含「北京/北京市」包含兼容）', () => {
    expect(scoreLocation(['北京', '上海'], '北京').score).toBe(100);
    expect(scoreLocation(['北京'], '北京市').score).toBe(100);
    expect(scoreLocation(['南京市'], '南京').matchedCity).toBe('南京');
  });

  it('地点：未填期望城市 → 中性分 50；未命中 → 0；岗位无城市 → 0', () => {
    expect(scoreLocation([], '北京').score).toBe(50);
    expect(scoreLocation(['上海'], '北京').score).toBe(0);
    expect(scoreLocation(['上海'], null).score).toBe(0);
    expect(normalizeCity(' 北京 ')).toBe('北京');
  });

  it('薪资：岗位上限覆盖期望下限 → 100', () => {
    const result = scoreSalary(15000, 20000, 15000, 25000);
    expect(result).toEqual({ score: 100, basis: 'covered' });
  });

  it('薪资：岗位上限低于期望下限 → 40', () => {
    expect(scoreSalary(15000, 20000, 8000, 12000)).toEqual({ score: 40, basis: 'below' });
  });

  it('薪资：仅期望上限 + 岗位下限可比时按第二条口径', () => {
    expect(scoreSalary(null, 20000, 25000, 30000)).toEqual({ score: 40, basis: 'below' });
    expect(scoreSalary(null, 20000, 15000, 25000)).toEqual({ score: 100, basis: 'covered' });
  });

  it('薪资：缺少可比较数据 → 中性分 60', () => {
    expect(scoreSalary(null, null, 15000, 25000)).toEqual({ score: 60, basis: 'unknown' });
    expect(scoreSalary(15000, null, null, null)).toEqual({ score: 60, basis: 'unknown' });
    expect(scoreSalary(null, null, null, null)).toEqual({ score: 60, basis: 'unknown' });
  });
});

describe('computeMatchScore（engine.ts）', () => {
  it('张明 × Java开发工程师（默认权重 + 语义 92/86）= 97.92，与种子口径一致', () => {
    const result = computeMatchScore(ZHANG, JAVA_JOB, DEFAULT_WEIGHTS, {
      semantic: { directionSemantic: 92, experienceSemantic: 86 },
    });
    expect(result.skillScore).toBe(100);
    expect(result.educationMajorScore).toBe(100);
    expect(result.locationScore).toBe(100);
    expect(result.salaryScore).toBe(100);
    // 30 + 20 + 15 + 15 + 11.04 + 6.88 = 97.92（与 test/verify-seed.mjs 断言一致）
    expect(result.matchScore).toBe(97.92);
    expect(result.algorithmVersion).toBe('v1');
  });

  it('规则维度全命中且语义占位 0 分时，总分=规则权重合计（默认 80）', () => {
    const student: StudentMatchInput = {
      skills: ['A'],
      major: 'x',
      degree: 'BACHELOR',
      expectedCities: ['北京'],
      expectedSalaryMin: 1000,
      expectedSalaryMax: null,
    };
    const job: JobMatchInput = {
      skillTags: ['A'],
      educationRequirement: 'ANY',
      majorRequirement: null,
      city: '北京',
      salaryMin: null,
      salaryMax: 20000,
    };
    const result = computeMatchScore(student, job, DEFAULT_WEIGHTS);
    expect(result.skillScore).toBe(100);
    expect(result.educationMajorScore).toBe(100);
    expect(result.locationScore).toBe(100);
    expect(result.salaryScore).toBe(100);
    expect(result.matchScore).toBe(80);
    expect(result.directionSemanticScore).toBe(0);
    expect(result.experienceSemanticScore).toBe(0);
    expect(result.reason).toContain('待语义引擎计算');
  });

  it('明细可加总：各维度得分 × 权重之和 = 总分（F6-4 可解释性）', () => {
    const student: StudentMatchInput = {
      skills: ['Java'],
      major: '会计学',
      degree: 'BACHELOR',
      expectedCities: ['上海'],
      expectedSalaryMin: 20000,
      expectedSalaryMax: 30000,
    };
    const job: JobMatchInput = {
      skillTags: ['Java', 'Go', 'Python'],
      educationRequirement: 'BACHELOR',
      majorRequirement: '计算机相关',
      city: '北京',
      salaryMin: 15000,
      salaryMax: 18000,
    };
    const result = computeMatchScore(student, job, DEFAULT_WEIGHTS);
    const recomputed =
      result.skillScore * DEFAULT_WEIGHTS.skill +
      result.educationMajorScore * DEFAULT_WEIGHTS.educationMajor +
      result.locationScore * DEFAULT_WEIGHTS.location +
      result.salaryScore * DEFAULT_WEIGHTS.salary +
      result.directionSemanticScore * DEFAULT_WEIGHTS.directionSemantic +
      result.experienceSemanticScore * DEFAULT_WEIGHTS.experienceSemantic;
    expect(Math.abs(result.matchScore - recomputed)).toBeLessThan(0.01);
  });

  it('权重快照等于参与计算的权重（审计可复算）', () => {
    const weights = validatePercentWeights({
      skill: 50,
      educationMajor: 10,
      location: 10,
      salary: 10,
      directionSemantic: 15,
      experienceSemantic: 5,
    }).weights!;
    const result = computeMatchScore(PERFECT_STUDENT(), ALL_MATCH(), weights);
    expect(result.weightsSnapshot).toEqual(weights);
  });

  it('逐维度明细齐全且含技能命中/未命中列表（dimension_reasons JSONB 口径）', () => {
    const result = computeMatchScore(ZHANG, JAVA_JOB, DEFAULT_WEIGHTS);
    for (const dim of [
      'skill',
      'educationMajor',
      'location',
      'salary',
      'directionSemantic',
      'experienceSemantic',
    ] as const) {
      expect(result.dimensionReasons[dim]).toHaveProperty('score');
      expect(result.dimensionReasons[dim]).toHaveProperty('summary');
    }
    expect(result.dimensionReasons.skill.matched).toEqual(['Java', 'Spring Boot', 'MySQL']);
    expect(result.dimensionReasons.skill.missing).toEqual([]);
    expect(result.dimensionReasons.educationMajor.summary).toContain('专业对口');
    expect(result.dimensionReasons.location.summary).toContain('北京');
  });

  it('语义得分越界被收敛到 [0,100]', () => {
    const result = computeMatchScore(
      PERFECT_STUDENT({ skills: ['A'] }),
      ALL_MATCH({ skillTags: ['A'] }),
      DEFAULT_WEIGHTS,
      { semantic: { directionSemantic: 150, experienceSemantic: -20 } },
    );
    expect(result.directionSemanticScore).toBe(100);
    expect(result.experienceSemanticScore).toBe(0);
  });

  it('权重非法时抛 WeightValidationError 并携带错误明细', () => {
    const badWeights = { ...DEFAULT_WEIGHTS, skill: 0.9 };
    expect(() => computeMatchScore(ZHANG, JAVA_JOB, badWeights)).toThrow(WeightValidationError);
    try {
      computeMatchScore(ZHANG, JAVA_JOB, badWeights);
    } catch (error) {
      expect((error as WeightValidationError).errors.join('；')).toContain('100%');
    }
  });

  it('极端权重（某维度 0%）时该维度得分不影响总分', () => {
    const weights = validatePercentWeights({
      skill: 0,
      educationMajor: 0,
      location: 0,
      salary: 100,
      directionSemantic: 0,
      experienceSemantic: 0,
    }).weights!;
    const result = computeMatchScore(
      PERFECT_STUDENT({ expectedSalaryMin: 1000 }),
      ALL_MATCH({ salaryMax: 20000 }),
      weights,
    );
    expect(result.matchScore).toBe(100);
  });
});
