/**
 * F5-10 抓取日志（P51 日志审计）：抓取执行历史，含状态、条数、失败原因，可追溯。
 *
 * 日志由 CrawlEngineService 在每次抓取时写入；本服务只读（列表 + 详情）。
 * source_id 置空（来源被删）时回退 source_name 快照展示。
 */
import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { CrawlLogListQueryDto } from './dto/crawl.dto';

/** 抓取日志条目（F5-10：状态、条数、失败原因） */
export interface CrawlLogItem {
  id: string;
  sourceId: string | null;
  sourceName: string | null;
  status: string;
  triggeredBy: string;
  startedAt: Date;
  finishedAt: Date | null;
  durationMs: number | null;
  totalCount: number;
  successCount: number;
  failedCount: number;
  newJobCount: number;
  updatedCount: number;
  duplicateCount: number;
  lowConfidenceCount: number;
  errorMessage: string | null;
}

@Injectable()
export class CrawlLogService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    query: CrawlLogListQueryDto,
  ): Promise<{ total: number; page: number; pageSize: number; items: CrawlLogItem[] }> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 10;

    const where: Prisma.CrawlLogWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.sourceId ? { sourceId: query.sourceId } : {}),
    };

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.crawlLog.count({ where }),
      this.prisma.crawlLog.findMany({
        where,
        orderBy: { startedAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    return { total, page, pageSize, items: rows.map((row) => this.toItem(row)) };
  }

  /** 日志详情（含逐条失败/告警明细 detail） */
  async get(id: string): Promise<CrawlLogItem & { detail: Array<Record<string, unknown>> | null }> {
    const log = await this.prisma.crawlLog.findUnique({ where: { id } });
    if (!log) {
      throw new NotFoundException('抓取日志不存在');
    }
    return {
      ...this.toItem(log),
      detail: Array.isArray(log.detail) ? (log.detail as Array<Record<string, unknown>>) : null,
    };
  }

  private toItem(row: Prisma.CrawlLogGetPayload<Record<string, never>>): CrawlLogItem {
    return {
      id: row.id,
      sourceId: row.sourceId,
      sourceName: row.sourceName,
      status: row.status,
      triggeredBy: row.triggeredBy,
      startedAt: row.startedAt,
      finishedAt: row.finishedAt,
      durationMs: row.durationMs,
      totalCount: row.totalCount,
      successCount: row.successCount,
      failedCount: row.failedCount,
      newJobCount: row.newJobCount,
      updatedCount: row.updatedCount,
      duplicateCount: row.duplicateCount,
      lowConfidenceCount: row.lowConfidenceCount,
      errorMessage: row.errorMessage,
    };
  }
}
