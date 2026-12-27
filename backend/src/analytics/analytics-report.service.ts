import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AiSummaryService } from './ai-summary.service';
import { AnalyticsStatService } from './analytics-stat.service';
import { AnalyticsAuditService } from './analytics-audit.service';
import type { ProfileActor } from './analytics-profile.service';
import type { StudentAnalysisSummary } from './analytics-stat.service';

/**
 * F11-08 趋势报告生成 / F11-09 报告发布管理（P48）：
 * - 范围选择（毕业年份/学院/专业）→ 统计自动计算 + AI 摘要（失败降级纯统计，标注「AI 摘要暂不可用」）；
 * - 预览/编辑摘要后手动发布；发布后全员学生可见（聚合内容，无个人信息），并经通知中心站内推送；
 * - 版本管理：每次发布 version+1，可下架留痕（offlineAt/offlineReason），保留发布历史。
 */

export interface TrendReportListItem {
  id: string;
  title: string;
  graduationYear: number;
  colleges: string[];
  majors: string[];
  status: string;
  version: number;
  aiSource: string | null;
  publishedAt: string | null;
  offlineAt: string | null;
  createdAt: string;
}

export interface TrendReportDetail extends TrendReportListItem {
  statistics: StudentAnalysisSummary;
  aiSummary: string | null;
  generatedAt: string;
  publishedByName: string | null;
  offlineReason: string | null;
}

@Injectable()
export class AnalyticsReportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly statService: AnalyticsStatService,
    private readonly aiSummary: AiSummaryService,
    private readonly audit: AnalyticsAuditService,
  ) {}

  /** F11-08 生成报告草稿：统计自动计算 + AI 摘要（降级可用） */
  async generate(
    input: { graduationYear: number; colleges?: string[]; majors?: string[] },
    actor: ProfileActor,
  ): Promise<TrendReportDetail> {
    const statistics = await this.statService.getStudentAnalysis({
      graduationYear: input.graduationYear,
      ...(input.colleges?.length === 1 ? { college: input.colleges[0] } : {}),
      ...(input.majors?.length ? { majors: input.majors } : {}),
    });

    const scopeText = [
      `${input.graduationYear} 届`,
      input.colleges?.length ? input.colleges.join('、') : '全部学院',
      input.majors?.length ? `专业：${input.majors.join('、')}` : '',
    ]
      .filter(Boolean)
      .join(' · ');

    const prompt = [
      `请为高校就业办生成就业趋势报告摘要（200 字内），包含趋势解读与行业建议。`,
      `统计范围：${scopeText}。`,
      `指标：总人数 ${statistics.kpi.total}，就业率 ${statistics.kpi.employmentRate}%，升学率 ${statistics.kpi.furtherStudyRate}%，待就业率 ${statistics.kpi.unemployedRate}%。`,
      `行业分布前列：${
        statistics.industryDistribution
          .slice(0, 5)
          .map((i) => `${i.name}(${i.count})`)
          .join('、') || '无数据'
      }。`,
      `地区分布前列：${
        statistics.regionDistribution
          .slice(0, 5)
          .map((i) => `${i.region}(${i.count})`)
          .join('、') || '无数据'
      }。`,
      `逐年趋势：${statistics.yearlyTrend.map((t) => `${t.year}届就业率${t.employmentRate}%`).join('；') || '无数据'}。`,
    ].join('\n');

    const summary = await this.aiSummary.getSummary({
      targetType: 'TREND_REPORT',
      // 目标尚未落库，用临时键；落库后缓存键切换为报告 id（发布前编辑不重复计费场景少见，可接受）
      targetId: `draft:${input.graduationYear}:${(input.colleges ?? []).sort().join('|')}:${(input.majors ?? []).sort().join('|')}`,
      prompt,
      stats: statistics,
      fallbackTitle: `${scopeText} 就业趋势`,
    });

    const report = await this.prisma.trendReport.create({
      data: {
        title: `${input.graduationYear} 届毕业生就业趋势报告`,
        graduationYear: input.graduationYear,
        colleges: input.colleges ?? [],
        majors: input.majors ?? [],
        status: 'DRAFT',
        statistics: statistics as unknown as Prisma.InputJsonValue,
        aiSummary: summary.content,
        aiSource: summary.source,
        createdById: actor.id,
        createdByName: actor.name,
      },
    });

    void this.audit.record({
      actorId: actor.id,
      actorRole: actor.role,
      actorName: actor.name,
      action: 'analytics.trend_report.generate',
      targetType: 'trend_report',
      targetId: report.id,
    });

    return this.toDetail(report, statistics);
  }

  /** F11-09 报告列表（就业办全量；学生端走 listPublished） */
  async list(): Promise<TrendReportListItem[]> {
    const reports = await this.prisma.trendReport.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return reports.map((report) => this.toListItem(report));
  }

  async get(id: string): Promise<TrendReportDetail> {
    const report = await this.prisma.trendReport.findUnique({ where: { id } });
    if (!report) throw new NotFoundException('报告不存在');
    return this.toDetail(report, report.statistics as unknown as StudentAnalysisSummary);
  }

  /** 编辑标题/摘要（草稿与已发布均可改摘要，版本随发布增长） */
  async update(
    id: string,
    input: { title?: string; aiSummary?: string },
    actor: ProfileActor,
  ): Promise<TrendReportDetail> {
    const report = await this.prisma.trendReport.findUnique({ where: { id } });
    if (!report) throw new NotFoundException('报告不存在');
    const updated = await this.prisma.trendReport.update({
      where: { id },
      data: {
        ...(input.title ? { title: input.title } : {}),
        ...(input.aiSummary !== undefined
          ? { aiSummary: input.aiSummary, aiSource: 'MANUAL_EDIT' }
          : {}),
      },
    });
    void this.audit.record({
      actorId: actor.id,
      actorRole: actor.role,
      actorName: actor.name,
      action: 'analytics.trend_report.update',
      targetType: 'trend_report',
      targetId: id,
    });
    return this.toDetail(updated, updated.statistics as unknown as StudentAnalysisSummary);
  }

  /** 手动发布：全员学生可见 + 通知中心站内推送（仅聚合内容，无个人信息） */
  async publish(id: string, actor: ProfileActor): Promise<TrendReportDetail> {
    const report = await this.prisma.trendReport.findUnique({ where: { id } });
    if (!report) throw new NotFoundException('报告不存在');
    if (report.status === 'PUBLISHED') {
      throw new BadRequestException('报告已发布');
    }

    const publishedAt = new Date();
    const updated = await this.prisma.trendReport.update({
      where: { id },
      data: {
        status: 'PUBLISHED',
        publishedAt,
        publishedById: actor.id,
        publishedByName: actor.name,
        version: { increment: 1 },
      },
    });

    // 站内推送全员学生（尊重站内通知偏好；失败不阻断发布）
    try {
      const students = await this.prisma.user.findMany({
        where: { role: 'STUDENT', status: 'ACTIVE', notifyInApp: true },
        select: { id: true },
      });
      if (students.length) {
        await this.prisma.notification.createMany({
          data: students.map((student) => ({
            userId: student.id,
            type: 'SYSTEM',
            channel: 'IN_APP',
            title: `就业趋势报告发布：${updated.title}`,
            content: `${actor.name} 发布了《${updated.title}》（聚合数据版），可在就业指导页查看行业趋势与就业率分析。`,
            metadata: { trendReportId: updated.id, version: updated.version },
          })),
        });
      }
    } catch (err) {
      console.warn(`[analytics] 趋势报告发布通知推送失败：`, (err as Error).message);
    }

    void this.audit.record({
      actorId: actor.id,
      actorRole: actor.role,
      actorName: actor.name,
      action: 'analytics.trend_report.publish',
      targetType: 'trend_report',
      targetId: id,
      detail: { version: updated.version },
    });

    return this.toDetail(updated, updated.statistics as unknown as StudentAnalysisSummary);
  }

  /** 下架留痕：仅已发布报告可下架；保留发布历史（version/publishedAt 不清除） */
  async offline(
    id: string,
    reason: string | null,
    actor: ProfileActor,
  ): Promise<TrendReportDetail> {
    const report = await this.prisma.trendReport.findUnique({ where: { id } });
    if (!report) throw new NotFoundException('报告不存在');
    if (report.status !== 'PUBLISHED') {
      throw new BadRequestException('仅已发布报告可下架');
    }
    const updated = await this.prisma.trendReport.update({
      where: { id },
      data: {
        status: 'OFFLINE',
        offlineAt: new Date(),
        offlineReason: reason ?? '就业办手动下架',
      },
    });
    void this.audit.record({
      actorId: actor.id,
      actorRole: actor.role,
      actorName: actor.name,
      action: 'analytics.trend_report.offline',
      targetType: 'trend_report',
      targetId: id,
      reason: reason ?? undefined,
    });
    return this.toDetail(updated, updated.statistics as unknown as StudentAnalysisSummary);
  }

  // ---------------------------------------------------------------------------
  // 学生端（F11-09 发布闭环 / F12-03 P17b 查看）：仅聚合内容
  // ---------------------------------------------------------------------------

  async listPublished(): Promise<TrendReportListItem[]> {
    const reports = await this.prisma.trendReport.findMany({
      where: { status: 'PUBLISHED' },
      orderBy: { publishedAt: 'desc' },
    });
    return reports.map((report) => this.toListItem(report));
  }

  async getPublished(id: string): Promise<TrendReportDetail> {
    const report = await this.prisma.trendReport.findUnique({ where: { id } });
    if (!report || report.status !== 'PUBLISHED') {
      throw new NotFoundException('报告不存在或未发布');
    }
    return this.toDetail(report, report.statistics as unknown as StudentAnalysisSummary);
  }

  // ---------------------------------------------------------------------------

  private toListItem(report: {
    id: string;
    title: string;
    graduationYear: number;
    colleges: string[];
    majors: string[];
    status: string;
    version: number;
    aiSource: string | null;
    publishedAt: Date | null;
    offlineAt: Date | null;
    createdAt: Date;
  }): TrendReportListItem {
    return {
      id: report.id,
      title: report.title,
      graduationYear: report.graduationYear,
      colleges: report.colleges,
      majors: report.majors,
      status: report.status,
      version: report.version,
      aiSource: report.aiSource,
      publishedAt: report.publishedAt?.toISOString() ?? null,
      offlineAt: report.offlineAt?.toISOString() ?? null,
      createdAt: report.createdAt.toISOString(),
    };
  }

  private toDetail(
    report: {
      id: string;
      title: string;
      graduationYear: number;
      colleges: string[];
      majors: string[];
      status: string;
      version: number;
      aiSource: string | null;
      publishedAt: Date | null;
      publishedByName: string | null;
      offlineAt: Date | null;
      offlineReason: string | null;
      aiSummary: string | null;
      createdAt: Date;
      statistics: unknown;
    },
    statistics?: StudentAnalysisSummary,
  ): TrendReportDetail {
    return {
      ...this.toListItem(report),
      statistics: statistics ?? (report.statistics as unknown as StudentAnalysisSummary),
      aiSummary: report.aiSummary,
      generatedAt: report.createdAt.toISOString(),
      publishedByName: report.publishedByName,
      offlineReason: report.offlineReason,
    };
  }
}
