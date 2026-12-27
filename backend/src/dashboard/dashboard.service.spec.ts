/**
 * T16 DashboardService 单元测试（Prisma 打桩，无真实数据库）：
 * - 指标卡计数与抓取成功率口径（成功/已完成，2 位小数；无记录为 null）；
 * - 投递趋势：近 14 天逐日分桶、无投递日补 0、日期升序；
 * - 匹配度分布：四档边界（40/60/80）与字符串 Decimal 归一化；
 * - 岗位来源占比：缺失来源补 0；
 * - 热门岗位方向：空意向过滤、计数透传；
 * - 近期动态：三类事件合并、按时间倒序、截取前 10 条。
 */
import { DashboardService, RECENT_ACTIVITY_LIMIT, TREND_DAYS, dayKey } from './dashboard.service';

function makePrismaMock() {
  return {
    user: { count: jest.fn() },
    enterprise: { count: jest.fn() },
    job: { count: jest.fn(), groupBy: jest.fn() },
    application: { count: jest.fn(), findMany: jest.fn() },
    matchResult: { count: jest.fn(), findMany: jest.fn() },
    student: { groupBy: jest.fn() },
    auditLog: { findMany: jest.fn() },
    crawlLog: { groupBy: jest.fn(), findMany: jest.fn() },
  };
}

function mockCounts(prisma: ReturnType<typeof makePrismaMock>) {
  prisma.user.count.mockResolvedValue(120);
  prisma.enterprise.count.mockResolvedValue(35);
  prisma.job.count.mockResolvedValue(210);
  prisma.application.count.mockResolvedValue(460);
  prisma.matchResult.count.mockResolvedValue(890);
}

function mockEmptyFeeds(prisma: ReturnType<typeof makePrismaMock>) {
  prisma.application.findMany.mockResolvedValue([]);
  prisma.auditLog.findMany.mockResolvedValue([]);
  prisma.crawlLog.findMany.mockResolvedValue([]);
}

describe('DashboardService（F8-01 数据看板）', () => {
  let service: DashboardService;
  let prisma: ReturnType<typeof makePrismaMock>;

  beforeEach(() => {
    prisma = makePrismaMock();
    service = new DashboardService(prisma as never);
  });

  describe('指标卡与抓取成功率', () => {
    it('透传各类计数，抓取成功率=成功/已完成并保留 2 位小数', async () => {
      mockCounts(prisma);
      mockEmptyFeeds(prisma);
      prisma.job.groupBy.mockResolvedValue([]);
      prisma.student.groupBy.mockResolvedValue([]);
      prisma.matchResult.findMany.mockResolvedValue([]);
      prisma.crawlLog.groupBy.mockResolvedValue([
        { status: 'SUCCESS', _count: { _all: 7 } },
        { status: 'FAILED', _count: { _all: 3 } },
        { status: 'PARTIAL', _count: { _all: 2 } },
        { status: 'RUNNING', _count: { _all: 5 } },
      ]);

      const stats = await service.getStats();

      expect(stats.metrics).toEqual({
        students: 120,
        enterprises: 35,
        jobs: 210,
        applications: 460,
        matches: 890,
        crawlSuccessRate: 58.33,
        crawlSuccessRuns: 7,
        crawlFinishedRuns: 12,
      });
    });

    it('无抓取记录时成功率为 null（RUNNING/PENDING 不计入完成口径）', async () => {
      mockCounts(prisma);
      mockEmptyFeeds(prisma);
      prisma.job.groupBy.mockResolvedValue([]);
      prisma.student.groupBy.mockResolvedValue([]);
      prisma.matchResult.findMany.mockResolvedValue([]);
      prisma.crawlLog.groupBy.mockResolvedValue([{ status: 'RUNNING', _count: { _all: 2 } }]);

      const stats = await service.getStats();

      expect(stats.metrics.crawlSuccessRate).toBeNull();
      expect(stats.metrics.crawlFinishedRuns).toBe(0);
    });
  });

  describe('投递趋势', () => {
    it('近 14 天逐日分桶、无投递日补 0、按日期升序', async () => {
      mockCounts(prisma);
      mockEmptyFeeds(prisma);
      prisma.job.groupBy.mockResolvedValue([]);
      prisma.student.groupBy.mockResolvedValue([]);
      prisma.matchResult.findMany.mockResolvedValue([]);
      prisma.crawlLog.groupBy.mockResolvedValue([]);

      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const yesterday = new Date(today);
      yesterday.setDate(yesterday.getDate() - 1);
      const tenDaysAgo = new Date(today);
      tenDaysAgo.setDate(tenDaysAgo.getDate() - 10);
      const outOfRange = new Date(today);
      outOfRange.setDate(outOfRange.getDate() - 13);
      outOfRange.setHours(-1, 0, 0, 0); // 第 14 天窗口之前的时刻

      prisma.application.findMany.mockResolvedValue([
        { createdAt: today },
        { createdAt: new Date(today.getTime() + 3600_000) },
        { createdAt: yesterday },
        { createdAt: tenDaysAgo },
        { createdAt: outOfRange },
      ]);

      const stats = await service.getStats();

      expect(stats.applicationTrend).toHaveLength(TREND_DAYS);
      expect(stats.applicationTrend[TREND_DAYS - 1]).toEqual({
        day: dayKey(today),
        count: 2,
      });
      expect(stats.applicationTrend[TREND_DAYS - 2]).toEqual({
        day: dayKey(yesterday),
        count: 1,
      });
      expect(stats.applicationTrend[3]).toEqual({ day: dayKey(tenDaysAgo), count: 1 });
      expect(stats.applicationTrend[0].count).toBe(0);
      // 查询 where 只取近 14 天起点之后的数据
      const arg = prisma.application.findMany.mock.calls[0][0];
      expect(arg.where.createdAt.gte.getHours()).toBe(0);
      expect(arg.where.createdAt.gte.getDate()).toBe(
        new Date(new Date().setHours(0, 0, 0, 0) - (TREND_DAYS - 1) * 86_400_000).getDate(),
      );
    });
  });

  describe('匹配度分布', () => {
    it('按 <40 / 40-59 / 60-79 / ≥80 四档计数（字符串 Decimal 归一化）', async () => {
      mockCounts(prisma);
      mockEmptyFeeds(prisma);
      prisma.job.groupBy.mockResolvedValue([]);
      prisma.student.groupBy.mockResolvedValue([]);
      prisma.crawlLog.groupBy.mockResolvedValue([]);
      prisma.matchResult.findMany.mockResolvedValue([
        { matchScore: '35.00' },
        { matchScore: 40 },
        { matchScore: '59.99' },
        { matchScore: '60.00' },
        { matchScore: '79.99' },
        { matchScore: 80 },
        { matchScore: '95.50' },
        { matchScore: 'abc' },
      ]);

      const stats = await service.getStats();

      expect(stats.matchScoreDistribution.map((b) => b.count)).toEqual([1, 2, 2, 2]);
      expect(stats.matchScoreDistribution.map((b) => b.label)).toEqual([
        '匹配度偏低（<40）',
        '匹配度一般（40-59）',
        '较为匹配（60-79）',
        '高度匹配（≥80）',
      ]);
    });
  });

  describe('岗位来源占比', () => {
    it('按 sourceType 计数，缺失来源补 0', async () => {
      mockCounts(prisma);
      mockEmptyFeeds(prisma);
      prisma.student.groupBy.mockResolvedValue([]);
      prisma.matchResult.findMany.mockResolvedValue([]);
      prisma.crawlLog.groupBy.mockResolvedValue([]);
      prisma.job.groupBy.mockResolvedValue([{ sourceType: 'CRAWLED', _count: { _all: 65 } }]);

      const stats = await service.getStats();

      expect(stats.jobSourceDistribution).toEqual([
        { sourceType: 'MANUAL', label: '手工发布', count: 0 },
        { sourceType: 'CRAWLED', label: '抓取', count: 65 },
      ]);
    });
  });

  describe('热门岗位方向', () => {
    it('过滤空意向并透传 Top N 计数', async () => {
      mockCounts(prisma);
      mockEmptyFeeds(prisma);
      prisma.job.groupBy.mockResolvedValue([]);
      prisma.matchResult.findMany.mockResolvedValue([]);
      prisma.crawlLog.groupBy.mockResolvedValue([]);
      prisma.student.groupBy.mockResolvedValue([
        { expectedJobDirection: '后端开发', _count: { _all: 42 } },
        { expectedJobDirection: null, _count: { _all: 7 } },
        { expectedJobDirection: '数据分析', _count: { _all: 18 } },
      ]);

      const stats = await service.getStats();

      expect(stats.hotDirections).toEqual([
        { direction: '后端开发', count: 42 },
        { direction: '数据分析', count: 18 },
      ]);
      expect(prisma.student.groupBy.mock.calls[0][0].take).toBe(8);
    });
  });

  describe('近期动态', () => {
    it('合并投递/审计/抓取事件并按时间倒序截取前 10 条', async () => {
      mockCounts(prisma);
      prisma.job.groupBy.mockResolvedValue([]);
      prisma.student.groupBy.mockResolvedValue([]);
      prisma.matchResult.findMany.mockResolvedValue([]);
      prisma.crawlLog.groupBy.mockResolvedValue([]);

      const base = new Date('2026-12-20T10:00:00Z');
      const at = (minutes: number) => new Date(base.getTime() + minutes * 60_000);
      prisma.application.findMany.mockResolvedValue(
        Array.from({ length: 8 }, (_, i) => ({
          createdAt: at(i),
          student: { name: `学生${i}` },
          job: { title: `岗位${i}` },
        })),
      );
      prisma.auditLog.findMany.mockResolvedValue([
        {
          action: 'user.review.approve',
          actorName: '就业办老师',
          targetType: 'user',
          createdAt: at(100),
        },
        { action: 'job.publish', actorName: null, targetType: null, createdAt: at(90) },
      ]);
      prisma.crawlLog.findMany.mockResolvedValue([
        { sourceName: '国家大学生就业服务平台', status: 'SUCCESS', startedAt: at(200) },
      ]);

      const stats = await service.getStats();
      const items = stats.recentActivities;

      expect(items).toHaveLength(Math.min(RECENT_ACTIVITY_LIMIT, 8 + 2 + 1));
      expect(items[0]).toEqual({
        type: 'CRAWL',
        title: '国家大学生就业服务平台 抓取任务 SUCCESS',
        detail: null,
        at: at(200),
      });
      expect(items[1]).toEqual({
        type: 'AUDIT',
        title: '审计事件 user.review.approve',
        detail: '就业办老师 · user',
        at: at(100),
      });
      expect(items[2]).toEqual({
        type: 'AUDIT',
        title: '审计事件 job.publish',
        detail: '系统',
        at: at(90),
      });
      const applicationItems = items.filter((i) => i.type === 'APPLICATION');
      expect(applicationItems[0].title).toBe('学生7 投递「岗位7」');
      // 只保留最近 10 条：8 条投递中最早的 1 条被挤出
      expect(applicationItems).toHaveLength(7);
    });
  });
});
