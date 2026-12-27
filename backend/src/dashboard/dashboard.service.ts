/**
 * 数据看板（T16 / F8-01 / 原型 P40）统计口径：
 * - 指标卡：注册学生数、企业数、岗位数、投递数、匹配数、抓取成功率；
 * - 图表：投递趋势（近 14 天折线）、匹配度分布（柱状）、岗位来源占比（饼图）、
 *   热门岗位方向（学生求职意向 Top N 条形）；
 * - 近期动态：投递 / 审核日志 / 抓取日志三类事件按时间倒序合并取前 N 条。
 * 只读统计接口，逐条聚合查询不做事务包裹（无写操作，允许读到的瞬时差异）。
 */
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/** 投递趋势统计天数（近 14 天，含当天） */
export const TREND_DAYS = 14;
/** 热门岗位方向（学生求职意向）条数 */
export const HOT_DIRECTION_LIMIT = 8;
/** 近期动态条数 */
export const RECENT_ACTIVITY_LIMIT = 10;

/** 指标卡 */
export interface DashboardMetrics {
  /** 注册学生数（users.role = STUDENT，含各账号状态） */
  students: number;
  /** 入驻企业数 */
  enterprises: number;
  /** 岗位数（含各状态） */
  jobs: number;
  /** 投递数 */
  applications: number;
  /** 匹配数（match_results 总量） */
  matches: number;
  /** 抓取成功率（%）；已完成的抓取任务（成功/失败/部分成功）中完全成功的占比，无记录时为 null */
  crawlSuccessRate: number | null;
  /** 完全成功的抓取任务数（用于前端展示口径） */
  crawlSuccessRuns: number;
  /** 已完成的抓取任务总数（成功/失败/部分成功） */
  crawlFinishedRuns: number;
}

/** 投递趋势单日数据点（day = YYYY-MM-DD，当天本地时区） */
export interface ApplicationTrendPoint {
  day: string;
  count: number;
}

/** 匹配度分布桶（边界与前端 matchLevelLabel 档位一致） */
export interface MatchScoreBucket {
  label: string;
  min: number;
  max: number;
  count: number;
}

/** 岗位来源占比条目 */
export interface JobSourceBucket {
  sourceType: 'MANUAL' | 'CRAWLED';
  label: string;
  count: number;
}

/** 热门岗位方向条目（学生求职意向 Top N） */
export interface HotDirectionItem {
  direction: string;
  count: number;
}

/** 近期动态条目 */
export interface RecentActivityItem {
  type: 'APPLICATION' | 'AUDIT' | 'CRAWL';
  title: string;
  detail: string | null;
  at: Date;
}

/** GET /admin/dashboard 响应 */
export interface DashboardStats {
  metrics: DashboardMetrics;
  applicationTrend: ApplicationTrendPoint[];
  matchScoreDistribution: MatchScoreBucket[];
  jobSourceDistribution: JobSourceBucket[];
  hotDirections: HotDirectionItem[];
  recentActivities: RecentActivityItem[];
}

/** 本地日期 YYYY-MM-DD（避免 toISOString 的 UTC 偏移问题） */
export function dayKey(date: Date): string {
  const y = date.getFullYear();
  const m = `${date.getMonth() + 1}`.padStart(2, '0');
  const d = `${date.getDate()}`.padStart(2, '0');
  return `${y}-${m}-${d}`;
}

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async getStats(): Promise<DashboardStats> {
    const [
      students,
      enterprises,
      jobs,
      applications,
      matches,
      crawlStatusGroups,
      trendRows,
      matchScoreRows,
      sourceGroups,
      hotDirectionGroups,
      applicationFeed,
      auditFeed,
      crawlFeed,
    ] = await Promise.all([
      this.prisma.user.count({ where: { role: 'STUDENT' } }),
      this.prisma.enterprise.count(),
      this.prisma.job.count(),
      this.prisma.application.count(),
      this.prisma.matchResult.count(),
      this.prisma.crawlLog.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.application.findMany({
        where: { createdAt: { gte: this.trendStart() } },
        select: { createdAt: true },
      }),
      this.prisma.matchResult.findMany({ select: { matchScore: true } }),
      this.prisma.job.groupBy({ by: ['sourceType'], _count: { _all: true } }),
      this.prisma.student.groupBy({
        by: ['expectedJobDirection'],
        where: { expectedJobDirection: { not: null } },
        _count: { _all: true },
        orderBy: { _count: { expectedJobDirection: 'desc' } },
        take: HOT_DIRECTION_LIMIT,
      }),
      this.prisma.application.findMany({
        orderBy: { createdAt: 'desc' },
        take: RECENT_ACTIVITY_LIMIT,
        select: {
          createdAt: true,
          student: { select: { name: true } },
          job: { select: { title: true } },
        },
      }),
      this.prisma.auditLog.findMany({
        orderBy: { createdAt: 'desc' },
        take: RECENT_ACTIVITY_LIMIT,
        select: { action: true, actorName: true, targetType: true, createdAt: true },
      }),
      this.prisma.crawlLog.findMany({
        orderBy: { startedAt: 'desc' },
        take: RECENT_ACTIVITY_LIMIT,
        select: { sourceName: true, status: true, startedAt: true },
      }),
    ]);

    const metrics = this.buildMetrics(
      { students, enterprises, jobs, applications, matches },
      crawlStatusGroups,
    );

    return {
      metrics,
      applicationTrend: this.buildTrend(trendRows),
      matchScoreDistribution: this.buildMatchScoreDistribution(matchScoreRows),
      jobSourceDistribution: this.buildJobSourceDistribution(sourceGroups),
      hotDirections: hotDirectionGroups
        .filter((g) => g.expectedJobDirection !== null)
        .map((g) => ({
          direction: g.expectedJobDirection as string,
          count: g._count._all,
        })),
      recentActivities: this.buildRecentActivities(applicationFeed, auditFeed, crawlFeed),
    };
  }

  /** 近 14 天（含当天）零点起点 */
  private trendStart(): Date {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - (TREND_DAYS - 1));
    return start;
  }

  /** 抓取成功率：完全成功 / 已完成任务（成功+失败+部分成功），百分比保留 2 位 */
  private buildMetrics(
    counts: Pick<
      DashboardMetrics,
      'students' | 'enterprises' | 'jobs' | 'applications' | 'matches'
    >,
    crawlStatusGroups: Array<{ status: string; _count: { _all: number } }>,
  ): DashboardMetrics {
    const countOf = (status: string) =>
      crawlStatusGroups.find((g) => g.status === status)?._count._all ?? 0;
    const successRuns = countOf('SUCCESS');
    const finishedRuns = successRuns + countOf('FAILED') + countOf('PARTIAL');
    const rate =
      finishedRuns > 0 ? Math.round((successRuns / finishedRuns) * 100 * 100) / 100 : null;
    return {
      ...counts,
      crawlSuccessRate: rate,
      crawlSuccessRuns: successRuns,
      crawlFinishedRuns: finishedRuns,
    };
  }

  /** 近 14 天逐日投递量（无投递日补 0，按日期升序） */
  private buildTrend(rows: Array<{ createdAt: Date }>): ApplicationTrendPoint[] {
    const counts = new Map<string, number>();
    for (const row of rows) {
      const key = dayKey(row.createdAt);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const points: ApplicationTrendPoint[] = [];
    for (let i = TREND_DAYS - 1; i >= 0; i--) {
      const day = new Date();
      day.setHours(0, 0, 0, 0);
      day.setDate(day.getDate() - i);
      const key = dayKey(day);
      points.push({ day: key, count: counts.get(key) ?? 0 });
    }
    return points;
  }

  /**
   * 匹配度分布（0-100 分档，边界与 matchLevelLabel 一致）：
   * <40 匹配度偏低 / 40-59 匹配度一般 / 60-79 较为匹配 / >=80 高度匹配。
   */
  private buildMatchScoreDistribution(rows: Array<{ matchScore: unknown }>): MatchScoreBucket[] {
    const buckets: MatchScoreBucket[] = [
      { label: '匹配度偏低（<40）', min: 0, max: 39.99, count: 0 },
      { label: '匹配度一般（40-59）', min: 40, max: 59.99, count: 0 },
      { label: '较为匹配（60-79）', min: 60, max: 79.99, count: 0 },
      { label: '高度匹配（≥80）', min: 80, max: 100, count: 0 },
    ];
    for (const row of rows) {
      const score = Number(row.matchScore);
      if (!Number.isFinite(score)) continue;
      const index = buckets.findIndex((b) => score >= b.min && score <= b.max);
      if (index >= 0) buckets[index].count += 1;
    }
    return buckets;
  }

  /** 岗位来源占比（手工/抓取，缺失来源补 0） */
  private buildJobSourceDistribution(
    groups: Array<{ sourceType: string; _count: { _all: number } }>,
  ): JobSourceBucket[] {
    const countOf = (type: string) => groups.find((g) => g.sourceType === type)?._count._all ?? 0;
    return [
      { sourceType: 'MANUAL', label: '手工发布', count: countOf('MANUAL') },
      { sourceType: 'CRAWLED', label: '抓取', count: countOf('CRAWLED') },
    ];
  }

  /** 近期动态：投递 / 审核 / 抓取三类事件合并按时间倒序取前 N 条 */
  private buildRecentActivities(
    applications: Array<{
      createdAt: Date;
      student: { name: string } | null;
      job: { title: string } | null;
    }>,
    audits: Array<{
      action: string;
      actorName: string | null;
      targetType: string | null;
      createdAt: Date;
    }>,
    crawls: Array<{ sourceName: string | null; status: string; startedAt: Date }>,
  ): RecentActivityItem[] {
    const items: RecentActivityItem[] = [
      ...applications.map((row) => ({
        type: 'APPLICATION' as const,
        title: `${row.student?.name ?? '学生'} 投递「${row.job?.title ?? '未知岗位'}」`,
        detail: null,
        at: row.createdAt,
      })),
      ...audits.map((row) => ({
        type: 'AUDIT' as const,
        title: `审计事件 ${row.action}`,
        detail: [row.actorName ?? '系统', row.targetType].filter(Boolean).join(' · ') || null,
        at: row.createdAt,
      })),
      ...crawls.map((row) => ({
        type: 'CRAWL' as const,
        title: `${row.sourceName ?? '未知来源'} 抓取任务 ${row.status}`,
        detail: null,
        at: row.startedAt,
      })),
    ];
    return items.sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, RECENT_ACTIVITY_LIMIT);
  }
}
