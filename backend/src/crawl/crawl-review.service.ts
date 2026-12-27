/**
 * F5-07 低置信度人工核对（P45）：置信度低于阈值的抓取记录转就业办人工核对，
 * 核对通过（可一并修正字段）后才发布入库；未核对（驳回前）不出现在岗位库。
 *
 * 核对对象即 jobs 表中 sourceType=CRAWLED && needsManualReview=true && status=PENDING_REVIEW
 * 的记录（由 CrawlEngineService 在抓取时标记）；核对动作与 T09 岗位审核同一状态机口径。
 */
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { MatchQueueService } from '../match/queue/match-queue.service';
import type { CrawlCorrectionDto, CrawlReviewListQueryDto, CrawlReviewDto } from './dto/crawl.dto';

/** 待核对条目（低置信度抓取记录） */
export interface CrawlReviewItem {
  id: string;
  title: string;
  companyName: string;
  description: string;
  salaryMin: number | null;
  salaryMax: number | null;
  location: string;
  city: string | null;
  educationRequirement: string;
  majorRequirement: string | null;
  skillTags: string[];
  employmentType: string;
  headcount: number | null;
  deadline: Date | null;
  sourceName: string | null;
  sourceUrl: string | null;
  crawlConfidence: number | null;
  crawledAt: Date | null;
  createdAt: Date;
}

@Injectable()
export class CrawlReviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly matchQueue: MatchQueueService,
  ) {}

  /** 待核对列表（P45：低置信度记录） */
  async listPending(
    query: CrawlReviewListQueryDto,
  ): Promise<{ total: number; page: number; pageSize: number; items: CrawlReviewItem[] }> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 10;

    const where: Prisma.JobWhereInput = {
      sourceType: 'CRAWLED',
      needsManualReview: true,
      status: 'PENDING_REVIEW',
      ...(query.keyword
        ? {
            OR: [
              { title: { contains: query.keyword } },
              { companyName: { contains: query.keyword } },
            ],
          }
        : {}),
    };

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.job.count({ where }),
      this.prisma.job.findMany({
        where,
        orderBy: { crawledAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { crawlSource: { select: { name: true } } },
      }),
    ]);

    return { total, page, pageSize, items: rows.map((row) => this.toItem(row)) };
  }

  /**
   * 人工核对（F5-07）：
   * - APPROVE：按 corrections 修正解析字段后发布入库（PUBLISHED），退出待核对；
   * - REJECT：驳回（理由必填），岗位不再出现在待核对列表。
   */
  async review(
    jobId: string,
    dto: CrawlReviewDto,
    admin: { id: string; name: string },
  ): Promise<{ id: string; status: string; message: string }> {
    if (dto.action === 'REJECT' && (!dto.reason || !dto.reason.trim())) {
      throw new BadRequestException('驳回时必须填写理由');
    }

    const job = await this.prisma.job.findUnique({ where: { id: jobId } });
    if (
      !job ||
      job.sourceType !== 'CRAWLED' ||
      !job.needsManualReview ||
      job.status !== 'PENDING_REVIEW'
    ) {
      throw new NotFoundException('待核对的抓取岗位不存在或已核对');
    }

    const corrections = dto.corrections;
    if (corrections) {
      this.assertCorrectionsConsistent(corrections, job);
    }

    if (dto.action === 'APPROVE') {
      const updated = await this.prisma.job.update({
        where: { id: job.id },
        data: {
          ...(corrections
            ? {
                title: corrections.title ?? job.title,
                companyName: corrections.companyName ?? job.companyName,
                description: corrections.description ?? job.description,
                salaryMin: corrections.salaryMin ?? job.salaryMin,
                salaryMax: corrections.salaryMax ?? job.salaryMax,
                location: corrections.location ?? job.location,
                city: corrections.city !== undefined ? corrections.city.trim() || null : job.city,
                educationRequirement: corrections.educationRequirement ?? job.educationRequirement,
                majorRequirement:
                  corrections.majorRequirement !== undefined
                    ? corrections.majorRequirement.trim() || null
                    : job.majorRequirement,
                employmentType: corrections.employmentType ?? job.employmentType,
                headcount: corrections.headcount ?? job.headcount,
              }
            : {}),
          status: 'PUBLISHED',
          needsManualReview: false,
          // 人工核对通过视为已确认，置信度置满并记录发布时间
          crawlConfidence: Prisma.Decimal(1),
          publishedAt: new Date(),
        },
      });

      await this.writeAudit({
        actorId: admin.id,
        actorName: admin.name,
        action: 'crawl_review.approve',
        targetId: job.id,
        reason: dto.reason ?? '低置信度抓取岗位人工核对通过，发布入库',
        detail: { title: updated.title, companyName: updated.companyName },
      });

      // T13 触发钩子：抓取岗位发布入库 → 参与匹配
      this.matchQueue.enqueueJobChanged(job.id, 'crawl_review.approve');

      return {
        id: updated.id,
        status: updated.status,
        message: '核对通过，岗位已发布入库并参与匹配',
      };
    }

    const updated = await this.prisma.job.update({
      where: { id: job.id },
      data: {
        status: 'REJECTED',
        needsManualReview: false,
        rejectionReason: dto.reason?.trim() ?? null,
      },
    });

    await this.writeAudit({
      actorId: admin.id,
      actorName: admin.name,
      action: 'crawl_review.reject',
      targetId: job.id,
      reason: dto.reason?.trim() ?? '',
      detail: { title: job.title, companyName: job.companyName },
    });

    // T13 触发钩子：驳回退出匹配（清理该岗位的匹配结果）
    this.matchQueue.enqueueJobChanged(job.id, 'crawl_review.reject');

    return { id: updated.id, status: updated.status, message: '已驳回，岗位不入库' };
  }

  // -------------------------------------------------------------------------
  // 内部工具
  // -------------------------------------------------------------------------

  /** 修正字段业务校验：薪资上限不得低于下限 */
  private assertCorrectionsConsistent(
    corrections: CrawlCorrectionDto,
    job: { salaryMin: number | null; salaryMax: number | null },
  ): void {
    const min = corrections.salaryMin ?? job.salaryMin;
    const max = corrections.salaryMax ?? job.salaryMax;
    if (min != null && max != null && max < min) {
      throw new BadRequestException('薪资上限不能低于薪资下限');
    }
  }

  private toItem(
    row: Prisma.JobGetPayload<{ include: { crawlSource: { select: { name: true } } } }>,
  ): CrawlReviewItem {
    return {
      id: row.id,
      title: row.title,
      companyName: row.companyName,
      description: row.description,
      salaryMin: row.salaryMin,
      salaryMax: row.salaryMax,
      location: row.location,
      city: row.city,
      educationRequirement: row.educationRequirement,
      majorRequirement: row.majorRequirement,
      skillTags: row.skillTags as string[],
      employmentType: row.employmentType,
      headcount: row.headcount,
      deadline: row.deadline,
      sourceName: row.crawlSource?.name ?? null,
      sourceUrl: row.sourceUrl,
      crawlConfidence: row.crawlConfidence == null ? null : Number(row.crawlConfidence),
      crawledAt: row.crawledAt,
      createdAt: row.createdAt,
    };
  }

  private writeAudit(entry: {
    actorId: string;
    actorName: string;
    action: string;
    targetId: string;
    reason: string;
    detail?: Record<string, unknown>;
  }): Promise<unknown> {
    return this.prisma.auditLog.create({
      data: {
        actorId: entry.actorId,
        actorRole: 'EMPLOYMENT_ADMIN',
        actorName: entry.actorName,
        action: entry.action,
        targetType: 'job',
        targetId: entry.targetId,
        result: entry.action.endsWith('reject') ? 'REJECTED' : 'SUCCESS',
        reason: entry.reason,
        detail: (entry.detail as Prisma.InputJsonValue | undefined) ?? Prisma.JsonNull,
      },
    });
  }
}
