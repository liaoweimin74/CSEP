import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import type { AppConfig } from '../config/app.config';
import { PrismaService } from '../prisma/prisma.service';

/**
 * F14 学生 AI 求职助手（F14-01 对话 / F14-02 会话管理 / F14-03 风控限额）：
 * - 对话：学生提问 + 本人画像/知识库检索（岗位库/已发布趋势报告）拼装提示词，
 *   调用 OpenAI 兼容 chat/completions（复用 F11 aiChat 网关配置）；
 *   未配置网关或调用失败时降级为「检索结果 + 使用指引」回复，标注 AI 暂不可用；
 * - 会话：新建/列表/历史消息/删除（彻底删除）；多轮上下文取最近 10 条；
 *   保留 90 天（列表读取时惰性清理超期会话）；新开会话上下文自然清空；
 * - 风控：敏感话题（心理危机/薪资纠纷等）拦截不生成 AI 回复并引导人工渠道；
 *   每日提问上限读 system_configs 'assistant.daily_question_limit'（默认 20）。
 * 仅咨询不执行：提示词明确约束 AI 只给建议与跳转指引，不做任何写操作承诺。
 */

/** 敏感话题关键词（F14-03 拦截：命中不生成 AI 回复） */
const SENSITIVE_KEYWORDS = [
  // 心理危机类 → 引导学校心理咨询
  '自杀',
  '轻生',
  '自残',
  '抑郁',
  '心理危机',
  // 薪资/劳动纠纷类 → 引导就业办/劳动监察
  '欠薪',
  '讨薪',
  '拖欠工资',
  '薪资纠纷',
  '劳动仲裁',
] as const;

/** 敏感话题拦截回复（转人工渠道，不调用 AI） */
export const SENSITIVE_REPLY = [
  '该话题可能涉及心理支持或劳动权益纠纷，AI 助手暂不生成自动回复。',
  '建议寻求人工渠道帮助：',
  '- 心理支持：学校心理咨询中心（预约电话见学生工作处网站）；',
  '- 薪资/劳动纠纷：就业办老师或属地劳动监察部门。',
].join('\n');

/** 会话保留天数（F14-02） */
export const CONVERSATION_RETENTION_DAYS = 90;

/** 每日提问次数默认上限（system_configs 未配置时的兜底值） */
export const DEFAULT_DAILY_QUESTION_LIMIT = 20;

/** 多轮上下文携带的历史消息条数（含当前提问前的最近消息） */
const CONTEXT_MESSAGE_LIMIT = 10;

/** 上下文单条消息最大长度（截断防提示词超长） */
const CONTEXT_MESSAGE_MAX_CHARS = 1500;

export type AssistantSourceType = 'JOB' | 'COURSE' | 'TREND_REPORT';

export interface AssistantSource {
  type: AssistantSourceType;
  id: string;
  title: string;
}

export interface AssistantMessageView {
  id: string;
  role: 'USER' | 'ASSISTANT';
  content: string;
  sources: AssistantSource[];
  createdAt: string;
}

export interface AssistantConversationView {
  id: string;
  title: string;
  lastMessageAt: string;
  createdAt: string;
}

export interface AssistantConversationDetail extends AssistantConversationView {
  messages: AssistantMessageView[];
}

export interface AssistantQuota {
  limit: number;
  used: number;
  remaining: number;
}

/** 发送提问结果：REPLIED=AI 正常回复 / FALLBACK=AI 降级 / BLOCKED=敏感拦截 / LIMIT=超限 */
export type AssistantSendResult = 'REPLIED' | 'FALLBACK' | 'BLOCKED' | 'LIMIT';

export interface AssistantSendMessageResponse {
  conversationId: string;
  conversationTitle: string;
  /** 本次学生提问 */
  userMessage: AssistantMessageView;
  /** AI/拦截回复；超限时为 null（不落库） */
  reply: AssistantMessageView | null;
  result: AssistantSendResult;
  quota: AssistantQuota;
}

/** 知识库检索条目（岗位/趋势报告；课程库待 F13 模型落地后接入） */
interface KnowledgeHit {
  source: AssistantSource;
  brief: string;
}

/** 提问 → 检索关键词：按空白/标点切词，保留长度 ≥ 2 的词元 */
export function extractKeywords(question: string): string[] {
  const tokens = question
    .split(/[\s，。！？、；：,.!?;:()（）\[\]{}"'“”「」]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
  return Array.from(new Set(tokens)).slice(0, 5);
}

function toMessageView(row: {
  id: string;
  role: string;
  content: string;
  sources: unknown;
  createdAt: Date;
}): AssistantMessageView {
  return {
    id: row.id,
    role: row.role === 'USER' ? 'USER' : 'ASSISTANT',
    content: row.content,
    sources: parseSources(row.sources),
    createdAt: row.createdAt.toISOString(),
  };
}

/** sources JSON → 引用来源数组（脏数据容错） */
export function parseSources(value: unknown): AssistantSource[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (item): item is { type: string; id: string; title: string } =>
        !!item &&
        typeof item === 'object' &&
        typeof (item as { type?: unknown }).type === 'string' &&
        typeof (item as { id?: unknown }).id === 'string' &&
        typeof (item as { title?: unknown }).title === 'string',
    )
    .map((item) => ({
      type: (['JOB', 'COURSE', 'TREND_REPORT'] as const).includes(
        item.type as AssistantSourceType,
      )
        ? (item.type as AssistantSourceType)
        : 'JOB',
      id: item.id,
      title: item.title,
    }));
}

@Injectable()
export class AssistantService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<AppConfig, true>,
  ) {}

  // -----------------------------------------------------------------------
  // F14-02 会话管理
  // -----------------------------------------------------------------------

  /** 历史会话列表（最近活跃降序）；读取时惰性清理超过 90 天的会话 */
  async listConversations(userId: string): Promise<AssistantConversationView[]> {
    await this.purgeExpiredConversations();
    const student = await this.requireStudent(userId);
    const rows = await this.prisma.aiConversation.findMany({
      where: { studentId: student.id },
      orderBy: { lastMessageAt: 'desc' },
      take: 50,
    });
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      lastMessageAt: row.lastMessageAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
    }));
  }

  /** 新建会话（新开会话清空上下文） */
  async createConversation(userId: string): Promise<AssistantConversationView> {
    const student = await this.requireStudent(userId);
    const row = await this.prisma.aiConversation.create({
      data: {
        studentId: student.id,
        title: '新对话',
        lastMessageAt: new Date(),
      },
    });
    return {
      id: row.id,
      title: row.title,
      lastMessageAt: row.lastMessageAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
    };
  }

  /** 会话历史消息（回看/继续对话） */
  async getConversation(userId: string, conversationId: string): Promise<AssistantConversationDetail> {
    const conversation = await this.requireOwnedConversation(userId, conversationId);
    const messages = await this.prisma.aiMessage.findMany({
      where: { conversationId: conversation.id },
      orderBy: { createdAt: 'asc' },
    });
    return {
      id: conversation.id,
      title: conversation.title,
      lastMessageAt: conversation.lastMessageAt.toISOString(),
      createdAt: conversation.createdAt.toISOString(),
      messages: messages.map(toMessageView),
    };
  }

  /** 删除会话（级联彻底删除消息，不可逆） */
  async deleteConversation(userId: string, conversationId: string): Promise<void> {
    const conversation = await this.requireOwnedConversation(userId, conversationId);
    await this.prisma.aiConversation.delete({ where: { id: conversation.id } });
  }

  // -----------------------------------------------------------------------
  // F14-03 风控限额
  // -----------------------------------------------------------------------

  /** 今日剩余提问次数（每日上限可配置，默认 20 次/日） */
  async getQuota(userId: string): Promise<AssistantQuota> {
    const limit = await this.dailyLimit();
    const used = await this.usedToday(userId);
    return { limit, used, remaining: Math.max(0, limit - used) };
  }

  // -----------------------------------------------------------------------
  // F14-01 AI 对话
  // -----------------------------------------------------------------------

  /** 发送提问：限额 → 敏感拦截 → 多轮上下文 + 知识库 → AI 调用（失败降级） */
  async sendMessage(
    userId: string,
    conversationId: string,
    question: string,
  ): Promise<AssistantSendMessageResponse> {
    const trimmed = question.trim();
    const conversation = await this.requireOwnedConversation(userId, conversationId);

    // F14-03 每日限额（超限友好提示，次日再用；不落库）
    const limit = await this.dailyLimit();
    const used = await this.usedToday(userId);
    const quota: AssistantQuota = { limit, used, remaining: Math.max(0, limit - used) };
    if (used >= limit) {
      return {
        conversationId: conversation.id,
        conversationTitle: conversation.title,
        userMessage: transientUserMessage(trimmed),
        reply: null,
        result: 'LIMIT',
        quota,
      };
    }

    // 多轮上下文（当前提问之前的历史消息，旧 → 新）
    const history = await this.buildHistory(conversation.id);

    const userMessage = await this.persistUserMessage(conversation.id, trimmed);
    await this.touchConversation(conversation.id);

    // F14-03 敏感话题拦截：不生成 AI 回复，引导人工渠道
    if (this.isSensitive(trimmed)) {
      const reply = await this.persistAssistantMessage(conversation.id, SENSITIVE_REPLY, []);
      return {
        conversationId: conversation.id,
        conversationTitle: conversation.title,
        userMessage,
        reply,
        result: 'BLOCKED',
        quota: { ...quota, used: used + 1, remaining: Math.max(0, limit - used - 1) },
      };
    }

    // 知识库检索（岗位库 + 已发布趋势报告；与 AI 可用性无关，降级时同样返回）
    const knowledge = await this.retrieveKnowledge(trimmed);
    const aiContent = await this.callAiChat(buildPrompt(trimmed, knowledge), history, trimmed);

    const content =
      aiContent ??
      [
        '（AI 服务暂不可用，以下为平台知识库检索结果与使用指引。）',
        formatKnowledge(knowledge),
        '提示：仅咨询与建议，投递、修改简历等操作请前往对应页面自行完成。',
      ].join('\n');

    const reply = await this.persistAssistantMessage(
      conversation.id,
      content,
      knowledge.map((hit) => hit.source),
    );

    return {
      conversationId: conversation.id,
      conversationTitle: conversation.title,
      userMessage,
      reply,
      result: aiContent ? 'REPLIED' : 'FALLBACK',
      quota: { ...quota, used: used + 1, remaining: Math.max(0, limit - used - 1) },
    };
  }

  // -----------------------------------------------------------------------
  // 内部实现
  // -----------------------------------------------------------------------

  private async requireStudent(userId: string) {
    const student = await this.prisma.student.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (!student) {
      throw new NotFoundException('学生资料不存在');
    }
    return student;
  }

  /** 会话归属校验（跨学生数据隔离：非本人会话按不存在处理） */
  private async requireOwnedConversation(userId: string, conversationId: string) {
    const student = await this.requireStudent(userId);
    const conversation = await this.prisma.aiConversation.findUnique({
      where: { id: conversationId },
    });
    if (!conversation || conversation.studentId !== student.id) {
      throw new NotFoundException('会话不存在或已删除');
    }
    return conversation;
  }

  /** 保留期清理：lastMessageAt 超过 90 天的会话连同消息彻底删除 */
  private async purgeExpiredConversations(): Promise<void> {
    const expireBefore = new Date(Date.now() - CONVERSATION_RETENTION_DAYS * 24 * 60 * 60 * 1000);
    await this.prisma.aiConversation
      .deleteMany({ where: { lastMessageAt: { lt: expireBefore } } })
      .catch(() => undefined);
  }

  /** 每日提问上限：system_configs 'assistant.daily_question_limit'，未配置回退 20 */
  private async dailyLimit(): Promise<number> {
    const config = await this.prisma.systemConfig
      .findUnique({ where: { key: 'assistant.daily_question_limit' } })
      .catch(() => null);
    const raw: unknown = config?.value;
    const candidate =
      typeof raw === 'number' ? raw : (raw as { value?: unknown } | null | undefined)?.value;
    const parsed = Number(candidate);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : DEFAULT_DAILY_QUESTION_LIMIT;
  }

  /** 今日已提问次数（当日 0 点起，本人全部会话中的 USER 消息） */
  private async usedToday(userId: string): Promise<number> {
    const student = await this.requireStudent(userId);
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    return this.prisma.aiMessage.count({
      where: {
        role: 'USER',
        createdAt: { gte: startOfDay },
        conversation: { studentId: student.id },
      },
    });
  }

  private isSensitive(question: string): boolean {
    return SENSITIVE_KEYWORDS.some((keyword) => question.includes(keyword));
  }

  private async persistUserMessage(conversationId: string, content: string): Promise<AssistantMessageView> {
    const row = await this.prisma.aiMessage.create({
      data: { conversationId, role: 'USER', content },
    });
    return toMessageView(row);
  }

  private async persistAssistantMessage(
    conversationId: string,
    content: string,
    sources: AssistantSource[],
  ): Promise<AssistantMessageView> {
    const row = await this.prisma.aiMessage.create({
      data: {
        conversationId,
        role: 'ASSISTANT',
        content,
        sources: sources as unknown as Prisma.InputJsonValue,
      },
    });
    return toMessageView(row);
  }

  private async touchConversation(conversationId: string): Promise<void> {
    await this.prisma.aiConversation.update({
      where: { id: conversationId },
      data: { lastMessageAt: new Date() },
    });
  }

  /** 多轮上下文：取当前提问前的最近 N 条消息（旧 → 新） */
  private async buildHistory(conversationId: string) {
    const rows = await this.prisma.aiMessage.findMany({
      where: { conversationId },
      orderBy: { createdAt: 'desc' },
      take: CONTEXT_MESSAGE_LIMIT,
    });
    return rows
      .reverse()
      .map((row) => ({
        role: row.role === 'USER' ? ('user' as const) : ('assistant' as const),
        content: truncate(row.content, CONTEXT_MESSAGE_MAX_CHARS),
      }));
  }

  /** 知识库检索：岗位库（已发布）+ 已发布趋势报告按关键词命中 */
  private async retrieveKnowledge(question: string): Promise<KnowledgeHit[]> {
    const keywords = extractKeywords(question);
    if (keywords.length === 0) return [];
    const jobWhere = keywords.map((keyword) => ({
      OR: [{ title: { contains: keyword } }, { companyName: { contains: keyword } }],
    }));
    const [jobs, reports] = await Promise.all([
      this.prisma.job
        .findMany({
          where: { status: 'PUBLISHED', OR: jobWhere },
          orderBy: { publishedAt: 'desc' },
          take: 5,
          select: { id: true, title: true, companyName: true, city: true, salaryMin: true, salaryMax: true },
        })
        .catch(() => []),
      this.prisma.trendReport
        .findMany({
          where: { status: 'PUBLISHED', OR: keywords.map((keyword) => ({ title: { contains: keyword } })) },
          orderBy: { publishedAt: 'desc' },
          take: 3,
          select: { id: true, title: true, graduationYear: true },
        })
        .catch(() => []),
    ]);

    const hits: KnowledgeHit[] = [];
    for (const job of jobs) {
      hits.push({
        source: { type: 'JOB', id: job.id, title: job.title },
        brief: `岗位「${job.title}」｜${job.companyName}｜${job.city ?? '地点未填'}｜薪资 ${
          job.salaryMin ?? '?'
        }-${job.salaryMax ?? '?'} 元/月`,
      });
    }
    for (const report of reports) {
      hits.push({
        source: { type: 'TREND_REPORT', id: report.id, title: report.title },
        brief: `趋势报告「${report.title}」（${report.graduationYear} 届）`,
      });
    }
    return hits;
  }

  /**
   * OpenAI 兼容 chat/completions（复用 F11 网关配置 aiChatApiUrl/Key/Model）；
   * messages = system 提示词 + 历史上下文 + 当前提问；
   * 未配置网关或调用失败返回 null（调用方降级）。
   */
  private async callAiChat(
    systemPrompt: string,
    history: Array<{ role: 'user' | 'assistant'; content: string }>,
    question: string,
  ): Promise<string | null> {
    const apiUrl = this.config.get('aiChatApiUrl', { infer: true });
    const apiKey = this.config.get('aiChatApiKey', { infer: true });
    const model = this.config.get('aiChatModel', { infer: true });
    const timeoutMs = this.config.get('aiChatTimeoutMs', { infer: true });
    if (!apiUrl || !apiKey) {
      return null;
    }
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetch(apiUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({
            model,
            messages: [
              { role: 'system', content: systemPrompt },
              ...history,
              { role: 'user', content: question },
            ],
            temperature: 0.5,
          }),
          signal: controller.signal,
        });
        if (!res.ok) return null;
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const content = data.choices?.[0]?.message?.content?.trim();
        return content && content.length > 0 ? content : null;
      } finally {
        clearTimeout(timer);
      }
    } catch {
      // 网络/超时/解析失败统一降级
      return null;
    }
  }
}

// ---------------------------------------------------------------------------
// 提示词与检索结果组装（纯函数，便于单测）
// ---------------------------------------------------------------------------

function truncate(text: string, maxChars: number): string {
  return text.length > maxChars ? `${text.slice(0, maxChars)}…` : text;
}

/** 超限提示用的临时提问视图（不落库，前端仅展示） */
function transientUserMessage(content: string): AssistantMessageView {
  return { id: '', role: 'USER', content, sources: [], createdAt: new Date().toISOString() };
}

/** 检索结果 → 编号清单（提示词与降级文案共用） */
export function formatKnowledge(hits: KnowledgeHit[]): string {
  if (hits.length === 0) {
    return '未检索到直接相关的岗位或趋势报告。';
  }
  return hits.map((hit, index) => `[${index + 1}] ${hit.brief}`).join('\n');
}

/** 系统提示词：角色边界（仅咨询不执行）+ 知识库编号来源（要求引用标注） */
export function buildPrompt(question: string, hits: KnowledgeHit[]): string {
  return [
    '你是高校学生就业平台的 AI 就业助手，面向学生提供求职咨询与建议。',
    '能力边界：仅咨询与建议，不执行任何写操作（投递、修改简历等引导学生自行操作并给出页面跳转指引）；不承诺录用结果。',
    '引用来源时使用编号标注（如 [1]），编号对应下方检索结果。',
    '',
    '检索结果：',
    formatKnowledge(hits),
    '',
    `学生提问：${question}`,
  ].join('\n');
}
