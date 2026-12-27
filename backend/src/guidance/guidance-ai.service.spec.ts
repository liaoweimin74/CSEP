import { GuidanceAiService, AI_TARGET_STUDENT_GUIDANCE } from './guidance-ai.service';

type AnyDb = Record<string, any>;

/** 模拟 AiSummaryCache 表：findUnique 读 / upsert 写同一 store */
function makeDb() {
  const store = new Map<string, Record<string, unknown>>();
  return {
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
    _store: store,
  } as unknown as AnyDb;
}

function makeService(db: AnyDb, config: Record<string, unknown>) {
  const configService = { get: (key: string) => config[key] };
  return new GuidanceAiService(db as never, configService as never);
}

const AI_CONFIG = {
  aiChatApiUrl: 'https://gateway.example.com/v1/chat/completions',
  aiChatApiKey: 'test-key',
  aiChatModel: 'deepseek-chat',
  aiChatTimeoutMs: 20000,
};

const RULE_TEMPLATE = {
  matchReason: ['规则模板：技能匹配度 90/100。'],
  resumeSuggestions: ['规则模板：补充 Redis 经历。'],
  applicationPitch: ['规则模板：您好，我是张明。'],
  interviewPoints: ['规则模板：准备 Redis 学习计划。'],
};

const BASE_INPUT = {
  studentId: 'student-1',
  jobId: 'job-1',
  snapshot: { job: { id: 'job-1', title: 'Java开发工程师' }, matchScore: 82 },
  prompt: '请生成求职指导',
  ruleTemplate: RULE_TEMPLATE,
};

const AI_BLOCKS = {
  matchReason: ['AI：技能与岗位高度契合。'],
  resumeSuggestions: ['AI：建议补充 Redis 实战经历。'],
  applicationPitch: ['AI：您好，我非常适合这个岗位。'],
  interviewPoints: ['AI：重点准备高并发场景问答。'],
};

function aiResponse(blocks: unknown = AI_BLOCKS) {
  return {
    ok: true,
    json: async () => ({
      choices: [{ message: { content: `\`\`\`json\n${JSON.stringify(blocks)}\n\`\`\`` } }],
    }),
  };
}

describe('F7-01~03 指导引擎 AI 生成服务（GuidanceAiService）', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('未配置 aiChat 网关时回退规则模板，不发起请求也不写缓存', async () => {
    const db = makeDb();
    const service = makeService(db, { aiChatApiUrl: '', aiChatApiKey: '' });
    const fetchSpy = jest.fn();
    global.fetch = fetchSpy as unknown as typeof fetch;

    const result = await service.generate(BASE_INPUT);

    expect(result.source).toBe('RULE_TEMPLATE');
    expect(result.cached).toBe(false);
    expect(result).toMatchObject(RULE_TEMPLATE);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(db.aiSummaryCache.upsert).not.toHaveBeenCalled();
  });

  it('AI 生成成功时返回四区块结果并落库缓存', async () => {
    const db = makeDb();
    const service = makeService(db, AI_CONFIG);
    global.fetch = jest.fn().mockResolvedValue(aiResponse()) as unknown as typeof fetch;

    const result = await service.generate(BASE_INPUT);

    expect(result.source).toBe('AI');
    expect(result.cached).toBe(false);
    expect(result.matchReason).toEqual(AI_BLOCKS.matchReason);
    expect(result.interviewPoints).toEqual(AI_BLOCKS.interviewPoints);
    expect(db.aiSummaryCache.upsert).toHaveBeenCalledTimes(1);
    expect(db.aiSummaryCache.upsert.mock.calls[0][0].where.targetType_targetId).toEqual({
      targetType: AI_TARGET_STUDENT_GUIDANCE,
      targetId: expect.any(String),
    });
    expect(db.aiSummaryCache.upsert.mock.calls[0][0].update.source).toBe('AI');
  });

  it('同一数据快照命中缓存直接返回，不再调用 AI', async () => {
    const db = makeDb();
    const service = makeService(db, AI_CONFIG);
    const fetchSpy = jest.fn().mockResolvedValue(aiResponse());
    global.fetch = fetchSpy as unknown as typeof fetch;

    const first = await service.generate(BASE_INPUT);
    const second = await service.generate(BASE_INPUT);

    expect(first.cached).toBe(false);
    expect(second.cached).toBe(true);
    expect(second).toMatchObject(AI_BLOCKS);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(db.aiSummaryCache.upsert).toHaveBeenCalledTimes(1);
  });

  it('数据快照变化（dataHash 不一致）后过期重算', async () => {
    const db = makeDb();
    const service = makeService(db, AI_CONFIG);
    const fetchSpy = jest.fn().mockResolvedValue(aiResponse());
    global.fetch = fetchSpy as unknown as typeof fetch;

    await service.generate(BASE_INPUT);
    await service.generate({
      ...BASE_INPUT,
      snapshot: { job: { id: 'job-1', title: '平台开发工程师' }, matchScore: 61 },
    });

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(db.aiSummaryCache.upsert).toHaveBeenCalledTimes(2);
  });

  it('refresh=true 忽略缓存强制重算', async () => {
    const db = makeDb();
    const service = makeService(db, AI_CONFIG);
    const fetchSpy = jest.fn().mockResolvedValue(aiResponse());
    global.fetch = fetchSpy as unknown as typeof fetch;

    await service.generate(BASE_INPUT);
    const refreshed = await service.generate({ ...BASE_INPUT, refresh: true });

    expect(refreshed.cached).toBe(false);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('AI 输出不合法（缺区块/非数组）时整体降级规则模板，不落库', async () => {
    const db = makeDb();
    const service = makeService(db, AI_CONFIG);
    const fetchMock = jest
      .fn()
      .mockResolvedValue(aiResponse({ matchReason: ['只有区块一'], source: '忽略' }));
    global.fetch = fetchMock as unknown as typeof fetch;

    const result = await service.generate(BASE_INPUT);

    expect(result.source).toBe('RULE_TEMPLATE');
    expect(result).toMatchObject(RULE_TEMPLATE);
    expect(db.aiSummaryCache.upsert).not.toHaveBeenCalled();
  });

  it('AI 返回纯文本（无法解析出 JSON）时降级规则模板', async () => {
    const db = makeDb();
    const service = makeService(db, AI_CONFIG);
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ choices: [{ message: { content: '抱歉，我无法完成该任务。' } }] }),
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const result = await service.generate(BASE_INPUT);

    expect(result.source).toBe('RULE_TEMPLATE');
    expect(db.aiSummaryCache.upsert).not.toHaveBeenCalled();
  });

  it('网关调用失败（网络异常/HTTP 错误）时降级规则模板，下次请求可自动重试', async () => {
    const db = makeDb();
    const service = makeService(db, AI_CONFIG);
    global.fetch = jest
      .fn()
      .mockRejectedValue(new Error('network down')) as unknown as typeof fetch;

    const failed = await service.generate(BASE_INPUT);
    expect(failed.source).toBe('RULE_TEMPLATE');
    expect(db.aiSummaryCache.upsert).not.toHaveBeenCalled();

    // 失败结果不缓存：恢复网关后下一次请求即可拿到 AI 结果
    global.fetch = jest.fn().mockResolvedValue(aiResponse()) as unknown as typeof fetch;
    const retried = await service.generate(BASE_INPUT);
    expect(retried.source).toBe('AI');
  });
});
