/**
 * 抓取源管理（F5-01 源列表 / F5-02 新增编辑 / F5-03 合规校验 / F5-04 启停 / 手动触发）。
 *
 * 业务规则（规格说明书 F5）：
 * - 新增源需填解析规则；启用前须通过 robots.txt 与授权合规性校验（不通过不可启用）；
 * - 编辑 baseUrl 后合规状态失效重置为 PENDING（合规结论与站点地址绑定）；
 * - 手动触发与定时抓取共用引擎，仅允许「已启用且合规通过」的来源执行。
 */
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { parseCronExpression } from './crawl-cron';
import { CrawlComplianceService } from './crawl-compliance.service';
import { CrawlEngineService, type CrawlRunSummary } from './crawl-engine.service';
import {
  CRAWL_SOURCE_NAME_MAX,
  CRAWL_SOURCE_URL_MAX,
  type CrawlSourceListQueryDto,
  type CrawlSourceUpsertDto,
} from './dto/crawl.dto';

/** 抓取源列表条目（F5-01：源信息 + 抓取状态 + 合规校验状态） */
export interface CrawlSourceItem {
  id: string;
  name: string;
  baseUrl: string;
  sourceType: string;
  rule: Record<string, unknown>;
  enabled: boolean;
  cronExpression: string;
  rateLimitMs: number;
  complianceStatus: string;
  complianceCheckedAt: Date | null;
  complianceNote: string | null;
  lastCrawlAt: Date | null;
  lastCrawlStatus: string | null;
  lastSuccessAt: Date | null;
  lastErrorMessage: string | null;
  createdAt: Date;
  updatedAt: Date;
}

@Injectable()
export class CrawlSourceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly compliance: CrawlComplianceService,
    private readonly engine: CrawlEngineService,
  ) {}

  // -------------------------------------------------------------------------
  // F5-01 抓取源列表
  // -------------------------------------------------------------------------

  async list(
    query: CrawlSourceListQueryDto,
  ): Promise<{ total: number; page: number; pageSize: number; items: CrawlSourceItem[] }> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 10;

    const where: Prisma.CrawlSourceWhereInput = {
      ...(query.sourceType ? { sourceType: query.sourceType } : {}),
      ...(query.complianceStatus ? { complianceStatus: query.complianceStatus } : {}),
    };

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.crawlSource.count({ where }),
      this.prisma.crawlSource.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    return { total, page, pageSize, items: rows.map((row) => this.toItem(row)) };
  }

  /** 抓取源详情（编辑回填） */
  async get(id: string): Promise<CrawlSourceItem> {
    const source = await this.prisma.crawlSource.findUnique({ where: { id } });
    if (!source) {
      throw new NotFoundException('抓取源不存在');
    }
    return this.toItem(source);
  }

  // -------------------------------------------------------------------------
  // F5-02 新增 / 编辑抓取源
  // -------------------------------------------------------------------------

  async create(
    dto: CrawlSourceUpsertDto,
    admin: { id: string; name: string },
  ): Promise<{ id: string; message: string }> {
    this.assertUpsertable(dto);

    const duplicated = await this.prisma.crawlSource.findUnique({ where: { name: dto.name } });
    if (duplicated) {
      throw new BadRequestException('抓取源名称已存在');
    }

    const source = await this.prisma.crawlSource.create({
      data: {
        name: dto.name,
        baseUrl: dto.baseUrl,
        sourceType: dto.sourceType,
        rule: dto.rule as Prisma.InputJsonValue,
        cronExpression: dto.cronExpression ?? '0 2 * * *',
        rateLimitMs: dto.rateLimitMs ?? 1000,
        // 新增源默认停用，须先通过合规校验再启用（F5-04）
        enabled: false,
        createdById: admin.id,
      },
    });

    await this.writeAudit({
      actorId: admin.id,
      actorName: admin.name,
      action: 'crawl_source.create',
      targetId: source.id,
      reason: `新增抓取源「${source.name}」（${dto.sourceType}）`,
      detail: { name: source.name, baseUrl: source.baseUrl, sourceType: dto.sourceType },
    });

    return { id: source.id, message: '抓取源已创建，请先执行合规校验，通过后方可启用' };
  }

  async update(
    id: string,
    dto: CrawlSourceUpsertDto,
    admin: { id: string; name: string },
  ): Promise<{ id: string; message: string }> {
    this.assertUpsertable(dto);
    const source = await this.requireSource(id);

    if (source.name !== dto.name) {
      const duplicated = await this.prisma.crawlSource.findUnique({ where: { name: dto.name } });
      if (duplicated) {
        throw new BadRequestException('抓取源名称已存在');
      }
    }

    // baseUrl 变更后原合规结论失效：重置为待校验（站点地址与 robots/授权结论绑定）
    const complianceReset = source.baseUrl !== dto.baseUrl;

    const updated = await this.prisma.crawlSource.update({
      where: { id: source.id },
      data: {
        name: dto.name,
        baseUrl: dto.baseUrl,
        sourceType: dto.sourceType,
        rule: dto.rule as Prisma.InputJsonValue,
        ...(dto.cronExpression !== undefined ? { cronExpression: dto.cronExpression } : {}),
        ...(dto.rateLimitMs !== undefined ? { rateLimitMs: dto.rateLimitMs } : {}),
        ...(complianceReset
          ? { complianceStatus: 'PENDING', complianceNote: '来源地址已变更，需重新合规校验' }
          : {}),
      },
    });

    await this.writeAudit({
      actorId: admin.id,
      actorName: admin.name,
      action: 'crawl_source.update',
      targetId: updated.id,
      reason: `编辑抓取源「${updated.name}」${complianceReset ? '（地址变更，合规状态已重置）' : ''}`,
      detail: { name: updated.name, baseUrl: updated.baseUrl, complianceReset },
    });

    return {
      id: updated.id,
      message: complianceReset ? '抓取源已更新；地址变更需重新合规校验后再启用' : '抓取源已更新',
    };
  }

  // -------------------------------------------------------------------------
  // F5-03 合规校验 / F5-04 启停
  // -------------------------------------------------------------------------

  /** 执行合规校验（robots.txt + 授权）并写回 crawl_sources.compliance_* */
  async runCompliance(id: string): Promise<{
    status: 'PASSED' | 'FAILED';
    note: string;
    message: string;
  }> {
    const source = await this.requireSource(id);
    const result = await this.compliance.check(source.baseUrl);

    await this.prisma.crawlSource.update({
      where: { id: source.id },
      data: {
        complianceStatus: result.status,
        complianceCheckedAt: new Date(),
        complianceNote: result.note,
      },
    });

    return {
      status: result.status,
      note: result.note,
      message:
        result.status === 'PASSED'
          ? '合规校验通过，可启用该抓取源'
          : '合规校验未通过，未通过前不可启用该抓取源',
    };
  }

  /** 启用（F5-04：启用需先合规通过；未校验/未通过一律拒绝） */
  async enable(id: string): Promise<{ id: string; enabled: boolean; message: string }> {
    const source = await this.requireSource(id);
    if (source.complianceStatus !== 'PASSED') {
      throw new BadRequestException(
        source.complianceStatus === 'PENDING'
          ? '该抓取源尚未通过合规校验，请先执行合规校验后再启用'
          : `该抓取源合规校验未通过（${source.complianceNote ?? '无说明'}），不可启用`,
      );
    }
    if (source.enabled) {
      throw new BadRequestException('该抓取源已处于启用状态');
    }

    await this.prisma.crawlSource.update({ where: { id: source.id }, data: { enabled: true } });
    await this.writeAudit({
      action: 'crawl_source.enable',
      targetId: source.id,
      reason: `启用抓取源「${source.name}」`,
      detail: { name: source.name },
    });

    return { id: source.id, enabled: true, message: '抓取源已启用，将按配置频率定时抓取' };
  }

  /** 停用：立即退出定时调度；不清理既有抓取岗位 */
  async disable(id: string): Promise<{ id: string; enabled: boolean; message: string }> {
    const source = await this.requireSource(id);
    if (!source.enabled) {
      throw new BadRequestException('该抓取源已处于停用状态');
    }

    await this.prisma.crawlSource.update({ where: { id: source.id }, data: { enabled: false } });
    await this.writeAudit({
      action: 'crawl_source.disable',
      targetId: source.id,
      reason: `停用抓取源「${source.name}」`,
      detail: { name: source.name },
    });

    return { id: source.id, enabled: false, message: '抓取源已停用，不再参与定时抓取' };
  }

  // -------------------------------------------------------------------------
  // 手动触发（F5-05 手动路径）
  // -------------------------------------------------------------------------

  /** 手动执行一次抓取：仅已启用且合规通过的来源可执行 */
  async triggerOnce(id: string): Promise<CrawlRunSummary> {
    const source = await this.requireSource(id);
    if (!source.enabled) {
      throw new BadRequestException('该抓取源未启用，请先通过合规校验并启用后再抓取');
    }
    if (source.complianceStatus !== 'PASSED') {
      throw new BadRequestException('该抓取源合规校验状态已失效，请重新校验');
    }
    return this.engine.runCrawl(source, 'MANUAL');
  }

  // -------------------------------------------------------------------------
  // 内部工具
  // -------------------------------------------------------------------------

  /** 新增/编辑公共校验（F5-02：规则必填；URL/Cron 可解析） */
  private assertUpsertable(dto: CrawlSourceUpsertDto): void {
    try {
      const url = new URL(dto.baseUrl);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        throw new Error('仅支持 http/https 地址');
      }
    } catch {
      throw new BadRequestException('来源站地址必须是合法的 http/https URL');
    }
    if (dto.baseUrl.length > CRAWL_SOURCE_URL_MAX || dto.name.length > CRAWL_SOURCE_NAME_MAX) {
      throw new BadRequestException('字段长度超出限制');
    }
    const ruleType = (dto.rule as { type?: unknown } | null)?.type;
    if (ruleType !== 'JSON' && ruleType !== 'REGEX') {
      throw new BadRequestException('解析规则须包含 type 字段（JSON 或 REGEX）');
    }
    if (
      ruleType === 'JSON' &&
      dto.rule.listPath !== undefined &&
      typeof dto.rule.listPath !== 'string'
    ) {
      throw new BadRequestException('解析规则 listPath 须为字符串路径');
    }
    const fields = (dto.rule as { fields?: unknown }).fields;
    if (!fields || typeof fields !== 'object' || Object.keys(fields as object).length === 0) {
      throw new BadRequestException('解析规则须包含非空的 fields 字段映射');
    }
    if (dto.cronExpression !== undefined && !parseCronExpression(dto.cronExpression)) {
      throw new BadRequestException('Cron 表达式格式不正确（5 字段：分 时 日 月 周）');
    }
    if (dto.rateLimitMs === 0) {
      // 0 视为不限速，允许；负数已被 DTO 拦截
      return;
    }
  }

  private async requireSource(id: string) {
    const source = await this.prisma.crawlSource.findUnique({ where: { id } });
    if (!source) {
      throw new NotFoundException('抓取源不存在');
    }
    return source;
  }

  private toItem(row: Prisma.CrawlSourceGetPayload<Record<string, never>>): CrawlSourceItem {
    return {
      id: row.id,
      name: row.name,
      baseUrl: row.baseUrl,
      sourceType: row.sourceType,
      rule: row.rule as Record<string, unknown>,
      enabled: row.enabled,
      cronExpression: row.cronExpression,
      rateLimitMs: row.rateLimitMs,
      complianceStatus: row.complianceStatus,
      complianceCheckedAt: row.complianceCheckedAt,
      complianceNote: row.complianceNote,
      lastCrawlAt: row.lastCrawlAt,
      lastCrawlStatus: row.lastCrawlStatus,
      lastSuccessAt: row.lastSuccessAt,
      lastErrorMessage: row.lastErrorMessage,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  private writeAudit(entry: {
    actorId?: string;
    actorName?: string;
    action: string;
    targetId: string;
    reason: string;
    detail?: Record<string, unknown>;
  }): Promise<unknown> {
    return this.prisma.auditLog.create({
      data: {
        actorId: entry.actorId ?? null,
        actorRole: 'EMPLOYMENT_ADMIN',
        actorName: entry.actorName ?? '系统',
        action: entry.action,
        targetType: 'crawl_source',
        targetId: entry.targetId,
        result: 'SUCCESS',
        reason: entry.reason,
        detail: (entry.detail as Prisma.InputJsonValue | undefined) ?? Prisma.JsonNull,
      },
    });
  }
}
