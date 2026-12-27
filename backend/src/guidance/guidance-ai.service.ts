import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../config/app.config';
import { PrismaService } from '../prisma/prisma.service';
import { hashSnapshot, sha256Hex } from '../analytics/analytics-crypto.util';

/**
 * F7-01~03 指导引擎 AI 生成服务（F2-11 求职指导四区块）：
 * - 复用 F11 AiSummaryService 的 OpenAI 兼容调用 + aiChat 网关配置 + 降级策略；
 * - 输入「岗位 + 匹配明细 + 简历上下文」快照 → dataHash 缓存（复用 AiSummaryCache）；
 *   targetId = SHA-256(studentId:jobId)，内容随岗位/简历/匹配明细变化而过期重算；
 * - 未配置网关或调用失败/输出不合法时，回退调用方传入的规则模板结果（source=RULE_TEMPLATE，
 *   行为与 F2-11 原实现完全一致）；仅缓存 AI 成功结果，失败不落库、下次请求可自动重试。
 */

export const AI_TARGET_STUDENT_GUIDANCE = 'STUDENT_GUIDANCE';

/** P15 四个区块的 AI 输出结构（与 GuidanceResponse 中对应字段一一对应） */
export interface GuidanceAiBlocks {
  matchReason: string[];
  resumeSuggestions: string[];
  applicationPitch: string[];
  interviewPoints: string[];
}

export interface GuidanceAiResult extends GuidanceAiBlocks {
  /** AI = 网关生成；RULE_TEMPLATE = 降级规则模板 */
  source: 'AI' | 'RULE_TEMPLATE';
  /** 是否命中缓存 */
  cached: boolean;
}

const BLOCK_KEYS: Array<keyof GuidanceAiBlocks> = [
  'matchReason',
  'resumeSuggestions',
  'applicationPitch',
  'interviewPoints',
];

/** 每个区块最多保留的条数（防止超长输出撑爆响应） */
const MAX_ITEMS_PER_BLOCK = 8;

@Injectable()
export class GuidanceAiService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<AppConfig, true>,
  ) {}

  /**
   * 生成四区块指导内容（带缓存）。
   * ruleTemplate 为规则模板兜底结果：AI 不可用时原样返回，保证行为等同原 F2-11 实现。
   * refresh=true 忽略缓存强制重算（手动重新生成入口）。
   */
  async generate(input: {
    studentId: string;
    jobId: string;
    /** 岗位 + 匹配明细 + 简历上下文快照，仅用于 dataHash 与缓存过期判断 */
    snapshot: unknown;
    prompt: string;
    ruleTemplate: GuidanceAiBlocks;
    refresh?: boolean;
  }): Promise<GuidanceAiResult> {
    const targetId = sha256Hex(`${input.studentId}:${input.jobId}`);
    const dataHash = hashSnapshot(input.snapshot);

    if (!input.refresh) {
      const existing = await this.prisma.aiSummaryCache.findUnique({
        where: { targetType_targetId: { targetType: AI_TARGET_STUDENT_GUIDANCE, targetId } },
      });
      if (existing && existing.source === 'AI' && existing.dataHash === dataHash) {
        const blocks = this.parseBlocks(existing.content);
        if (blocks) {
          return { ...blocks, source: 'AI', cached: true };
        }
      }
    }

    const raw = await this.callAiChat(input.prompt);
    const blocks = raw ? this.parseBlocks(raw) : null;
    if (!blocks) {
      // 未配置网关 / 网络失败 / 输出不合法：回退规则模板，不落库（下次请求可重试）
      return { ...input.ruleTemplate, source: 'RULE_TEMPLATE', cached: false };
    }

    await this.prisma.aiSummaryCache.upsert({
      where: { targetType_targetId: { targetType: AI_TARGET_STUDENT_GUIDANCE, targetId } },
      create: {
        targetType: AI_TARGET_STUDENT_GUIDANCE,
        targetId,
        dataHash,
        content: JSON.stringify(blocks),
        source: 'AI',
        generatedAt: new Date(),
      },
      update: { dataHash, content: JSON.stringify(blocks), source: 'AI', generatedAt: new Date() },
    });

    return { ...blocks, source: 'AI', cached: false };
  }

  /** OpenAI 兼容 chat/completions；未配置网关或调用失败返回 null（降级） */
  private async callAiChat(prompt: string): Promise<string | null> {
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
              {
                role: 'system',
                content:
                  '你是高校就业指导老师，基于学生简历、目标岗位与匹配明细，生成个性化求职指导。' +
                  '只输出 JSON 对象，不要输出任何其他文字。JSON 格式：' +
                  '{"matchReason":["..."],"resumeSuggestions":["..."],"applicationPitch":["..."],"interviewPoints":["..."]}，' +
                  '每个字段为字符串数组，内容使用中文、具体且可执行。',
              },
              { role: 'user', content: prompt },
            ],
            temperature: 0.4,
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

  /**
   * 解析并校验 AI 输出：容忍 markdown 代码块包裹，四个区块均须为非空字符串数组；
   * 任一区块不合法即整体视为失败（返回 null 走规则模板兜底），不做半成品拼接。
   */
  private parseBlocks(raw: string): GuidanceAiBlocks | null {
    const text = raw.replace(/```(?:json)?/gi, '').trim();
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start < 0 || end <= start) return null;

    let parsed: unknown;
    try {
      parsed = JSON.parse(text.slice(start, end + 1));
    } catch {
      return null;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;

    const record = parsed as Record<string, unknown>;
    const blocks: GuidanceAiBlocks = {
      matchReason: [],
      resumeSuggestions: [],
      applicationPitch: [],
      interviewPoints: [],
    };
    for (const key of BLOCK_KEYS) {
      const value = record[key];
      if (!Array.isArray(value)) return null;
      const items = value
        .filter((item): item is string => typeof item === 'string' && !!item.trim())
        .map((item) => item.trim());
      if (!items.length) return null;
      blocks[key] = items.slice(0, MAX_ITEMS_PER_BLOCK);
    }
    return blocks;
  }
}
