import { NotFoundException } from '@nestjs/common';
import {
  AssistantService,
  CONVERSATION_RETENTION_DAYS,
  DEFAULT_DAILY_QUESTION_LIMIT,
  SENSITIVE_REPLY,
  buildPrompt,
  extractKeywords,
  formatKnowledge,
  parseSources,
} from './assistant.service';

type AnyDb = Record<string, any>;

interface ConversationRow {
  id: string;
  studentId: string;
  title: string;
  lastMessageAt: Date;
  createdAt: Date;
}

interface MessageRow {
  id: string;
  conversationId: string;
  role: 'USER' | 'ASSISTANT';
  content: string;
  sources: unknown;
  createdAt: Date;
}

function makeDb(options: { student?: { id: string }; jobs?: unknown[]; reports?: unknown[] } = {}) {
  const conversations: ConversationRow[] = [];
  const messages: MessageRow[] = [];
  let convSeq = 0;
  let msgSeq = 0;

  const student = options.student ?? { id: 'student-1' };

  return {
    student: {
      findUnique: jest.fn().mockImplementation(({ where }: any) =>
        // 仅 user-1 存在学生资料（隔离测试用 user-2）
        where.userId === 'user-1' ? student : null,
      ),
    },
    systemConfig: {
      findUnique: jest.fn().mockResolvedValue(null),
    },
    aiConversation: {
      deleteMany: jest.fn().mockImplementation(({ where }: any) => {
        const before = where.lastMessageAt.lt as Date;
        for (let i = conversations.length - 1; i >= 0; i -= 1) {
          if (conversations[i].lastMessageAt < before) {
            const id = conversations[i].id;
            for (let j = messages.length - 1; j >= 0; j -= 1) {
              if (messages[j].conversationId === id) messages.splice(j, 1);
            }
            conversations.splice(i, 1);
          }
        }
        return Promise.resolve({ count: 0 });
      }),
      create: jest.fn().mockImplementation(({ data }: any) => {
        convSeq += 1;
        const row: ConversationRow = {
          id: `conv-${convSeq}`,
          studentId: data.studentId,
          title: data.title,
          lastMessageAt: data.lastMessageAt,
          createdAt: new Date(),
        };
        conversations.push(row);
        return Promise.resolve(row);
      }),
      findMany: jest.fn().mockImplementation(() =>
        Promise.resolve([...conversations].sort((a, b) => b.lastMessageAt.getTime() - a.lastMessageAt.getTime())),
      ),
      findUnique: jest.fn().mockImplementation(({ where }: any) =>
        Promise.resolve(conversations.find((c) => c.id === where.id) ?? null),
      ),
      update: jest.fn().mockImplementation(({ where, data }: any) => {
        const row = conversations.find((c) => c.id === where.id);
        if (row) row.lastMessageAt = data.lastMessageAt;
        return Promise.resolve(row);
      }),
      delete: jest.fn().mockImplementation(({ where }: any) => {
        const index = conversations.findIndex((c) => c.id === where.id);
        if (index >= 0) {
          const id = where.id;
          for (let j = messages.length - 1; j >= 0; j -= 1) {
            if (messages[j].conversationId === id) messages.splice(j, 1);
          }
          conversations.splice(index, 1);
        }
        return Promise.resolve(null);
      }),
    },
    aiMessage: {
      create: jest.fn().mockImplementation(({ data }: any) => {
        msgSeq += 1;
        const row: MessageRow = {
          id: `msg-${msgSeq}`,
          conversationId: data.conversationId,
          role: data.role,
          content: data.content,
          sources: data.sources ?? null,
          createdAt: new Date(),
        };
        messages.push(row);
        return Promise.resolve(row);
      }),
      findMany: jest.fn().mockImplementation(({ where, orderBy, take }: any) => {
        let rows = messages.filter((m) => !where?.conversationId || m.conversationId === where.conversationId);
        if (where?.conversationId) rows = rows.filter((m) => m.conversationId === where.conversationId);
        rows = [...rows].sort((a, b) =>
          orderBy?.createdAt === 'desc' ? b.createdAt.getTime() - a.createdAt.getTime() : a.createdAt.getTime() - b.createdAt.getTime(),
        );
        return Promise.resolve(typeof take === 'number' ? rows.slice(0, take) : rows);
      }),
      count: jest.fn().mockImplementation(({ where }: any) => {
        const startOfDay = where.createdAt.gte as Date;
        const matched = messages.filter((m) => {
          const conv = conversations.find((c) => c.id === m.conversationId);
          return (
            m.role === 'USER' &&
            m.createdAt >= startOfDay &&
            !!conv &&
            conv.studentId === student.id
          );
        });
        return Promise.resolve(matched.length);
      }),
    },
    job: {
      findMany: jest.fn().mockResolvedValue(options.jobs ?? []),
    },
    trendReport: {
      findMany: jest.fn().mockResolvedValue(options.reports ?? []),
    },
    _conversations: conversations,
    _messages: messages,
  } as unknown as AnyDb;
}

function makeService(db: AnyDb, config: Record<string, unknown> = {}) {
  const configService = {
    get: (key: string) => config[key],
  };
  return new AssistantService(db as never, configService as never);
}

/** fetch stub 辅助（@types/jest 29 无 stubGlobal 类型） */
const originalFetch = global.fetch;
function stubFetch(mock: jest.Mock): void {
  global.fetch = mock as unknown as typeof global.fetch;
}
function restoreFetch(): void {
  global.fetch = originalFetch;
}

const AI_CONFIG = {
  aiChatApiUrl: 'https://ai.example.com/v1/chat/completions',
  aiChatApiKey: 'test-key',
  aiChatModel: 'deepseek-chat',
  aiChatTimeoutMs: 1000,
};

async function seedConversation(db: AnyDb, userId = 'user-1'): Promise<string> {
  const service = makeService(db, AI_CONFIG);
  const conversation = await service.createConversation(userId);
  return conversation.id;
}

describe('F14-02 会话管理（AssistantService 会话部分）', () => {
  it('新建/列表/回看会话，新开会话上下文为空', async () => {
    const db = makeDb();
    const service = makeService(db, AI_CONFIG);
    const created = await service.createConversation('user-1');
    expect(created.title).toBe('新对话');

    const detail = await service.getConversation('user-1', created.id);
    expect(detail.messages).toHaveLength(0);

    const list = await service.listConversations('user-1');
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe(created.id);
  });

  it('跨学生数据隔离：他人会话按不存在处理（404）', async () => {
    const db = makeDb();
    const conversationId = await seedConversation(db, 'user-1');
    const service = makeService(db, AI_CONFIG);

    await expect(service.getConversation('user-2', conversationId)).rejects.toThrow(NotFoundException);
    await expect(service.deleteConversation('user-2', conversationId)).rejects.toThrow(NotFoundException);
  });

  it('删除会话级联彻底删除消息', async () => {
    const db = makeDb();
    const conversationId = await seedConversation(db);
    const service = makeService(db, AI_CONFIG);
    await service.sendMessage('user-1', conversationId, '帮我推荐岗位');

    const before = (db._messages as MessageRow[]).length;
    expect(before).toBeGreaterThan(0);

    await service.deleteConversation('user-1', conversationId);
    expect(db._messages as MessageRow[]).toHaveLength(0);
    expect(db._conversations as ConversationRow[]).toHaveLength(0);
  });

  it('保留 90 天：列表读取时清理超期会话', async () => {
    const db = makeDb();
    const staleDate = new Date(Date.now() - (CONVERSATION_RETENTION_DAYS + 1) * 24 * 60 * 60 * 1000);
    (db._conversations as ConversationRow[]).push({
      id: 'conv-stale',
      studentId: 'student-1',
      title: '过期会话',
      lastMessageAt: staleDate,
      createdAt: staleDate,
    });

    const service = makeService(db, AI_CONFIG);
    await service.listConversations('user-1');

    expect(db.aiConversation.deleteMany).toHaveBeenCalled();
    expect((db._conversations as ConversationRow[])).toHaveLength(0);
  });
});

describe('F14-03 风控限额（AssistantService）', () => {
  it('每日默认上限 20 次，未用完时 remaining 正确', async () => {
    const db = makeDb();
    const service = makeService(db, AI_CONFIG);
    const quota = await service.getQuota('user-1');
    expect(quota).toEqual({ limit: DEFAULT_DAILY_QUESTION_LIMIT, used: 0, remaining: DEFAULT_DAILY_QUESTION_LIMIT });
  });

  it('system_configs 可配置每日上限（支持 {value:n} 包装）', async () => {
    const db = makeDb();
    (db.systemConfig.findUnique as jest.Mock).mockResolvedValue({ value: { value: 5 } });
    const service = makeService(db, AI_CONFIG);
    const quota = await service.getQuota('user-1');
    expect(quota.limit).toBe(5);
    expect(quota.remaining).toBe(5);
  });

  it('超限后返回 LIMIT，不落库（reply=null）', async () => {
    const db = makeDb();
    (db.systemConfig.findUnique as jest.Mock).mockResolvedValue({ value: 1 });
    const conversationId = await seedConversation(db);
    const service = makeService(db, AI_CONFIG);

    const first = await service.sendMessage('user-1', conversationId, '第一个问题');
    expect(first.result).not.toBe('LIMIT');

    const second = await service.sendMessage('user-1', conversationId, '第二个问题');
    expect(second.result).toBe('LIMIT');
    expect(second.reply).toBeNull();
    expect(second.quota.remaining).toBe(0);
    // 仅第一次调用落库（1 提问 + 1 回复）
    expect((db._messages as MessageRow[]).filter((m) => m.conversationId === conversationId)).toHaveLength(2);
  });

  it('敏感话题拦截：不调用 AI，引导人工渠道', async () => {
    const db = makeDb();
    const fetchSpy = jest.fn();
    stubFetch(fetchSpy);
    const conversationId = await seedConversation(db);
    const service = makeService(db, AI_CONFIG);

    const result = await service.sendMessage('user-1', conversationId, '实习被欠薪了怎么办，我很抑郁');

    expect(result.result).toBe('BLOCKED');
    expect(result.reply?.content).toBe(SENSITIVE_REPLY);
    expect(fetchSpy).not.toHaveBeenCalled();
    restoreFetch();
  });
});

describe('F14-01 AI 对话（AssistantService 对话部分）', () => {
  it('未配置 AI 网关时降级：回复标注「AI 服务暂不可用」并附知识库检索结果', async () => {
    const db = makeDb({
      jobs: [{ id: 'job-1', title: 'Java 后端开发', companyName: '示例科技', city: '北京', salaryMin: 15000, salaryMax: 25000 }],
      reports: [],
    });
    const conversationId = await seedConversation(db);
    const service = makeService(db, { aiChatApiUrl: '', aiChatApiKey: '' });

    const result = await service.sendMessage('user-1', conversationId, 'Java 后端岗位有哪些');

    expect(result.result).toBe('FALLBACK');
    expect(result.reply?.content).toContain('AI 服务暂不可用');
    expect(result.reply?.content).toContain('Java 后端开发');
    expect(result.reply?.sources).toEqual([{ type: 'JOB', id: 'job-1', title: 'Java 后端开发' }]);
  });

  it('AI 网关调用成功：多轮上下文携带历史消息，回复与来源落库', async () => {
    const db = makeDb({
      jobs: [{ id: 'job-1', title: '前端开发工程师', companyName: '示例网络', city: '上海', salaryMin: 12000, salaryMax: 20000 }],
    });
    const conversationId = await seedConversation(db);
    // 预置一轮历史（追问上下文）
    (db._messages as MessageRow[]).push(
      { id: 'm-1', conversationId, role: 'USER', content: '前端岗位前景如何', sources: null, createdAt: new Date(Date.now() - 60000) },
      { id: 'm-2', conversationId, role: 'ASSISTANT', content: '前端需求稳定', sources: null, createdAt: new Date(Date.now() - 30000) },
    );

    const fetchSpy = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ choices: [{ message: { content: '推荐 [1] 前端开发工程师' } }] }),
    });
    stubFetch(fetchSpy);
    const service = makeService(db, AI_CONFIG);

    const result = await service.sendMessage('user-1', conversationId, '前端开发岗位有哪些');

    expect(result.result).toBe('REPLIED');
    expect(result.reply?.content).toBe('推荐 [1] 前端开发工程师');
    expect(result.reply?.sources).toHaveLength(1);
    // 当日已用 = 预置历史 1 条提问 + 本次提问
    expect(result.quota.used).toBe(2);

    // 上下文：system + 最近 2 条历史 + 当前提问 = 4 条 messages
    const body = JSON.parse(fetchSpy.mock.calls[0][1].body);
    expect(body.messages).toHaveLength(4);
    expect(body.messages[0].role).toBe('system');
    expect(body.messages[1].content).toBe('前端岗位前景如何');
    expect(body.messages[3].content).toBe('前端开发岗位有哪些');
    restoreFetch();
  });

  it('AI 网关调用失败（网络异常）时降级为 FALLBACK', async () => {
    const db = makeDb();
    const conversationId = await seedConversation(db);
    stubFetch(jest.fn().mockRejectedValue(new Error('network down')));
    const service = makeService(db, AI_CONFIG);

    const result = await service.sendMessage('user-1', conversationId, '简历建议');
    expect(result.result).toBe('FALLBACK');
    restoreFetch();
  });

  it('AI 回复为空（choices 空）时降级为 FALLBACK', async () => {
    const db = makeDb();
    const conversationId = await seedConversation(db);
    stubFetch(jest.fn().mockResolvedValue({ ok: true, json: async () => ({ choices: [] }) }));
    const service = makeService(db, AI_CONFIG);

    const result = await service.sendMessage('user-1', conversationId, '简历建议');
    expect(result.result).toBe('FALLBACK');
    restoreFetch();
  });
});

describe('F14 纯函数（extractKeywords / formatKnowledge / parseSources / buildPrompt）', () => {
  it('extractKeywords 按空白与标点切词并去重', () => {
    expect(extractKeywords('Java 后端，岗位推荐！后端')).toEqual(['Java', '后端', '岗位推荐']);
    expect(extractKeywords('？？')).toEqual([]);
  });

  it('formatKnowledge 编号列出检索结果；无命中时给出说明', () => {
    const hits = [
      { source: { type: 'JOB' as const, id: 'j1', title: '岗位A' }, brief: '岗位A｜示例公司' },
      { source: { type: 'TREND_REPORT' as const, id: 'r1', title: '报告A' }, brief: '报告A（2025 届）' },
    ];
    expect(formatKnowledge(hits)).toBe('[1] 岗位A｜示例公司\n[2] 报告A（2025 届）');
    expect(formatKnowledge([])).toContain('未检索到');
  });

  it('parseSources 对脏数据容错', () => {
    expect(parseSources([{ type: 'JOB', id: 'j1', title: '岗位A' }, 'bad', { type: 'X', id: 2 }])).toEqual([
      { type: 'JOB', id: 'j1', title: '岗位A' },
    ]);
    expect(parseSources(null)).toEqual([]);
  });

  it('buildPrompt 包含能力边界与编号来源', () => {
    const prompt = buildPrompt('推荐课程', []);
    expect(prompt).toContain('仅咨询与建议');
    expect(prompt).toContain('推荐课程');
    expect(prompt).toContain('未检索到');
  });
});
