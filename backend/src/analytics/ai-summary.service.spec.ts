import { AiSummaryService } from './ai-summary.service';

type AnyDb = Record<string, any>;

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

function makeService(db: AnyDb, config: Record<string, unknown> = {}) {
  const configService = {
    get: (key: string) => config[key],
  };
  return new AiSummaryService(db as never, configService as never);
}

const BASE_INPUT = {
  targetType: 'STUDENT_PROFILE',
  targetId: 'student-1',
  prompt: '请生成画像摘要',
  stats: { funnel: { submitted: 5 }, skillCount: 3 },
  fallbackTitle: '张三 的画像',
};

describe('F11-10/11 AI 摘要服务（AiSummaryService）', () => {
  it('未配置 AI 网关时降级为纯统计说明（标注「AI 摘要暂不可用」）并缓存', async () => {
    const db = makeDb();
    const service = makeService(db, { aiChatApiUrl: '', aiChatApiKey: '' });

    const result = await service.getSummary(BASE_INPUT);
    expect(result.source).toBe('STATISTICS_FALLBACK');
    expect(result.content).toContain('AI 摘要暂不可用');
    expect(result.cached).toBe(false);

    // 第二次读取命中缓存
    const again = await service.getSummary(BASE_INPUT);
    expect(again.cached).toBe(true);
    expect(again.content).toBe(result.content);
  });

  it('数据重大变化（dataHash 变化）后过期重算', async () => {
    const db = makeDb();
    const service = makeService(db, {});

    const first = await service.getSummary(BASE_INPUT);
    const changed = await service.getSummary({
      ...BASE_INPUT,
      stats: { funnel: { submitted: 12 }, skillCount: 5 },
    });

    expect(first.cached).toBe(false);
    expect(changed.cached).toBe(false);
    expect(db.aiSummaryCache.upsert).toHaveBeenCalledTimes(2);
  });

  it('refresh=true 忽略缓存强制重算（手动重试入口）', async () => {
    const db = makeDb();
    const service = makeService(db, {});

    const first = await service.getSummary(BASE_INPUT);
    const refreshed = await service.getSummary({ ...BASE_INPUT, refresh: true });

    expect(first.source).toBe('STATISTICS_FALLBACK');
    expect(refreshed.cached).toBe(false);
    expect(db.aiSummaryCache.upsert).toHaveBeenCalledTimes(2);
  });

  it('降级文案包含统计要点（总人数/就业率/行业分布）', async () => {
    const db = makeDb();
    const service = makeService(db, {});

    const result = await service.getSummary({
      ...BASE_INPUT,
      stats: {
        total: 120,
        employmentRate: 91.5,
        furtherStudyRate: 6.2,
        industryDistribution: [
          { name: '软件和信息技术服务业', count: 45 },
          { name: '金融业', count: 20 },
        ],
        regionDistribution: [{ region: '华东', count: 60 }],
      },
    });

    expect(result.content).toContain('总人数 120');
    expect(result.content).toContain('就业率 91.5%');
    expect(result.content).toContain('软件和信息技术服务业(45)');
    expect(result.content).toContain('华东(60)');
  });
});
