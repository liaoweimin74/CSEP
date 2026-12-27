import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  DEFAULT_WEIGHTS,
  matchPresetKey,
  sumRuleWeights,
  sumSemanticWeights,
  validatePercentWeights,
  validateWeights,
  WEIGHT_PRESETS,
  weightsToPercent,
} from './match-engine';
import type { MatchWeights } from './match-engine';

/** 权重配置在 system_configs 中的键（T02 种子写入，见 backend/docs/数据模型说明.md） */
export const MATCH_WEIGHTS_CONFIG_KEY = 'match.weights';

/** 权重合计（百分比，两位小数）：规则维度合计 / AI 语义合计 / 总和 */
export interface WeightSums {
  rules: number;
  semantic: number;
  total: number;
}

/** 权重配置响应（P44 页面口径：百分比 + 合计 + 预设清单） */
export interface MatchWeightConfigResponse {
  /** 6 维权重（百分比 0-100） */
  weights: MatchWeights;
  /** 合计面板（F6-03：实时总和展示） */
  sums: WeightSums;
  /** 当前权重命中的预设 key（自定义配置为 null） */
  presetKey: string | null;
  /** 系统预设清单（可一键套用） */
  presets: Array<{ key: string; name: string; weights: MatchWeights }>;
  /** 最近保存时间（未保存过为 null） */
  updatedAt: string | null;
  /** 最近保存人姓名 */
  updatedByName: string | null;
  /** stored=读取库中配置；default=未配置或配置损坏，已回退系统预设 */
  source: 'stored' | 'default';
  /** 保存接口返回的提示语（GET 为 null） */
  message: string | null;
}

/** 保存权重操作人信息（就业办管理员） */
export interface WeightUpdateActor {
  id: string;
  role: string;
  name: string;
}

function percentWeights(weights: MatchWeights): MatchWeights {
  return weightsToPercent(weights);
}

function buildSums(weights: MatchWeights): WeightSums {
  const rules = Math.round(sumRuleWeights(weights) * 10000) / 100;
  const semantic = Math.round(sumSemanticWeights(weights) * 10000) / 100;
  const total = Math.round((sumRuleWeights(weights) + sumSemanticWeights(weights)) * 10000) / 100;
  return { rules, semantic, total };
}

function toResponse(
  fractionWeights: MatchWeights,
  source: 'stored' | 'default',
  meta: { updatedAt: Date | null; updatedByName: string | null },
  message: string | null = null,
): MatchWeightConfigResponse {
  return {
    weights: percentWeights(fractionWeights),
    sums: buildSums(fractionWeights),
    presetKey: matchPresetKey(fractionWeights),
    presets: WEIGHT_PRESETS.map((preset) => ({
      key: preset.key,
      name: preset.name,
      weights: percentWeights(preset.weights),
    })),
    updatedAt: meta.updatedAt ? meta.updatedAt.toISOString() : null,
    updatedByName: meta.updatedByName,
    source,
    message,
  };
}

/**
 * MatchService（T11 匹配规则引擎 · 权重配置）：
 * - 权重读取：system_configs 'match.weights'（6 维小数权重），未配置/损坏时回退系统预设；
 * - 权重保存：百分比入参 → 总和=100% 校验 → 小数落库 + 审计留痕（F6-03/F8-05）；
 * - getActiveWeights：供 T13 异步匹配任务读取当前生效权重（权重快照随结果落库可复算）。
 *
 * 规则打分本体在 match-engine/（纯函数）：简历/岗位信息变更后的实时计算（F6-02）
 * 与权重调整后的全量重算（F6-08）由 T13 BullMQ 任务调用。
 * AI 语义 2 维（方向 12% / 经历 8%）打分见 semantic/（T12）：
 * EmbeddingService（大模型 API + 缓存 + 重试 + 降级）与 SemanticMatchService
 * （pgvector 向量检索 + 余弦相似度打分），得分经 options.semantic 传入 computeMatchScore。
 */
@Injectable()
export class MatchService {
  constructor(private readonly prisma: PrismaService) {}

  /** 读取权重配置（P44 页面初始化/刷新） */
  async getWeightConfig(): Promise<MatchWeightConfigResponse> {
    const row = await this.prisma.systemConfig.findUnique({
      where: { key: MATCH_WEIGHTS_CONFIG_KEY },
      include: { updatedBy: { select: { name: true } } },
    });

    const meta = {
      updatedAt: row?.updatedAt ?? null,
      updatedByName: row?.updatedBy?.name ?? null,
    };

    if (!row) {
      return toResponse(DEFAULT_WEIGHTS, 'default', meta);
    }

    const validation = validateWeights(row.value);
    if (!validation.ok || !validation.weights) {
      // 配置损坏（人为改动/版本升级）：回退系统预设，页面提示重新保存
      return toResponse(DEFAULT_WEIGHTS, 'default', meta);
    }

    return toResponse(validation.weights, 'stored', meta);
  }

  /**
   * 保存权重配置（P44「保存并全量重算」按钮，F6-03：总和须=100%，就业办可改）：
   * 校验 → 小数换算 → upsert system_configs → 审计留痕（记录变更前后权重）。
   * 全量重算（F6-08）由 T13 匹配队列异步执行，此处只落配置。
   */
  async updateWeights(
    dto: Record<string, unknown>,
    actor: WeightUpdateActor,
  ): Promise<MatchWeightConfigResponse> {
    const validation = validatePercentWeights(dto);
    if (!validation.ok || !validation.weights) {
      throw new BadRequestException(validation.errors.join('；'));
    }

    const before = await this.prisma.systemConfig.findUnique({
      where: { key: MATCH_WEIGHTS_CONFIG_KEY },
    });

    await this.prisma.systemConfig.upsert({
      where: { key: MATCH_WEIGHTS_CONFIG_KEY },
      update: { value: validation.weights, updatedById: actor.id },
      create: {
        key: MATCH_WEIGHTS_CONFIG_KEY,
        value: validation.weights,
        category: 'match',
        description: '匹配引擎 6 维权重（F6-1），就业办后台可调整，调整后触发全量重算',
        updatedById: actor.id,
      },
    });

    await this.prisma.auditLog.create({
      data: {
        actorId: actor.id,
        actorRole: 'EMPLOYMENT_ADMIN',
        actorName: actor.name,
        action: 'match.weights.update',
        targetType: 'config',
        targetId: MATCH_WEIGHTS_CONFIG_KEY,
        result: 'SUCCESS',
        reason: '就业办调整匹配权重（保存并触发全量重算）',
        detail: {
          before: (before?.value as Prisma.InputJsonValue | null | undefined) ?? null,
          after: validation.weights as unknown as Prisma.InputJsonValue,
        },
      },
    });

    const response = await this.getWeightConfig();
    return {
      ...response,
      message: '权重已保存，后续匹配计算将按新权重执行，全量重算由匹配任务异步完成',
    };
  }

  /**
   * 当前生效权重（小数口径，供 T13 匹配任务/算分服务复用）：
   * 未配置或配置损坏时返回系统预设（F6-1 默认权重）。
   */
  async getActiveWeights(): Promise<MatchWeights> {
    const row = await this.prisma.systemConfig.findUnique({
      where: { key: MATCH_WEIGHTS_CONFIG_KEY },
    });
    const validation = row ? validateWeights(row.value) : null;
    return validation?.ok && validation.weights ? validation.weights : DEFAULT_WEIGHTS;
  }
}
