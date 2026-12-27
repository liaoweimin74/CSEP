import { ForbiddenException } from '@nestjs/common';
import { GuidanceService } from './guidance.service';
import { GuidanceAiService } from './guidance-ai.service';
import type { MatchQueryService, MatchDetailResponse } from '../match/match-query.service';

function makeStudent(overrides: Record<string, unknown> = {}) {
  return {
    id: 'student-1',
    name: '张明',
    major: '计算机科学与技术',
    degree: 'BACHELOR',
    school: '本校',
    summary: null,
    skills: [{ name: 'Java' }, { name: 'Spring Boot' }, { name: 'MySQL' }],
    projects: [
      {
        name: '校园招聘平台',
        role: '后端负责人',
        description: '搭建岗位检索与投递链路，覆盖 1200 名学生',
      },
    ],
    portfolioLinks: [],
    expectedJobDirection: 'Java 后端开发',
    expectedCities: ['北京'],
    expectedSalaryMin: 15000,
    expectedSalaryMax: 25000,
    profileCompleteness: 75,
    ...overrides,
  };
}

function makeDetail(
  jobId: string,
  overrides: Partial<MatchDetailResponse> = {},
): MatchDetailResponse {
  return {
    matchId: `match-${jobId}`,
    matchScore: 82,
    reason: '技能与岗位要求契合',
    computedAt: '2026-12-27T00:00:00.000Z',
    algorithmVersion: 'v1',
    dimensions: {
      skill: {
        score: 90,
        summary: '技能命中',
        matched: ['Java', 'Spring Boot'],
        missing: ['Redis'],
      },
      educationMajor: { score: 88, summary: '专业相关' },
      location: { score: 100, summary: '城市一致' },
      salary: { score: 100, summary: '薪资重合' },
      directionSemantic: { score: 86, summary: '岗位方向语义相关' },
      experienceSemantic: { score: 74, summary: '项目经历相关' },
    },
    weights: {
      skill: 30,
      educationMajor: 20,
      location: 15,
      salary: 15,
      directionSemantic: 12,
      experienceSemantic: 8,
    },
    semantic: null,
    job: {
      id: jobId,
      title: jobId === 'job-1' ? 'Java开发工程师' : '平台开发工程师',
      companyName: '星辰科技',
      salaryMin: 15000,
      salaryMax: 25000,
      location: '北京',
      city: '北京',
      educationRequirement: 'BACHELOR',
      majorRequirement: '计算机相关专业',
      skillTags: ['Java', 'Spring Boot', 'MySQL', 'Redis'],
      employmentType: 'FULL_TIME',
      headcount: 2,
      deadline: null,
      publishedAt: '2026-12-01T00:00:00.000Z',
      source: { type: 'MANUAL', label: '手工发布', sourceName: null },
    },
    student: null,
    ...overrides,
  };
}

const AI_BLOCKS = {
  matchReason: ['AI：技能与岗位高度契合。'],
  resumeSuggestions: ['AI：建议补充 Redis 实战经历。'],
  applicationPitch: ['AI：您好，我非常适合「Java开发工程师」岗位。'],
  interviewPoints: ['AI：重点准备高并发场景问答。'],
};

describe('GuidanceService', () => {
  let service: GuidanceService;
  let prisma: { user: { findUnique: jest.Mock } };
  let matchQuery: { listStudentMatchedJobs: jest.Mock; getStudentJobMatch: jest.Mock };
  let aiDb: Record<string, any>;
  let aiConfig: Record<string, unknown>;

  beforeEach(() => {
    prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          status: 'ACTIVE',
          student: makeStudent({ privacyLevel: 'VISIBLE_TO_ENTERPRISE' }),
        }),
      },
    };
    matchQuery = {
      listStudentMatchedJobs: jest.fn().mockResolvedValue({
        total: 1,
        page: 1,
        pageSize: 100,
        items: [
          {
            matchId: 'match-job-1',
            matchScore: 82,
            reason: '技能与岗位要求契合',
            computedAt: '2026-12-27T00:00:00.000Z',
            job: makeDetail('job-1').job,
          },
        ],
      }),
      getStudentJobMatch: jest
        .fn()
        .mockImplementation(async (_userId: string, jobId: string) => makeDetail(jobId)),
    };
    // GuidanceAiService 依赖：默认未配置网关（回退规则模板），AI 用例里再覆盖
    aiDb = {
      aiSummaryCache: {
        findUnique: jest.fn().mockResolvedValue(null),
        upsert: jest.fn().mockResolvedValue(null),
      },
    };
    aiConfig = {};
    service = new GuidanceService(
      prisma as never,
      matchQuery as unknown as MatchQueryService,
      new GuidanceAiService(aiDb as never, { get: (key: string) => aiConfig[key] } as never),
    );
  });

  it('仅账号激活且对企业可见的学生可获取推荐岗位', async () => {
    const result = await service.listGuidanceJobs('user-1');

    expect(result.total).toBe(1);
    expect(result.items[0].jobId).toBe('job-1');
    // 传参为 users.id（MatchQueryService 按 userId 查学生档案）；T16 既有缺陷随 T17 B 轮修复
    expect(matchQuery.listStudentMatchedJobs).toHaveBeenCalledWith('user-1', {
      page: 1,
      pageSize: 100,
      sort: 'MATCH',
    });
    expect(matchQuery.listStudentMatchedJobs).not.toHaveBeenCalledWith(
      'student-1',
      expect.anything(),
    );
  });

  it('非企业可见学生被拒绝，不会触发匹配查询', async () => {
    prisma.user.findUnique.mockResolvedValue({
      status: 'ACTIVE',
      student: makeStudent({ privacyLevel: 'ADMIN_ONLY' }),
    });

    await expect(service.listGuidanceJobs('user-1')).rejects.toThrow(ForbiddenException);
    expect(matchQuery.listStudentMatchedJobs).not.toHaveBeenCalled();
  });

  it('非激活账号被拒绝', async () => {
    prisma.user.findUnique.mockResolvedValue({
      status: 'DISABLED',
      student: makeStudent({ privacyLevel: 'VISIBLE_TO_ENTERPRISE' }),
    });

    await expect(service.getGuidance('user-1', 'job-1')).rejects.toThrow(ForbiddenException);
    expect(matchQuery.getStudentJobMatch).not.toHaveBeenCalled();
  });

  it('指导内容包含匹配明细、简历差距与岗位相关话术', async () => {
    const result = await service.getGuidance('user-1', 'job-1');

    // 正确传参断言（users.id，非 students.id）：T16 既有缺陷随 T17 B 轮修复
    expect(matchQuery.getStudentJobMatch).toHaveBeenCalledWith('user-1', 'job-1');
    expect(result.source).toBe('RULE_TEMPLATE');
    expect(result.match.matchScore).toBe(82);
    expect(result.matchReason.join(' ')).toContain('已覆盖：Java、Spring Boot');
    expect(result.resumeSuggestions.join(' ')).toContain('Redis');
    expect(result.applicationPitch.join(' ')).toContain('Java开发工程师');
    expect(result.interviewPoints.join(' ')).toContain('「Java」');
    expect(result.resume.projectNames).toEqual(['校园招聘平台']);
  });

  it('切换岗位后话术与面试要点随岗位变化', async () => {
    const first = await service.getGuidance('user-1', 'job-1');
    const second = await service.getGuidance('user-1', 'job-2');

    expect(first.applicationPitch.join(' ')).toContain('Java开发工程师');
    expect(second.applicationPitch.join(' ')).toContain('平台开发工程师');
    expect(first.interviewPoints.join(' ')).not.toBe(second.interviewPoints.join(' '));
  });

  it('未配置 AI 网关时不写 AI 缓存（行为等同原规则模板）', async () => {
    const result = await service.getGuidance('user-1', 'job-1');

    expect(result.source).toBe('RULE_TEMPLATE');
    expect(result.cached).toBe(false);
    // 缓存查询照常发生（无 AI 记录后回退），但不落任何降级结果
    expect(aiDb.aiSummaryCache.findUnique).toHaveBeenCalledTimes(1);
    expect(aiDb.aiSummaryCache.upsert).not.toHaveBeenCalled();
  });
});

describe('GuidanceService F7-01~03 AI 生成接入', () => {
  const originalFetch = global.fetch;
  let service: GuidanceService;
  let prisma: { user: { findUnique: jest.Mock } };
  let matchQuery: { getStudentJobMatch: jest.Mock; listStudentMatchedJobs: jest.Mock };
  let aiDb: Record<string, any>;
  let aiConfig: Record<string, unknown>;

  beforeEach(() => {
    prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          status: 'ACTIVE',
          student: makeStudent({ privacyLevel: 'VISIBLE_TO_ENTERPRISE' }),
        }),
      },
    };
    matchQuery = {
      listStudentMatchedJobs: jest.fn(),
      getStudentJobMatch: jest
        .fn()
        .mockImplementation(async (_userId: string, jobId: string) => makeDetail(jobId)),
    };
    aiConfig = {
      aiChatApiUrl: 'https://gateway.example.com/v1/chat/completions',
      aiChatApiKey: 'test-key',
      aiChatModel: 'deepseek-chat',
      aiChatTimeoutMs: 20000,
    };
    // AiSummaryCache 内存 store，支撑缓存命中用例
    const store = new Map<string, Record<string, unknown>>();
    aiDb = {
      aiSummaryCache: {
        findUnique: jest.fn().mockImplementation(({ where }: any) => {
          const key = `${where.targetType_targetId.targetType}:${where.targetType_targetId.targetId}`;
          return Promise.resolve(store.get(key) ?? null);
        }),
        upsert: jest.fn().mockImplementation(({ where, create, update }: any) => {
          const key = `${where.targetType_targetId.targetType}:${where.targetType_targetId.targetId}`;
          const existing = store.get(key);
          const row = existing ? { ...existing, ...update } : { ...create };
          store.set(key, row);
          return Promise.resolve(row);
        }),
      },
    };
    service = new GuidanceService(
      prisma as never,
      matchQuery as unknown as MatchQueryService,
      new GuidanceAiService(aiDb as never, { get: (key: string) => aiConfig[key] } as never),
    );
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  function mockAiFetch(content: unknown) {
    return jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: `\`\`\`json\n${JSON.stringify(content)}\n\`\`\`` } }],
      }),
    });
  }

  it('AI 网关可用时四个区块来自 AI 结果（source=AI）', async () => {
    global.fetch = mockAiFetch(AI_BLOCKS) as unknown as typeof fetch;

    const result = await service.getGuidance('user-1', 'job-1');

    expect(result.source).toBe('AI');
    expect(result.cached).toBe(false);
    expect(result.matchReason).toEqual(AI_BLOCKS.matchReason);
    expect(result.resumeSuggestions).toEqual(AI_BLOCKS.resumeSuggestions);
    expect(result.applicationPitch).toEqual(AI_BLOCKS.applicationPitch);
    expect(result.interviewPoints).toEqual(AI_BLOCKS.interviewPoints);
    expect(result.match.matchScore).toBe(82);
    expect(result.resume.projectNames).toEqual(['校园招聘平台']);
  });

  it('AI 调用失败时回退规则模板内容（source=RULE_TEMPLATE）', async () => {
    global.fetch = jest
      .fn()
      .mockRejectedValue(new Error('network down')) as unknown as typeof fetch;

    const result = await service.getGuidance('user-1', 'job-1');

    expect(result.source).toBe('RULE_TEMPLATE');
    expect(result.cached).toBe(false);
    expect(result.matchReason.join(' ')).toContain('已覆盖：Java、Spring Boot');
    expect(result.resumeSuggestions.join(' ')).toContain('Redis');
  });

  it('AI 结果缓存命中时直接返回（cached=true），降级不再触发 AI 调用', async () => {
    const fetchSpy = mockAiFetch(AI_BLOCKS);
    global.fetch = fetchSpy as unknown as typeof fetch;

    const first = await service.getGuidance('user-1', 'job-1');
    expect(first.cached).toBe(false);

    // 第二次请求网关故障，但数据快照未变化，应命中缓存
    global.fetch = jest
      .fn()
      .mockRejectedValue(new Error('network down')) as unknown as typeof fetch;
    const second = await service.getGuidance('user-1', 'job-1');

    expect(second.source).toBe('AI');
    expect(second.cached).toBe(true);
    expect(second.matchReason).toEqual(AI_BLOCKS.matchReason);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
