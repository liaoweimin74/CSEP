import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../config/app.config';
import { PrismaService } from '../prisma/prisma.service';
import { hashSnapshot } from './analytics-crypto.util';

/**
 * F11-08/10/11 AI 摘要服务（复用 F7/T19 网关配置与降级策略）：
 * - 输入统计数据快照 → dataHash 缓存（AiSummaryCache）；
 * - 命中缓存且 dataHash 一致直接返回（首次生成+缓存）；
 * - dataHash 不一致（数据重大变化）过期重算；
 * - 未配置网关或调用失败降级为纯统计说明（source=STATISTICS_FALLBACK，可手动重试）。
 */

export const AI_TARGET_TREND_REPORT = 'TREND_REPORT';
export const AI_TARGET_STUDENT_PROFILE = 'STUDENT_PROFILE';
export const AI_TARGET_ENTERPRISE_PROFILE = 'ENTERPRISE_PROFILE';

export interface AiSummaryResult {
  content: string;
  /** AI = 网关生成；STATISTICS_FALLBACK = 降级纯统计 */
  source: 'AI' | 'STATISTICS_FALLBACK';
  generatedAt: string;
  /** 是否命中缓存 */
  cached: boolean;
}

@Injectable()
export class AiSummaryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<AppConfig, true>,
  ) {}

  /**
   * 取摘要（带缓存）。refresh=true 忽略缓存强制重算（手动重试入口）。
   * prompt 由调用方组装（画像/报告各有侧重），stats 仅用于哈希与降级文案。
   */
  async getSummary(input: {
    targetType: string;
    targetId: string;
    prompt: string;
    stats: unknown;
    fallbackTitle: string;
    refresh?: boolean;
  }): Promise<AiSummaryResult> {
    const dataHash = hashSnapshot(input.stats);
    const existing = await this.prisma.aiSummaryCache.findUnique({
      where: { targetType_targetId: { targetType: input.targetType, targetId: input.targetId } },
    });
    if (!input.refresh && existing && existing.dataHash === dataHash) {
      return {
        content: existing.content,
        source: existing.source === 'AI' ? 'AI' : 'STATISTICS_FALLBACK',
        generatedAt: existing.generatedAt.toISOString(),
        cached: true,
      };
    }

    const result = await this.callAiChat(input.prompt);
    const content = result ?? this.buildFallback(input.fallbackTitle, input.stats);
    const source = result ? 'AI' : 'STATISTICS_FALLBACK';
    const generatedAt = new Date();

    await this.prisma.aiSummaryCache.upsert({
      where: { targetType_targetId: { targetType: input.targetType, targetId: input.targetId } },
      create: {
        targetType: input.targetType,
        targetId: input.targetId,
        dataHash,
        content,
        source,
        generatedAt,
      },
      update: { dataHash, content, source, generatedAt },
    });

    return { content, source, generatedAt: generatedAt.toISOString(), cached: false };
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
              { role: 'system', content: '你是高校就业数据分析助手，输出简洁的中文分析摘要。' },
              { role: 'user', content: prompt },
            ],
            temperature: 0.3,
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

  /** 降级：纯统计说明（标注「AI 摘要暂不可用」） */
  private buildFallback(title: string, stats: unknown): string {
    const summary = summarizeStats(stats);
    return [
      `（AI 摘要暂不可用，以下为纯统计说明；可点击「重试摘要」重新生成。）`,
      `${title}核心数据：${summary}`,
    ].join('\n');
  }
}

/** 统计对象 → 一句话关键数字（降级文案复用） */
export function summarizeStats(stats: unknown): string {
  if (!stats || typeof stats !== 'object') return '';
  const record = stats as Record<string, unknown>;
  const parts: string[] = [];
  if (typeof record.total === 'number') parts.push(`总人数 ${record.total}`);
  if (typeof record.employmentRate === 'number') parts.push(`就业率 ${record.employmentRate}%`);
  if (typeof record.furtherStudyRate === 'number') parts.push(`升学率 ${record.furtherStudyRate}%`);
  if (typeof record.unemployedRate === 'number') parts.push(`待就业率 ${record.unemployedRate}%`);
  const industry = topItems(record.industryDistribution);
  if (industry.length) parts.push(`行业分布前列：${industry.join('、')}`);
  const region = topItems(record.regionDistribution);
  if (region.length) parts.push(`地区分布前列：${region.join('、')}`);
  return parts.join('；');
}

function topItems(value: unknown, n = 3): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (item): item is { name?: string; label?: string; region?: string; count?: number; value?: number } =>
        !!item && typeof item === 'object',
    )
    .map((item) => `${item.name ?? item.region ?? item.label ?? '?'}(${item.count ?? item.value ?? 0})`)
    .slice(0, n);
}
