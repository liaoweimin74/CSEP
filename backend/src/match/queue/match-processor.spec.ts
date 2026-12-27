/**
 * T13 MatchProcessorService 单元测试（Prisma/权重/语义全打桩，无真实 DB/Redis）：
 * - match.calculate(STUDENT/JOB)：可参与范围逐对计算 → upsert 幂等落库（分数/权重快照/
 *   语义明细可复算）；不可参与 → 清理失配结果（F2-2/F3-4）；
 * - match.recalculateAll：分页扫描全量重算（F6-08）+ 扫描中途退出匹配的兜底清理；
 * - match.cleanup：岗位侧/学生侧失配结果批量清理；
 * - 纯映射与分块工具函数。
 *
 * 期望总分用真实 computeMatchScore（T11 纯函数，已由 T11/T12 规格覆盖）在测试内复算，
 * 断言处理器接线（语义入参、权重快照、明细增强、computedAt）而非重复引擎逻辑。
 */
import { computeMatchScore, DEFAULT_WEIGHTS } from '../match-engine';
import type { MatchWeights } from '../match-engine';
import type { SemanticScoreResult } from '../semantic/semantic-match.service';
import {
  MatchProcessorService,
  chunk,
  enrichDimensionReasons,
  extractProjects,
  extractSkillNames,
  isJobEligible,
  isStudentEligible,
  toJobMatchInput,
  toJobSemanticInput,
  toStudentMatchInput,
  toStudentSemanticInput,
  type MatchJobRow,
  type MatchStudentRow,
} from './match-processor';
import {
  MATCH_JOB_CALCULATE,
  MATCH_JOB_CLEANUP,
  MATCH_JOB_RECALCULATE_ALL,
} from './match-queue.constants';
import type { MatchQueueJobData } from './match-queue.constants';

/** 可参与匹配的学生行（VISIBLE_TO_ENTERPRISE + ACTIVE + matchEnabled=true，T17 三条件） */
function makeStudent(overrides: Partial<MatchStudentRow> = {}): MatchStudentRow {
  return {
    id: 'st-1',
    major: '计算机科学与技术',
    degree: 'BACHELOR',
    skills: [{ name: 'Java' }, { name: 'Spring Boot' }],
    projects: [{ name: '电商系统', role: '后端开发', description: 'Java 微服务实践' }],
    summary: '热爱编程，求职 Java 后端',
    expectedJobDirection: 'Java 后端开发',
    expectedCities: ['北京'],
    expectedSalaryMin: 12000,
    expectedSalaryMax: 20000,
    privacyLevel: 'VISIBLE_TO_ENTERPRISE',
    matchEnabled: true,
    user: { status: 'ACTIVE' },
    ...overrides,
  };
}

/** 在招岗位行（已发布、未过截止时间） */
function makeJob(overrides: Partial<MatchJobRow> = {}): MatchJobRow {
  return {
    id: 'job-1',
    title: 'Java 开发工程师',
    description: '负责服务端开发与维护',
    skillTags: ['Java', 'Spring Boot', 'MySQL'],
    educationRequirement: 'BACHELOR',
    majorRequirement: '计算机',
    city: '北京',
    salaryMin: 15000,
    salaryMax: 25000,
    status: 'PUBLISHED',
    deadline: new Date(Date.now() + 30 * 24 * 3600 * 1000),
    ...overrides,
  };
}

/** 语义打分结果（成功路径：embedding 来源） */
function makeSemantic(overrides: Partial<SemanticScoreResult> = {}): SemanticScoreResult {
  return {
    directionSemantic: 80,
    experienceSemantic: 60,
    details: {
      direction: { score: 80, cosine: 0.6, source: 'embedding' },
      experience: { score: 60, cosine: 0.2, source: 'embedding' },
      degraded: false,
      degradeReason: null,
      model: 'text-embedding-v3',
    },
    ...overrides,
  };
}

/** 取第 index 次调用的首个入参（打桩 mock 的 calls 为宽松类型，统一在此收窄） */
function nthArg(fn: jest.Mock, index: number): Record<string, unknown> {
  const calls = (fn.mock.calls ?? []) as unknown as Array<Array<Record<string, unknown>>>;
  const call = calls[index];
  if (!call) throw new Error(`mock 未被调用 ${index + 1} 次`);
  return call[0] ?? {};
}

function makeDeps() {
  const prisma = {
    student: {
      findUnique: jest.fn(),
      findMany: jest.fn(async () => [] as unknown[]),
    },
    job: {
      findUnique: jest.fn(),
      findMany: jest.fn(async () => [] as unknown[]),
    },
    matchResult: {
      upsert: jest.fn(async () => ({})),
      deleteMany: jest.fn(async () => ({ count: 0 })),
    },
  };
  const matchService = {
    getActiveWeights: jest.fn(async (): Promise<MatchWeights> => ({ ...DEFAULT_WEIGHTS })),
  };
  const semantic = { scoreStudentJob: jest.fn(async () => makeSemantic()) };
  const metrics = {
    recordResultsRemoved: jest.fn(),
    recordRecalcAll: jest.fn(),
    recordEnqueued: jest.fn(),
  };
  let recalcPageSize: number | undefined = undefined;
  const config = {
    get: jest.fn((key: string) => (key === 'matchRecalcPageSize' ? recalcPageSize : undefined)),
  };
  const processor = new MatchProcessorService(
    prisma as never,
    matchService as never,
    semantic as never,
    metrics as never,
    config as never,
  );
  return {
    processor,
    prisma,
    matchService,
    semantic,
    metrics,
    config,
    setRecalcPageSize: (size: number | undefined) => {
      recalcPageSize = size;
    },
  };
}

/** 以真实引擎复算期望结果（与处理器同入参） */
function expectScoreFor(
  student: MatchStudentRow,
  job: MatchJobRow,
  semantic: SemanticScoreResult,
  weights: MatchWeights,
) {
  return computeMatchScore(toStudentMatchInput(student), toJobMatchInput(job), weights, {
    semantic: {
      directionSemantic: semantic.directionSemantic,
      experienceSemantic: semantic.experienceSemantic,
    },
  });
}

describe('MatchProcessorService · match.calculate(STUDENT)', () => {
  it('可参与学生 × 在招岗位逐对计算并幂等落库（语义得分传入加权）', async () => {
    const deps = makeDeps();
    const student = makeStudent();
    const job = makeJob();
    const semantic = makeSemantic();
    deps.prisma.student.findUnique.mockResolvedValue(student);
    deps.prisma.job.findMany.mockResolvedValue([job]);
    deps.semantic.scoreStudentJob.mockResolvedValue(semantic);

    const summary = await deps.processor.processData({
      kind: MATCH_JOB_CALCULATE,
      scope: 'STUDENT',
      studentId: 'st-1',
      source: 'resume.skills.replace',
    } as MatchQueueJobData);

    // 语义打分入参：学生文本 + 岗位文本
    expect(deps.semantic.scoreStudentJob).toHaveBeenCalledWith(
      toStudentSemanticInput(student),
      toJobSemanticInput(job),
    );

    // 落库：唯一键 upsert + 分数/快照/明细/computedAt
    const expected = expectScoreFor(student, job, semantic, DEFAULT_WEIGHTS);
    expect(deps.prisma.matchResult.upsert).toHaveBeenCalledTimes(1);
    const args = nthArg(deps.prisma.matchResult.upsert, 0) as {
      where: { studentId_jobId: { studentId: string; jobId: string } };
      update: Record<string, unknown>;
      create: Record<string, unknown>;
    };
    expect(args.where).toEqual({ studentId_jobId: { studentId: 'st-1', jobId: 'job-1' } });
    expect(args.update.matchScore).toBe(expected.matchScore);
    expect(args.update.skillScore).toBe(expected.skillScore);
    expect(args.update.directionSemanticScore).toBe(80);
    expect(args.update.experienceSemanticScore).toBe(60);
    expect(args.update.weightsSnapshot).toEqual(DEFAULT_WEIGHTS);
    expect(args.update.algorithmVersion).toBe(expected.algorithmVersion);
    expect(args.update.computedAt).toBeInstanceOf(Date);
    expect(args.create).toMatchObject({
      studentId: 'st-1',
      jobId: 'job-1',
      matchScore: expected.matchScore,
    });
    const reasons = args.update.dimensionReasons as Record<string, Record<string, unknown>>;
    expect(reasons.directionSemantic.source).toBe('embedding');
    expect(reasons.directionSemantic.cosine).toBe(0.6);
    expect(reasons.experienceSemantic.source).toBe('embedding');
    expect(reasons.semantic).toEqual({
      degraded: false,
      degradeReason: null,
      model: 'text-embedding-v3',
    });

    expect(summary).toMatchObject({
      kind: MATCH_JOB_CALCULATE,
      scope: 'STUDENT',
      studentsScanned: 1,
      jobsScanned: 1,
      pairsComputed: 1,
      resultsUpserted: 1,
      resultsRemoved: 0,
      semanticDegraded: 0,
    });
  });

  it('语义降级（规则分兜底）→ 明细标注来源与降级原因并计入指标', async () => {
    const deps = makeDeps();
    const student = makeStudent();
    const job = makeJob();
    deps.prisma.student.findUnique.mockResolvedValue(student);
    deps.prisma.job.findMany.mockResolvedValue([job]);
    deps.semantic.scoreStudentJob.mockResolvedValue(
      makeSemantic({
        directionSemantic: 40,
        experienceSemantic: 50,
        details: {
          direction: { score: 40, cosine: null, source: 'fallback' },
          experience: { score: 50, cosine: null, source: 'fallback' },
          degraded: true,
          degradeReason: 'EMBEDDING_API_KEY 未配置，语义维度降级规则分',
          model: null,
        },
      }),
    );

    const summary = await deps.processor.processData({
      kind: MATCH_JOB_CALCULATE,
      scope: 'STUDENT',
      studentId: 'st-1',
      source: 'test',
    } as MatchQueueJobData);

    const args = nthArg(deps.prisma.matchResult.upsert, 0) as { update: Record<string, unknown> };
    const reasons = args.update.dimensionReasons as Record<string, Record<string, unknown>>;
    expect(reasons.directionSemantic.source).toBe('fallback');
    expect(String(reasons.directionSemantic.summary)).toContain('EMBEDDING_API_KEY 未配置');
    expect(reasons.semantic).toEqual({
      degraded: true,
      degradeReason: 'EMBEDDING_API_KEY 未配置，语义维度降级规则分',
      model: null,
    });
    expect(summary.semanticDegraded).toBe(1);
  });

  it('学生退出匹配（仅就业办可见）→ 清理其全部失配结果，不写新结果', async () => {
    const deps = makeDeps();
    deps.prisma.student.findUnique.mockResolvedValue(makeStudent({ privacyLevel: 'ADMIN_ONLY' }));
    deps.prisma.matchResult.deleteMany.mockResolvedValue({ count: 3 });

    const summary = await deps.processor.processData({
      kind: MATCH_JOB_CALCULATE,
      scope: 'STUDENT',
      studentId: 'st-1',
      source: 'privacy.consent.withdraw',
    } as MatchQueueJobData);

    expect(deps.prisma.matchResult.deleteMany).toHaveBeenCalledWith({
      where: { studentId: 'st-1' },
    });
    expect(deps.prisma.matchResult.upsert).not.toHaveBeenCalled();
    expect(deps.prisma.job.findMany).not.toHaveBeenCalled();
    expect(deps.metrics.recordResultsRemoved).toHaveBeenCalledWith(3);
    expect(summary.resultsRemoved).toBe(3);
    expect(summary.pairsComputed).toBe(0);
  });

  it('学生账号被禁用 → 退出匹配清理', async () => {
    const deps = makeDeps();
    deps.prisma.student.findUnique.mockResolvedValue(makeStudent({ user: { status: 'DISABLED' } }));
    deps.prisma.matchResult.deleteMany.mockResolvedValue({ count: 0 });

    const summary = await deps.processor.processData({
      kind: MATCH_JOB_CALCULATE,
      scope: 'STUDENT',
      studentId: 'st-1',
      source: 'test',
    } as MatchQueueJobData);

    expect(deps.prisma.matchResult.deleteMany).toHaveBeenCalled();
    expect(summary.resultsRemoved).toBe(0);
    expect(deps.prisma.matchResult.upsert).not.toHaveBeenCalled();
  });

  it('学生已被删除 → 零动作（结果由外键级联删除）', async () => {
    const deps = makeDeps();
    deps.prisma.student.findUnique.mockResolvedValue(null);

    const summary = await deps.processor.processData({
      kind: MATCH_JOB_CALCULATE,
      scope: 'STUDENT',
      studentId: 'gone',
      source: 'test',
    } as MatchQueueJobData);

    expect(deps.prisma.matchResult.deleteMany).not.toHaveBeenCalled();
    expect(deps.prisma.matchResult.upsert).not.toHaveBeenCalled();
    expect(summary.pairsComputed).toBe(0);
    expect(summary.studentsScanned).toBe(0);
  });

  it('scope=STUDENT 缺少 studentId → 抛错', async () => {
    const deps = makeDeps();
    await expect(
      deps.processor.processData({
        kind: MATCH_JOB_CALCULATE,
        scope: 'STUDENT',
        source: 'test',
      } as MatchQueueJobData),
    ).rejects.toThrow('缺少 studentId');
  });
});

describe('MatchProcessorService · match.calculate(JOB)', () => {
  it('全部可参与学生 × 该岗位逐对计算（多人分块）', async () => {
    const deps = makeDeps();
    const job = makeJob();
    const students = [makeStudent({ id: 'st-1' }), makeStudent({ id: 'st-2' })];
    deps.prisma.job.findUnique.mockResolvedValue(job);
    deps.prisma.student.findMany.mockResolvedValue(students);

    const summary = await deps.processor.processData({
      kind: MATCH_JOB_CALCULATE,
      scope: 'JOB',
      jobId: 'job-1',
      source: 'job.review.approve',
    } as MatchQueueJobData);

    expect(deps.prisma.matchResult.upsert).toHaveBeenCalledTimes(2);
    const ids = [0, 1].map((i) => {
      const args = nthArg(deps.prisma.matchResult.upsert, i) as {
        where: { studentId_jobId: { studentId: string } };
      };
      return args.where.studentId_jobId.studentId;
    });
    expect(ids).toEqual(['st-1', 'st-2']);
    expect(summary).toMatchObject({
      scope: 'JOB',
      studentsScanned: 2,
      jobsScanned: 1,
      pairsComputed: 2,
      resultsUpserted: 2,
    });
  });

  it('岗位已下架 → 清理其全部失配结果', async () => {
    const deps = makeDeps();
    deps.prisma.job.findUnique.mockResolvedValue(makeJob({ status: 'OFFLINE' }));
    deps.prisma.matchResult.deleteMany.mockResolvedValue({ count: 12 });

    const summary = await deps.processor.processData({
      kind: MATCH_JOB_CALCULATE,
      scope: 'JOB',
      jobId: 'job-1',
      source: 'job.offline',
    } as MatchQueueJobData);

    expect(deps.prisma.matchResult.deleteMany).toHaveBeenCalledWith({ where: { jobId: 'job-1' } });
    expect(deps.prisma.matchResult.upsert).not.toHaveBeenCalled();
    expect(deps.prisma.student.findMany).not.toHaveBeenCalled();
    expect(summary.resultsRemoved).toBe(12);
  });

  it('岗位截止时间已过 → 清理（过期退出匹配，F3-4）', async () => {
    const deps = makeDeps();
    deps.prisma.job.findUnique.mockResolvedValue(
      makeJob({ status: 'PUBLISHED', deadline: new Date(Date.now() - 1000) }),
    );
    deps.prisma.matchResult.deleteMany.mockResolvedValue({ count: 1 });

    const summary = await deps.processor.processData({
      kind: MATCH_JOB_CALCULATE,
      scope: 'JOB',
      jobId: 'job-1',
      source: 'job.expire',
    } as MatchQueueJobData);

    expect(deps.prisma.matchResult.deleteMany).toHaveBeenCalled();
    expect(summary.resultsRemoved).toBe(1);
    expect(deps.prisma.matchResult.upsert).not.toHaveBeenCalled();
  });

  it('岗位不存在 → 零动作', async () => {
    const deps = makeDeps();
    deps.prisma.job.findUnique.mockResolvedValue(null);

    const summary = await deps.processor.processData({
      kind: MATCH_JOB_CALCULATE,
      scope: 'JOB',
      jobId: 'gone',
      source: 'test',
    } as MatchQueueJobData);

    expect(deps.prisma.matchResult.deleteMany).not.toHaveBeenCalled();
    expect(summary.pairsComputed).toBe(0);
  });

  it('scope=JOB 缺少 jobId → 抛错', async () => {
    const deps = makeDeps();
    await expect(
      deps.processor.processData({
        kind: MATCH_JOB_CALCULATE,
        scope: 'JOB',
        source: 'test',
      } as MatchQueueJobData),
    ).rejects.toThrow('缺少 jobId');
  });
});

describe('MatchProcessorService · match.recalculateAll', () => {
  it('分页扫描学生 × 全部在招岗位全量重算（F6-08）', async () => {
    const deps = makeDeps();
    deps.setRecalcPageSize(1);
    const job = makeJob();
    const students = [makeStudent({ id: 'st-1' }), makeStudent({ id: 'st-2' })];
    deps.prisma.job.findMany.mockResolvedValue([job]);
    deps.prisma.student.findMany
      .mockResolvedValueOnce([students[0]])
      .mockResolvedValueOnce([students[1]])
      .mockResolvedValueOnce([]);

    const summary = await deps.processor.processData({
      kind: MATCH_JOB_RECALCULATE_ALL,
      reason: '权重配置变更',
      source: 'weights:admin01',
    } as MatchQueueJobData);

    expect(summary).toMatchObject({
      kind: MATCH_JOB_RECALCULATE_ALL,
      studentsScanned: 2,
      jobsScanned: 1,
      pairsComputed: 2,
      resultsUpserted: 2,
    });
    // 分页参数：第一页 skip=0/take=1，第二页 skip=1/take=1
    expect(deps.prisma.student.findMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ skip: 0, take: 1 }),
    );
    expect(deps.prisma.student.findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ skip: 1, take: 1 }),
    );
    // 查询必须带出账号状态（参与条件的兜底校验依赖 user.status，缺漏会误判为退出匹配）
    expect(deps.prisma.student.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({ user: { select: { status: true } } }),
      }),
    );
    // 两次任务使用同一份权重快照（单次重算权重一致）
    expect(deps.matchService.getActiveWeights).toHaveBeenCalledTimes(1);
    expect(deps.metrics.recordRecalcAll).toHaveBeenCalledWith(
      expect.objectContaining({
        reason: '权重配置变更',
        studentsScanned: 2,
        jobsScanned: 1,
        pairsComputed: 2,
        resultsUpserted: 2,
      }),
    );
    const recalc = (
      deps.metrics.recordRecalcAll.mock.calls as unknown as Array<
        Array<{ durationMs: number; at: string }>
      >
    )[0][0];
    expect(typeof recalc.durationMs).toBe('number');
    expect(new Date(recalc.at).toString()).not.toBe('Invalid Date');
  });

  it('扫描中途学生退出匹配 → 兜底清理该学生结果（幂等安全）', async () => {
    const deps = makeDeps();
    deps.setRecalcPageSize(1);
    const job = makeJob();
    deps.prisma.job.findMany.mockResolvedValue([job]);
    deps.prisma.student.findMany
      .mockResolvedValueOnce([makeStudent({ id: 'st-1', privacyLevel: 'ADMIN_ONLY' })])
      .mockResolvedValueOnce([]);
    deps.prisma.matchResult.deleteMany.mockResolvedValue({ count: 4 });

    const summary = await deps.processor.processData({
      kind: MATCH_JOB_RECALCULATE_ALL,
      reason: 'test',
      source: 'test',
    } as MatchQueueJobData);

    expect(deps.prisma.matchResult.deleteMany).toHaveBeenCalledWith({
      where: { studentId: 'st-1' },
    });
    expect(deps.prisma.matchResult.upsert).not.toHaveBeenCalled();
    expect(summary.resultsRemoved).toBe(4);
  });
});

describe('MatchProcessorService · match.cleanup 与分发', () => {
  it('清理：岗位侧（非在招/过期）+ 学生侧（退出匹配）失配结果', async () => {
    const deps = makeDeps();
    deps.prisma.matchResult.deleteMany
      .mockResolvedValueOnce({ count: 5 })
      .mockResolvedValueOnce({ count: 2 });

    const summary = await deps.processor.processData({
      kind: MATCH_JOB_CLEANUP,
      reason: '懒惰过期下架 3 个岗位',
      source: 'job.expire',
    } as MatchQueueJobData);

    expect(deps.prisma.matchResult.deleteMany).toHaveBeenNthCalledWith(1, {
      where: {
        job: { OR: [{ status: { not: 'PUBLISHED' } }, { deadline: { lte: expect.any(Date) } }] },
      },
    });
    expect(deps.prisma.matchResult.deleteMany).toHaveBeenNthCalledWith(2, {
      where: {
        student: {
          OR: [
            { privacyLevel: { not: 'VISIBLE_TO_ENTERPRISE' } },
            { user: { status: { not: 'ACTIVE' } } },
            // T17：匹配开关关闭的学生退出匹配（F2-08）
            { matchEnabled: false },
          ],
        },
      },
    });
    expect(summary.kind).toBe(MATCH_JOB_CLEANUP);
    expect(summary.resultsRemoved).toBe(7);
    expect(deps.metrics.recordResultsRemoved).toHaveBeenCalledWith(7);
  });

  it('未知任务类型 → 抛错（BullMQ 计入 failed）', async () => {
    const deps = makeDeps();
    await expect(
      deps.processor.processData({
        kind: 'match.unknown',
        source: 'test',
      } as unknown as MatchQueueJobData),
    ).rejects.toThrow('未知的匹配任务类型');
  });
});

describe('MatchProcessorService · 纯函数工具', () => {
  it('extractSkillNames：取 name 并清洗，容错非数组/缺 name', () => {
    expect(
      extractSkillNames([{ name: ' Java ' }, { name: 'Go' }, { level: '高' }, null, 'x']),
    ).toEqual(['Java', 'Go']);
    expect(extractSkillNames(null)).toEqual([]);
    expect(extractSkillNames('oops')).toEqual([]);
  });

  it('extractProjects：语义输入清洗，容错非数组', () => {
    expect(extractProjects([{ name: 'p', role: 'r', description: 'd' }])).toEqual([
      { name: 'p', role: 'r', description: 'd' },
    ]);
    expect(extractProjects([{}])).toEqual([{ name: null, role: null, description: null }]);
    expect(extractProjects(undefined)).toEqual([]);
  });

  it('isStudentEligible：仅「对企业可见 + ACTIVE + matchEnabled」参与匹配（T17 三条件）', () => {
    expect(isStudentEligible(makeStudent())).toBe(true);
    expect(isStudentEligible(makeStudent({ privacyLevel: 'PRIVATE' }))).toBe(false);
    expect(isStudentEligible(makeStudent({ user: null }))).toBe(false);
    expect(isStudentEligible(makeStudent({ user: { status: 'REJECTED' } }))).toBe(false);
    // T17 F2-08：匹配开关关闭即退出匹配（低年级默认关闭）
    expect(isStudentEligible(makeStudent({ matchEnabled: false }))).toBe(false);
  });

  it('match.calculate(STUDENT)：matchEnabled=false 清理旧分数（T17 关闭开关即时退出匹配）', async () => {
    const deps = makeDeps();
    deps.prisma.student.findUnique.mockResolvedValue(makeStudent({ matchEnabled: false }));
    deps.prisma.matchResult.deleteMany.mockResolvedValue({ count: 2 });

    const summary = await deps.processor.processData({
      kind: MATCH_JOB_CALCULATE,
      scope: 'STUDENT',
      studentId: 'st-1',
      source: 'student.match.manual_disable',
    } as MatchQueueJobData);

    expect(deps.prisma.matchResult.deleteMany).toHaveBeenCalledWith({
      where: { studentId: 'st-1' },
    });
    expect(deps.prisma.matchResult.upsert).not.toHaveBeenCalled();
    expect(deps.metrics.recordResultsRemoved).toHaveBeenCalledWith(2);
    expect(summary.resultsRemoved).toBe(2);
  });

  it('isJobEligible：已发布且未过截止时间（边界：截止时刻不参与）', () => {
    const now = new Date('2026-12-22T12:00:00Z');
    expect(isJobEligible(makeJob(), now)).toBe(true);
    expect(isJobEligible(makeJob({ status: 'OFFLINE' }), now)).toBe(false);
    expect(isJobEligible(makeJob({ deadline: null }), now)).toBe(true);
    expect(isJobEligible(makeJob({ deadline: new Date(now.getTime() - 1) }), now)).toBe(false);
    expect(isJobEligible(makeJob({ deadline: now }), now)).toBe(false);
    expect(isJobEligible(makeJob({ deadline: new Date(now.getTime() + 1) }), now)).toBe(true);
  });

  it('输入映射：学生/岗位 → T11 打分输入与 T12 语义文本输入', () => {
    const student = makeStudent();
    const job = makeJob();
    expect(toStudentMatchInput(student)).toEqual({
      skills: ['Java', 'Spring Boot'],
      major: '计算机科学与技术',
      degree: 'BACHELOR',
      expectedCities: ['北京'],
      expectedSalaryMin: 12000,
      expectedSalaryMax: 20000,
    });
    expect(toStudentSemanticInput(student)).toEqual({
      expectedJobDirection: 'Java 后端开发',
      summary: '热爱编程，求职 Java 后端',
      skills: ['Java', 'Spring Boot'],
      projects: [{ name: '电商系统', role: '后端开发', description: 'Java 微服务实践' }],
    });
    expect(toJobMatchInput(job)).toEqual({
      skillTags: ['Java', 'Spring Boot', 'MySQL'],
      educationRequirement: 'BACHELOR',
      majorRequirement: '计算机',
      city: '北京',
      salaryMin: 15000,
      salaryMax: 25000,
    });
    expect(toJobSemanticInput(job)).toEqual({
      title: 'Java 开发工程师',
      description: '负责服务端开发与维护',
      skillTags: ['Java', 'Spring Boot', 'MySQL'],
    });
  });

  it('enrichDimensionReasons：语义明细（cosine/source/降级原因/元信息）并入逐维明细', () => {
    const student = makeStudent();
    const job = makeJob();
    const scored = computeMatchScore(
      toStudentMatchInput(student),
      toJobMatchInput(job),
      DEFAULT_WEIGHTS,
      {
        semantic: { directionSemantic: 80, experienceSemantic: 60 },
      },
    );
    const semantic = makeSemantic();
    const enriched = enrichDimensionReasons(scored.dimensionReasons, semantic) as Record<
      string,
      Record<string, unknown>
    >;

    // 规则维度原样保留
    expect(enriched.skill).toMatchObject(
      scored.dimensionReasons.skill as unknown as Record<string, unknown>,
    );
    // 语义维度附加 cosine/source，摘要保留
    expect(enriched.directionSemantic).toMatchObject({
      score: 80,
      cosine: 0.6,
      source: 'embedding',
    });
    // 语义元信息
    expect(enriched.semantic).toEqual({
      degraded: false,
      degradeReason: null,
      model: 'text-embedding-v3',
    });
  });

  it('chunk：按 size 分块（尾块可小于 size）', () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([], 3)).toEqual([]);
    expect(chunk([1], 10)).toEqual([[1]]);
  });
});
