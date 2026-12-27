/**
 * F5 抓取引擎 · 执行编排（F5-05 抓取执行 / F5-06 结构化解析 / F5-07 低置信度转人工核对 /
 * F5-08 岗位去重 / F5-10 抓取日志）。
 *
 * 单次抓取流程 runCrawl(source, trigger)：
 * 1. 写抓取日志（PENDING → RUNNING）；
 * 2. 按 crawl_sources.rule 模板抓取（JSON 接口 / 页面正则），请求间隔遵守 rate_limit_ms 限速；
 * 3. 规则模板映射 + 数据清洗（薪资/学历/性质归一化）得到岗位字段；
 * 4. 去重（F5-08）：先按（来源 + sourceExternalId）匹配既有记录做更新，再按
 *    （企业 + 岗位名 + 地点）指纹判重跳过；
 * 5. 入库：置信度 ≥ 阈值直接发布入库；低于阈值（F5-07）置 needsManualReview 且保持
 *    待审核状态，核对通过后才对公开可见——未核对不入岗位库；
 * 6. 汇总写日志（SUCCESS / PARTIAL / FAILED + 各计数 + 失败原因）；FAILED 时告警就业办
 *    并保留上一版岗位数据（整个入库循环失败即中断，不覆盖旧数据）。
 */
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import type { CrawlSource, CrawlStatus, CrawlTrigger } from '@prisma/client';
import type { AppConfig } from '../config/app.config';
import { PrismaService } from '../prisma/prisma.service';
import { CrawlAlertService } from './crawl-alert.service';
import { CrawlHttpService } from './crawl-http.service';
import { type CrawlRuleTemplate, mapRecord, type ParsedJobRecord } from './crawl-mapping';

/** 单次抓取执行摘要（接口返回 / 调度器日志用） */
export interface CrawlRunSummary {
  logId: string;
  status: CrawlStatus;
  totalCount: number;
  successCount: number;
  failedCount: number;
  newJobCount: number;
  updatedCount: number;
  duplicateCount: number;
  lowConfidenceCount: number;
  errorMessage: string | null;
}

/** 逐条失败明细（写入 crawl_logs.detail） */
interface CrawlItemDetail {
  index: number;
  externalId: string | null;
  title: string | null;
  outcome: 'NEW' | 'UPDATED' | 'DUPLICATE' | 'LOW_CONFIDENCE' | 'INVALID' | 'ERROR';
  message?: string;
}

/** 默认低置信度阈值（与 system_configs 种子 crawl.low_confidence_threshold=0.7 一致） */
export const DEFAULT_LOW_CONFIDENCE_THRESHOLD = 0.7;

@Injectable()
export class CrawlEngineService {
  private readonly logger = new Logger(CrawlEngineService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly http: CrawlHttpService,
    private readonly alert: CrawlAlertService,
    private readonly config: ConfigService<AppConfig>,
  ) {}

  /**
   * 执行一次抓取（定时或手动）。任何异常都在本方法内收敛为 FAILED 日志，不向调用方抛出
   * （调度器循环不应因单源失败中断）。
   */
  async runCrawl(source: CrawlSource, trigger: CrawlTrigger): Promise<CrawlRunSummary> {
    const startedAt = new Date();
    const log = await this.prisma.crawlLog.create({
      data: {
        sourceId: source.id,
        sourceName: source.name,
        status: 'PENDING',
        triggeredBy: trigger,
      },
    });
    await this.prisma.crawlLog.update({ where: { id: log.id }, data: { status: 'RUNNING' } });

    const counts = {
      totalCount: 0,
      successCount: 0,
      failedCount: 0,
      newJobCount: 0,
      updatedCount: 0,
      duplicateCount: 0,
      lowConfidenceCount: 0,
    };
    const detail: CrawlItemDetail[] = [];
    let status: CrawlStatus = 'SUCCESS';
    let errorMessage: string | null = null;

    try {
      const records = await this.fetchRecords(source);
      counts.totalCount = records.length;
      const threshold = await this.lowConfidenceThreshold();

      for (let index = 0; index < records.length; index++) {
        const mapped = mapRecord(
          records[index],
          source.rule as unknown as CrawlRuleTemplate,
          source.baseUrl,
        );
        try {
          // F5-06：必填字段缺失视为解析失败（不入库）
          if (!mapped.title || !mapped.companyName || !mapped.location) {
            counts.failedCount++;
            detail.push({
              index,
              externalId: mapped.externalId,
              title: mapped.title,
              outcome: 'INVALID',
              message: '岗位名称/企业名称/工作地点缺失，无法入库',
            });
            continue;
          }

          const outcome = await this.upsertJob(source, mapped, records[index], threshold);
          counts.successCount++;
          if (outcome === 'NEW') counts.newJobCount++;
          else if (outcome === 'UPDATED') counts.updatedCount++;
          else if (outcome === 'DUPLICATE') counts.duplicateCount++;
          else if (outcome === 'LOW_CONFIDENCE') counts.lowConfidenceCount++;
          detail.push({ index, externalId: mapped.externalId, title: mapped.title, outcome });
        } catch (err) {
          counts.failedCount++;
          detail.push({
            index,
            externalId: mapped.externalId,
            title: mapped.title,
            outcome: 'ERROR',
            message: err instanceof Error ? err.message : String(err),
          });
          this.logger.warn(
            `抓取记录处理失败（source=${source.name}，index=${index}）：${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }

      status = counts.failedCount > 0 ? 'PARTIAL' : 'SUCCESS';
    } catch (err) {
      // 抓取整体失败：保留上一版岗位数据（不覆盖），仅记录失败原因并告警
      status = 'FAILED';
      errorMessage = err instanceof Error ? err.message : String(err);
      this.logger.warn(`抓取执行失败（source=${source.name}）：${errorMessage}`);
    }

    const finishedAt = new Date();
    await this.prisma.crawlLog.update({
      where: { id: log.id },
      data: {
        status,
        finishedAt,
        durationMs: finishedAt.getTime() - startedAt.getTime(),
        ...counts,
        errorMessage,
        detail: detail as unknown as Prisma.InputJsonValue,
      },
    });

    await this.prisma.crawlSource.update({
      where: { id: source.id },
      data: {
        lastCrawlAt: startedAt,
        lastCrawlStatus: status,
        ...(status === 'SUCCESS' || status === 'PARTIAL' ? { lastSuccessAt: finishedAt } : {}),
        lastErrorMessage: errorMessage,
      },
    });

    if (status === 'FAILED') {
      await this.alert.notifyCrawlFailure({
        sourceId: source.id,
        sourceName: source.name,
        logId: log.id,
        errorMessage: errorMessage ?? '未知原因',
      });
    }

    return { logId: log.id, status, errorMessage, ...counts };
  }

  /**
   * 按规则模板抓取原始记录列表：
   * - JSON：GET baseUrl + apiPath，按 listPath 取数组（listPath 缺省时要求响应本身为数组）；
   * - REGEX：GET baseUrl 页面原文，整页作为一条记录交由正则字段映射。
   */
  private async fetchRecords(source: CrawlSource): Promise<unknown[]> {
    const rule = source.rule as unknown as CrawlRuleTemplate;
    // 限速（F5-05：遵守 robots 与限速）：请求前按 rate_limit_ms 退避
    if (source.rateLimitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, source.rateLimitMs));
    }

    if (rule.type === 'JSON') {
      const url = new URL(rule.apiPath ?? '/', source.baseUrl).toString();
      const body = await this.http.fetchJson(url);
      if (Array.isArray(body)) return body;
      const list = rule.listPath ? this.pickPath(body, rule.listPath) : undefined;
      if (!Array.isArray(list)) {
        throw new Error(`规则 listPath=${rule.listPath ?? '<根>'} 未取到数组`);
      }
      return list;
    }

    const text = await this.http.fetchText(source.baseUrl);
    return [text];
  }

  /** 轻量路径取值（与 crawl-mapping.getByPath 同语义，避免循环依赖重复导出） */
  private pickPath(obj: unknown, path: string): unknown {
    let current: unknown = obj;
    for (const seg of path.split('.')) {
      if (current == null) return undefined;
      current = (current as Record<string, unknown>)[seg];
    }
    return current;
  }

  /** 低置信度阈值：system_configs 的 crawl.low_confidence_threshold 优先（支持 0.7 或 {value:0.7}），其次环境变量 */
  private async lowConfidenceThreshold(): Promise<number> {
    const config = await this.prisma.systemConfig
      .findUnique({ where: { key: 'crawl.low_confidence_threshold' } })
      .catch(() => null);
    const raw: unknown = config?.value;
    const candidate =
      typeof raw === 'number' ? raw : (raw as { value?: unknown } | null | undefined)?.value;
    if (Number.isFinite(Number(candidate))) return Number(candidate);
    return (
      this.config.get<number>('crawlLowConfidenceThreshold') ?? DEFAULT_LOW_CONFIDENCE_THRESHOLD
    );
  }

  /**
   * 去重 + 入库（F5-08）。返回结果：
   * - UPDATED：同一来源同一 sourceExternalId 已存在 → 更新内容（保留上一版审核状态语义）；
   * - DUPLICATE：（企业 + 岗位名 + 地点）指纹命中他条 → 跳过，保留既有记录；
   * - NEW：新岗位，置信度达标直接发布入库；
   * - LOW_CONFIDENCE：新岗位但置信度低于阈值 → 待人工核对，核对通过后才对公开可见。
   */
  private async upsertJob(
    source: CrawlSource,
    mapped: ParsedJobRecord,
    raw: unknown,
    threshold: number,
  ): Promise<'NEW' | 'UPDATED' | 'DUPLICATE' | 'LOW_CONFIDENCE'> {
    const confidence = Prisma.Decimal(mapped.confidence);
    const jobData = this.toJobData(source, mapped, raw, confidence);

    // 1. 来源 + 外部 ID 去重（jobs(crawl_source_id, source_external_id) 辅助索引）
    let existing: { id: string; status: string } | null = null;
    if (mapped.externalId) {
      existing = await this.prisma.job.findFirst({
        where: { crawlSourceId: source.id, sourceExternalId: mapped.externalId },
        select: { id: true, status: true },
      });
    }

    // 2. 企业 + 岗位名 + 地点指纹去重（F5-08）：命中即保留既有记录
    if (!existing) {
      existing = await this.prisma.job.findFirst({
        where: {
          sourceType: 'CRAWLED',
          companyName: mapped.companyName as string,
          title: mapped.title as string,
          location: mapped.location as string,
        },
        select: { id: true, status: true },
      });
      if (existing) return 'DUPLICATE';
    }

    if (existing) {
      await this.prisma.job.update({
        where: { id: existing.id },
        data: {
          ...jobData,
          // 人工核对未完成的记录保持待核对状态；已核对通过（needsManualReview=false）的
          // 发布岗位维持原状态，仅更新内容与置信度
          needsManualReview: mapped.confidence < threshold,
        },
      });
      return 'UPDATED';
    }

    const lowConfidence = mapped.confidence < threshold;
    await this.prisma.job.create({
      data: {
        ...jobData,
        status: lowConfidence ? 'PENDING_REVIEW' : 'PUBLISHED',
        publishedAt: lowConfidence ? null : new Date(),
        needsManualReview: lowConfidence,
      },
    });
    return lowConfidence ? 'LOW_CONFIDENCE' : 'NEW';
  }

  /** 解析记录 → jobs 表写入字段（抓取岗位公共口径；crawlRaw 保留原始记录溯源） */
  private toJobData(
    source: CrawlSource,
    mapped: ParsedJobRecord,
    raw: unknown,
    confidence: Prisma.Decimal,
  ): Prisma.JobUncheckedCreateInput {
    return {
      sourceType: 'CRAWLED',
      crawlSourceId: source.id,
      sourceExternalId: mapped.externalId,
      sourceUrl: mapped.sourceUrl,
      companyName: mapped.companyName as string,
      title: mapped.title as string,
      description: mapped.description ?? '',
      salaryMin: mapped.salaryMin,
      salaryMax: mapped.salaryMax,
      location: mapped.location as string,
      city: mapped.city,
      educationRequirement: mapped.educationRequirement,
      majorRequirement: mapped.majorRequirement,
      skillTags: mapped.skillTags,
      employmentType: mapped.employmentType,
      headcount: mapped.headcount,
      deadline: mapped.deadline,
      crawlConfidence: confidence,
      crawlRaw: (raw ?? Prisma.JsonNull) as Prisma.InputJsonValue,
      crawledAt: new Date(),
    };
  }
}
