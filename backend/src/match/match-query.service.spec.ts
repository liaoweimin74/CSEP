/**
 * T14 MatchQueryService 单元测试（Prisma 打桩，无真实数据库）：
 * - 学生端推荐岗位列表：users.id → students.id 映射、在招岗位过滤、三档排序、数值化匹配度；
 * - 学生端单对明细：6 维明细/权重快照/语义元信息归一化，未发布岗位与缺结果 404；
 * - 企业端推荐学生：岗位归属校验（404/400）、隐私与账号状态复核（F2-2）、MATCH/TIME 排序；
 * - 企业端单对明细：隐私档位非「对企业可见」或账号非 ACTIVE 一律 404。
 */
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { MatchQueryService } from './match-query.service';

/** GraduationMatchService 打桩（B-1 惰性兜底入口；默认无操作） */
function makeGraduationMock() {
  return { ensureAutoEnabledForUser: jest.fn(async () => undefined) };
}

function makePrismaMock() {
  return {
    student: { findUnique: jest.fn() },
    enterprise: { findUnique: jest.fn() },
    job: { findUnique: jest.fn(), findMany: jest.fn(), count: jest.fn() },
    matchResult: {
      count: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
    },
    $transaction: jest.fn(async (ops: Array<Promise<unknown>>) => Promise.all(ops)),
  };
}

const STUDENT_USER_ID = '11111111-1111-4111-8111-111111111111';
const STUDENT_ID = '22222222-2222-4222-8222-222222222222';
const ENTERPRISE_USER_ID = '33333333-3333-4333-8333-333333333333';
const ENTERPRISE_ID = '44444444-4444-4444-8444-444444444444';
const JOB_ID = '55555555-5555-4555-8555-555555555555';
const OTHER_STUDENT_ID = '66666666-6666-4666-8666-666666666666';

/** 构造匹配结果行（Decimal 字段以字符串模拟 JSON 序列化形态） */
function makeMatchRow(overrides: Record<string, unknown> = {}) {
  return {
    id: '77777777-7777-4777-8777-777777777777',
    studentId: STUDENT_ID,
    jobId: JOB_ID,
    matchScore: '87.50',
    skillScore: '95.00',
    educationMajorScore: '90.00',
    locationScore: '100.00',
    salaryScore: '88.00',
    directionSemanticScore: '92.00',
    experienceSemanticScore: '86.00',
    reason:
      '技能命中 4/5 项（Java、Spring Boot）；学历符合岗位要求，专业对口；期望城市命中「北京」；岗位薪资覆盖期望区间。',
    dimensionReasons: {
      skill: {
        score: 95,
        summary: '技能命中 4/5 项',
        matched: ['Java', 'Spring Boot'],
        missing: ['Docker'],
      },
      educationMajor: { score: 90, summary: '学历符合岗位要求，专业对口' },
      location: { score: 100, summary: '期望城市命中「北京」' },
      salary: { score: 88, summary: '岗位薪资覆盖期望区间' },
      directionSemantic: {
        score: 92,
        summary: '岗位方向语义得分由 T12 embedding 语义引擎提供',
        cosine: 0.92,
        source: 'embedding',
      },
      experienceSemantic: {
        score: 86,
        summary: '经历相关度语义得分由 T12 embedding 语义引擎提供',
        cosine: 0.86,
        source: 'embedding',
      },
      semantic: { degraded: false, degradeReason: null, model: 'text-embedding-demo' },
    },
    weightsSnapshot: {
      skill: 0.3,
      educationMajor: 0.2,
      location: 0.15,
      salary: 0.15,
      directionSemantic: 0.12,
      experienceSemantic: 0.08,
    },
    algorithmVersion: 'v1',
    computedAt: new Date('2026-12-21T10:00:00Z'),
    job: {
      id: JOB_ID,
      title: 'Java开发工程师',
      companyName: '星辰科技',
      salaryMin: 15000,
      salaryMax: 25000,
      location: '北京市海淀区',
      city: '北京',
      educationRequirement: 'BACHELOR',
      majorRequirement: '计算机相关',
      skillTags: ['Java', 'Spring Boot', 'MySQL'],
      employmentType: 'FULL_TIME',
      headcount: 2,
      deadline: new Date('2027-06-30T00:00:00Z'),
      publishedAt: new Date('2026-12-10T08:00:00Z'),
      sourceType: 'MANUAL',
      crawlSource: null,
      status: 'PUBLISHED',
    },
    student: {
      id: OTHER_STUDENT_ID,
      name: '张明',
      major: '计算机科学与技术',
      degree: 'BACHELOR',
      graduationYear: 2026,
      school: '本校',
      skills: [{ name: 'Java' }, { name: 'Spring Boot' }, { level: 3 }],
      summary: '后端方向',
      expectedJobDirection: '后端开发',
      updatedAt: new Date('2026-12-20T09:00:00Z'),
      privacyLevel: 'VISIBLE_TO_ENTERPRISE',
      matchEnabled: true,
      user: { status: 'ACTIVE' },
    },
    ...overrides,
  };
}

describe('MatchQueryService · 学生端推荐岗位（GET /match/me/jobs）', () => {
  it('用户无学生档案时 404', async () => {
    const prisma = makePrismaMock();
    prisma.student.findUnique.mockResolvedValue(null);
    const service = new MatchQueryService(prisma as never, makeGraduationMock() as never);

    await expect(service.listStudentMatchedJobs(STUDENT_USER_ID, {})).rejects.toThrow(
      new NotFoundException('学生档案不存在，请先完善学生认证资料'),
    );
    expect(prisma.matchResult.findMany).not.toHaveBeenCalled();
  });

  it('默认匹配度降序：count/findMany 联查在招岗位，返回数值匹配度与来源标签', async () => {
    const prisma = makePrismaMock();
    prisma.student.findUnique.mockResolvedValue({ id: STUDENT_ID, matchEnabled: true });
    prisma.matchResult.count.mockResolvedValue(1);
    prisma.matchResult.findMany.mockResolvedValue([makeMatchRow()]);
    const service = new MatchQueryService(prisma as never, makeGraduationMock() as never);

    const result = await service.listStudentMatchedJobs(STUDENT_USER_ID, {
      sort: 'MATCH',
      page: 1,
      pageSize: 10,
    });

    expect(result.total).toBe(1);
    expect(result.items[0].matchScore).toBe(87.5);
    expect(result.items[0].job.source).toEqual({
      type: 'MANUAL',
      label: '手工发布',
      sourceName: null,
    });
    expect(result.items[0].job.skillTags).toEqual(['Java', 'Spring Boot', 'MySQL']);

    const findManyArg = prisma.matchResult.findMany.mock.calls[0][0] as {
      where: { studentId: string; job: { status: string } };
      orderBy: Array<Record<string, unknown>>;
      skip: number;
      take: number;
    };
    expect(findManyArg.where.studentId).toBe(STUDENT_ID);
    expect(findManyArg.where.job.status).toBe('PUBLISHED');
    expect(findManyArg.orderBy[0]).toEqual({ matchScore: 'desc' });
    expect(findManyArg.skip).toBe(0);
    expect(findManyArg.take).toBe(10);
  });

  it('TIME/SALARY 排序落到岗位字段；筛选条件进入 where', async () => {
    const prisma = makePrismaMock();
    prisma.student.findUnique.mockResolvedValue({ id: STUDENT_ID, matchEnabled: true });
    prisma.matchResult.count.mockResolvedValue(0);
    prisma.matchResult.findMany.mockResolvedValue([]);
    const service = new MatchQueryService(prisma as never, makeGraduationMock() as never);

    await service.listStudentMatchedJobs(STUDENT_USER_ID, {
      sort: 'TIME',
      direction: '后端开发',
      city: '北京',
      salaryMin: 10000,
      salaryMax: 30000,
      educationRequirement: 'BACHELOR',
      employmentType: 'FULL_TIME',
      sourceType: 'CRAWLED',
    });
    const timeArg = prisma.matchResult.findMany.mock.calls[0][0] as {
      orderBy: Array<Record<string, unknown>>;
      where: { job: Record<string, unknown> };
    };
    expect(timeArg.orderBy[0]).toEqual({ job: { publishedAt: 'desc' } });
    const jobWhere = timeArg.where.job as {
      AND: Array<Record<string, unknown>>;
      OR: Array<Record<string, unknown>>;
    };
    // 方向命中岗位名称/技能标签/职责描述；城市/来源/学历/性质/薪资区间进入 AND
    expect(jobWhere.AND).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          OR: [
            { title: { contains: '后端开发' } },
            { skillTags: { has: '后端开发' } },
            { description: { contains: '后端开发' } },
          ],
        }),
        { city: '北京' },
        { educationRequirement: 'BACHELOR' },
        { employmentType: 'FULL_TIME' },
        { sourceType: 'CRAWLED' },
        { salaryMax: { gte: 10000 } },
        { salaryMin: { lte: 30000 } },
      ]),
    );
    // 在招：已发布 + 未过截止时间
    expect(jobWhere.OR).toEqual([{ deadline: null }, { deadline: { gt: expect.any(Date) } }]);

    await service.listStudentMatchedJobs(STUDENT_USER_ID, { sort: 'SALARY' });
    const salaryArg = prisma.matchResult.findMany.mock.calls[1][0] as {
      orderBy: Array<Record<string, unknown>>;
    };
    expect(salaryArg.orderBy[0]).toEqual({ job: { salaryMax: 'desc' } });
  });

  // T17 API-6（REV-3 定稿）：未开启态不读、不计 match_results，相近岗位推荐 + hint
  it('未开启态（matchEnabled=false）：不读 match_results，返回 null 字段 + hint + 相近岗位（MATCH 降级排序）', async () => {
    const prisma = makePrismaMock();
    prisma.student.findUnique.mockResolvedValue({ id: STUDENT_ID, matchEnabled: false });
    prisma.job.count.mockResolvedValue(2);
    prisma.job.findMany.mockResolvedValue([
      {
        id: JOB_ID,
        title: 'Java开发工程师',
        companyName: '星辰科技',
        salaryMin: 15000,
        salaryMax: 25000,
        location: '北京市海淀区',
        city: '北京',
        educationRequirement: 'BACHELOR',
        majorRequirement: null,
        skillTags: ['Java'],
        employmentType: 'FULL_TIME',
        headcount: 2,
        deadline: new Date('2027-03-01T00:00:00Z'),
        publishedAt: new Date('2026-12-01T00:00:00Z'),
        sourceType: 'MANUAL',
        crawlSource: null,
        status: 'PUBLISHED',
      },
    ]);
    const service = new MatchQueryService(prisma as never, makeGraduationMock() as never);

    const result = await service.listStudentMatchedJobs(STUDENT_USER_ID, {
      sort: 'MATCH',
      page: 1,
      pageSize: 10,
    });

    expect(result.matchEnabled).toBe(false);
    expect(result.hint).toBe('进入毕业学年自动开启，可手动提前开启');
    expect(result.total).toBe(2);
    expect(result.items[0]).toMatchObject({
      matchId: null,
      matchScore: null,
      reason: null,
      computedAt: null,
    });
    expect(result.items[0].job.id).toBe(JOB_ID);
    expect(prisma.matchResult.count).not.toHaveBeenCalled();
    expect(prisma.matchResult.findMany).not.toHaveBeenCalled();

    // MATCH 默认排序降级为 publishedAt desc, createdAt desc
    const jobArg = prisma.job.findMany.mock.calls[0][0] as {
      orderBy: Array<Record<string, unknown>>;
      where: Record<string, unknown>;
    };
    expect(jobArg.orderBy[0]).toEqual({ publishedAt: 'desc' });
    expect(jobArg.where).toMatchObject({ status: 'PUBLISHED' });
  });

  // T17 B-1（设计定稿惰性兜底三入口之一，与 match-status / approveStudent 并列）
  it('B-1 惰性兜底：未开启态首次查询触发 ensureAutoEnabledForUser，开启成功后按最新状态返回开启态', async () => {
    const prisma = makePrismaMock();
    const graduation = makeGraduationMock();
    prisma.student.findUnique
      .mockResolvedValueOnce({ id: STUDENT_ID, matchEnabled: false }) // 入口首次读取
      .mockResolvedValueOnce({ id: STUDENT_ID, matchEnabled: true }); // 兜底后重读（模拟 CAS 开启成功）
    prisma.matchResult.count.mockResolvedValue(1);
    prisma.matchResult.findMany.mockResolvedValue([makeMatchRow()]);
    const service = new MatchQueryService(prisma as never, graduation as never);

    const result = await service.listStudentMatchedJobs(STUDENT_USER_ID, {});

    expect(graduation.ensureAutoEnabledForUser).toHaveBeenCalledTimes(1);
    expect(graduation.ensureAutoEnabledForUser).toHaveBeenCalledWith(STUDENT_USER_ID);
    expect(result.matchEnabled).toBe(true);
    expect(result.hint).toBeNull();
    expect(prisma.job.count).not.toHaveBeenCalled(); // 未走未开启态分支
  });

  it('B-1：重复查询不重复触发兜底（开启后走开启分支）；兜底失败仅 WARN 不阻断未开启态查询', async () => {
    const prisma = makePrismaMock();
    const graduation = makeGraduationMock();
    // 兜底翻转开关：首次读取 false，之后一律 true（模拟 eventKey + CAS 已决）
    prisma.student.findUnique
      .mockResolvedValueOnce({ id: STUDENT_ID, matchEnabled: false })
      .mockResolvedValue({ id: STUDENT_ID, matchEnabled: true });
    prisma.matchResult.count.mockResolvedValue(0);
    prisma.matchResult.findMany.mockResolvedValue([]);
    const service = new MatchQueryService(prisma as never, graduation as never);

    await service.listStudentMatchedJobs(STUDENT_USER_ID, {});
    await service.listStudentMatchedJobs(STUDENT_USER_ID, {});
    expect(graduation.ensureAutoEnabledForUser).toHaveBeenCalledTimes(1); // 首次触发、重复不重复

    // 兜底失败（Redis 降级/瞬时异常）：仅 WARN，未开启态 DTO 正常返回
    const failing = {
      ensureAutoEnabledForUser: jest.fn(async () => {
        throw new Error('redis down');
      }),
    };
    prisma.student.findUnique.mockResolvedValue({ id: STUDENT_ID, matchEnabled: false });
    prisma.job.count.mockResolvedValue(1);
    prisma.job.findMany.mockResolvedValue([]);
    const service2 = new MatchQueryService(prisma as never, failing as never);
    const result = await service2.listStudentMatchedJobs(STUDENT_USER_ID, {});
    expect(result.matchEnabled).toBe(false);
    expect(result.hint).toBe('进入毕业学年自动开启，可手动提前开启');
  });
});

describe('MatchQueryService · 学生端匹配明细（GET /match/me/jobs/:jobId）', () => {
  // T17 API-7：未开启态直接 404，不查 match_results（TC-F-T17-019/020）
  it('未开启态（matchEnabled=false）时 404「匹配未开启，暂不提供匹配分析」，不读 match_results', async () => {
    const prisma = makePrismaMock();
    prisma.student.findUnique.mockResolvedValue({ id: STUDENT_ID, matchEnabled: false });
    const service = new MatchQueryService(prisma as never, makeGraduationMock() as never);

    await expect(service.getStudentJobMatch(STUDENT_USER_ID, JOB_ID)).rejects.toThrow(
      new NotFoundException('匹配未开启，暂不提供匹配分析'),
    );
    expect(prisma.matchResult.findUnique).not.toHaveBeenCalled();
  });

  it('结果不存在时 404', async () => {
    const prisma = makePrismaMock();
    prisma.student.findUnique.mockResolvedValue({ id: STUDENT_ID, matchEnabled: true });
    prisma.matchResult.findUnique.mockResolvedValue(null);
    const service = new MatchQueryService(prisma as never, makeGraduationMock() as never);

    await expect(service.getStudentJobMatch(STUDENT_USER_ID, JOB_ID)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('岗位已下架/过期时 404（退出展示）', async () => {
    const prisma = makePrismaMock();
    prisma.student.findUnique.mockResolvedValue({ id: STUDENT_ID, matchEnabled: true });
    prisma.matchResult.findUnique.mockResolvedValue(
      makeMatchRow({ job: { status: 'OFFLINE', deadline: null, crawlSource: null } }),
    );
    const service = new MatchQueryService(prisma as never, makeGraduationMock() as never);

    await expect(service.getStudentJobMatch(STUDENT_USER_ID, JOB_ID)).rejects.toThrow(/不在招/);
  });

  it('返回 6 维明细、百分比权重快照与语义元信息；岗位上下文附带、学生为 null', async () => {
    const prisma = makePrismaMock();
    prisma.student.findUnique.mockResolvedValue({ id: STUDENT_ID, matchEnabled: true });
    prisma.matchResult.findUnique.mockResolvedValue(makeMatchRow());
    const service = new MatchQueryService(prisma as never, makeGraduationMock() as never);

    const detail = await service.getStudentJobMatch(STUDENT_USER_ID, JOB_ID);

    expect(detail.matchScore).toBe(87.5);
    expect(Object.keys(detail.dimensions).sort()).toEqual(
      [
        'directionSemantic',
        'educationMajor',
        'experienceSemantic',
        'location',
        'salary',
        'skill',
      ].sort(),
    );
    expect(detail.dimensions.skill).toEqual({
      score: 95,
      summary: '技能命中 4/5 项',
      matched: ['Java', 'Spring Boot'],
      missing: ['Docker'],
    });
    expect(detail.dimensions.directionSemantic).toMatchObject({
      cosine: 0.92,
      source: 'embedding',
    });
    expect(detail.weights).toEqual({
      skill: 30,
      educationMajor: 20,
      location: 15,
      salary: 15,
      directionSemantic: 12,
      experienceSemantic: 8,
    });
    expect(detail.semantic).toEqual({
      degraded: false,
      degradeReason: null,
      model: 'text-embedding-demo',
    });
    expect(detail.job?.title).toBe('Java开发工程师');
    expect(detail.student).toBeNull();
    expect(detail.computedAt).toBe('2026-12-21T10:00:00.000Z');
  });

  it('dimensionReasons 缺失时回退得分列（摘要为空串），不抛错', async () => {
    const prisma = makePrismaMock();
    prisma.student.findUnique.mockResolvedValue({ id: STUDENT_ID, matchEnabled: true });
    const row = makeMatchRow({ dimensionReasons: null, weightsSnapshot: null });
    prisma.matchResult.findUnique.mockResolvedValue(row);
    const service = new MatchQueryService(prisma as never, makeGraduationMock() as never);

    const detail = await service.getStudentJobMatch(STUDENT_USER_ID, JOB_ID);
    expect(detail.dimensions.skill).toEqual({ score: 95, summary: '' });
    expect(detail.weights.skill).toBe(0);
    expect(detail.semantic).toBeNull();
  });
});

describe('MatchQueryService · 企业端推荐学生（GET /match/jobs/:jobId/students）', () => {
  it('用户无企业档案或岗位不属于该企业时 404', async () => {
    const prisma = makePrismaMock();
    prisma.enterprise.findUnique.mockResolvedValue(null);
    const service = new MatchQueryService(prisma as never, makeGraduationMock() as never);
    await expect(service.listJobMatchedStudents(ENTERPRISE_USER_ID, JOB_ID, {})).rejects.toThrow(
      new NotFoundException('企业档案不存在，请先完成企业认证'),
    );

    prisma.enterprise.findUnique.mockResolvedValue({ id: ENTERPRISE_ID, name: '星辰科技' });
    prisma.job.findUnique.mockResolvedValue({
      id: JOB_ID,
      enterpriseId: 'other',
      status: 'PUBLISHED',
      deadline: null,
    });
    await expect(service.listJobMatchedStudents(ENTERPRISE_USER_ID, JOB_ID, {})).rejects.toThrow(
      new NotFoundException('岗位不存在'),
    );
    expect(prisma.matchResult.findMany).not.toHaveBeenCalled();
  });

  it('岗位未发布/已过期时 400', async () => {
    const prisma = makePrismaMock();
    prisma.enterprise.findUnique.mockResolvedValue({ id: ENTERPRISE_ID, name: '星辰科技' });
    prisma.job.findUnique.mockResolvedValue({
      id: JOB_ID,
      enterpriseId: ENTERPRISE_ID,
      status: 'DRAFT',
      deadline: null,
    });
    const service = new MatchQueryService(prisma as never, makeGraduationMock() as never);

    await expect(service.listJobMatchedStudents(ENTERPRISE_USER_ID, JOB_ID, {})).rejects.toThrow(
      BadRequestException,
    );
  });

  it('默认匹配度降序；学生 where 复核隐私档位与账号状态并叠加筛选', async () => {
    const prisma = makePrismaMock();
    prisma.enterprise.findUnique.mockResolvedValue({ id: ENTERPRISE_ID, name: '星辰科技' });
    prisma.job.findUnique.mockResolvedValue({
      id: JOB_ID,
      enterpriseId: ENTERPRISE_ID,
      status: 'PUBLISHED',
      deadline: null,
    });
    prisma.matchResult.count.mockResolvedValue(1);
    prisma.matchResult.findMany.mockResolvedValue([makeMatchRow()]);
    const service = new MatchQueryService(prisma as never, makeGraduationMock() as never);

    const result = await service.listJobMatchedStudents(ENTERPRISE_USER_ID, JOB_ID, {
      sort: 'MATCH',
      major: '计算机',
      degree: 'BACHELOR',
      city: '北京',
    });

    expect(result.items[0].student.name).toBe('张明');
    expect(result.items[0].student.skills).toEqual(['Java', 'Spring Boot']);
    const arg = prisma.matchResult.findMany.mock.calls[0][0] as {
      where: { jobId: string; student: Record<string, unknown> };
      orderBy: Array<Record<string, unknown>>;
    };
    expect(arg.where.jobId).toBe(JOB_ID);
    expect(arg.where.student).toMatchObject({
      privacyLevel: 'VISIBLE_TO_ENTERPRISE',
      matchEnabled: true,
      user: { status: 'ACTIVE' },
      major: { contains: '计算机' },
      degree: 'BACHELOR',
      expectedCities: { has: '北京' },
    });
    expect(arg.orderBy[0]).toEqual({ matchScore: 'desc' });

    await service.listJobMatchedStudents(ENTERPRISE_USER_ID, JOB_ID, { sort: 'TIME' });
    const timeArg = prisma.matchResult.findMany.mock.calls[1][0] as {
      orderBy: Array<Record<string, unknown>>;
    };
    expect(timeArg.orderBy[0]).toEqual({ student: { updatedAt: 'desc' } });
  });
});

describe('MatchQueryService · 企业端匹配明细（GET /match/jobs/:jobId/students/:studentId）', () => {
  function mockOwnedJob(prisma: ReturnType<typeof makePrismaMock>) {
    prisma.enterprise.findUnique.mockResolvedValue({ id: ENTERPRISE_ID, name: '星辰科技' });
    prisma.job.findUnique.mockResolvedValue({
      id: JOB_ID,
      enterpriseId: ENTERPRISE_ID,
      status: 'PUBLISHED',
      deadline: null,
    });
  }

  it('返回学生上下文与 6 维明细；岗位为 null', async () => {
    const prisma = makePrismaMock();
    mockOwnedJob(prisma);
    prisma.matchResult.findUnique.mockResolvedValue(makeMatchRow());
    const service = new MatchQueryService(prisma as never, makeGraduationMock() as never);

    const detail = await service.getJobStudentMatch(ENTERPRISE_USER_ID, JOB_ID, OTHER_STUDENT_ID);

    expect(detail.student?.name).toBe('张明');
    expect(detail.student?.skills).toEqual(['Java', 'Spring Boot']);
    expect(detail.student?.graduationYear).toBe(2026);
    expect(detail.job).toBeNull();
    expect(detail.dimensions.educationMajor.summary).toBe('学历符合岗位要求，专业对口');
    expect(detail.matchScore).toBe(87.5);
  });

  it('学生不对企业可见（ADMIN_ONLY）或账号非 ACTIVE 时 404', async () => {
    const prisma = makePrismaMock();
    mockOwnedJob(prisma);
    prisma.matchResult.findUnique.mockResolvedValue(
      makeMatchRow({
        student: {
          id: OTHER_STUDENT_ID,
          name: '张明',
          major: '计算机科学与技术',
          degree: 'BACHELOR',
          graduationYear: 2026,
          school: '本校',
          skills: [],
          summary: null,
          expectedJobDirection: null,
          updatedAt: new Date('2026-12-20T09:00:00Z'),
          privacyLevel: 'ADMIN_ONLY',
          user: { status: 'ACTIVE' },
        },
      }),
    );
    const service = new MatchQueryService(prisma as never, makeGraduationMock() as never);
    await expect(
      service.getJobStudentMatch(ENTERPRISE_USER_ID, JOB_ID, OTHER_STUDENT_ID),
    ).rejects.toThrow(NotFoundException);

    prisma.matchResult.findUnique.mockResolvedValue(
      makeMatchRow({
        student: {
          id: OTHER_STUDENT_ID,
          name: '张明',
          major: '计算机科学与技术',
          degree: 'BACHELOR',
          graduationYear: 2026,
          school: '本校',
          skills: [],
          summary: null,
          expectedJobDirection: null,
          updatedAt: new Date('2026-12-20T09:00:00Z'),
          privacyLevel: 'VISIBLE_TO_ENTERPRISE',
          user: { status: 'DISABLED' },
        },
      }),
    );
    // T17 API-9：匹配开关关闭的学生不泄露存在性，一律 404
    prisma.matchResult.findUnique.mockResolvedValue(
      makeMatchRow({
        student: {
          id: OTHER_STUDENT_ID,
          name: '张明',
          major: '计算机科学与技术',
          degree: 'BACHELOR',
          graduationYear: 2026,
          school: '本校',
          skills: [],
          summary: null,
          expectedJobDirection: null,
          updatedAt: new Date('2026-12-20T09:00:00Z'),
          privacyLevel: 'VISIBLE_TO_ENTERPRISE',
          matchEnabled: false,
          user: { status: 'ACTIVE' },
        },
      }),
    );
    await expect(
      service.getJobStudentMatch(ENTERPRISE_USER_ID, JOB_ID, OTHER_STUDENT_ID),
    ).rejects.toThrow(NotFoundException);
  });

  it('D-02（TC-I-033）：jobId/studentId 非 UUID 一律 404「未找到该学生的匹配结果」，不进 Prisma 不泄露存在性', async () => {
    const prisma = makePrismaMock();
    const service = new MatchQueryService(prisma as never, makeGraduationMock() as never);

    // jobId 非法 / studentId 非法 / 双非法——修复前直穿 Prisma 抛 Inconsistent column data 500
    await expect(
      service.getJobStudentMatch(ENTERPRISE_USER_ID, 'not-a-uuid', OTHER_STUDENT_ID),
    ).rejects.toThrow(new NotFoundException('未找到该学生的匹配结果'));
    await expect(
      service.getJobStudentMatch(ENTERPRISE_USER_ID, JOB_ID, 'not-a-uuid'),
    ).rejects.toThrow(new NotFoundException('未找到该学生的匹配结果'));
    await expect(
      service.getJobStudentMatch(ENTERPRISE_USER_ID, 'not-a-uuid', 'not-a-uuid'),
    ).rejects.toThrow(new NotFoundException('未找到该学生的匹配结果'));

    // 守卫在任何 DB 访问之前：无 500、无数据面探查（RISK-2 不泄露存在性）
    expect(prisma.enterprise.findUnique).not.toHaveBeenCalled();
    expect(prisma.job.findUnique).not.toHaveBeenCalled();
    expect(prisma.matchResult.findUnique).not.toHaveBeenCalled();
  });

  it('D-02：合法 UUID 但无匹配结果仍走原 404 语义（守卫不影响既有行为）', async () => {
    const prisma = makePrismaMock();
    prisma.enterprise.findUnique.mockResolvedValue({ id: ENTERPRISE_ID, name: '星辰科技' });
    prisma.job.findUnique.mockResolvedValue({
      id: JOB_ID,
      enterpriseId: ENTERPRISE_ID,
      status: 'PUBLISHED',
      deadline: null,
    });
    prisma.matchResult.findUnique.mockResolvedValue(null);
    const service = new MatchQueryService(prisma as never, makeGraduationMock() as never);

    await expect(
      service.getJobStudentMatch(ENTERPRISE_USER_ID, JOB_ID, OTHER_STUDENT_ID),
    ).rejects.toThrow(new NotFoundException('未找到该学生的匹配结果'));
  });
});
