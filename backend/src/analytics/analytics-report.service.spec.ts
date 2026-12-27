import { BadRequestException } from '@nestjs/common';
import { AnalyticsReportService } from './analytics-report.service';
import { AnalyticsAuditService } from './analytics-audit.service';
import type { StudentAnalysisSummary } from './analytics-stat.service';

type AnyDb = Record<string, any>;

const ACTOR = { id: 'admin-1', name: '就业办管理员', role: 'EMPLOYMENT_ADMIN' as const };

function makeSummary(total = 100, employmentRate = 90): StudentAnalysisSummary {
  return {
    kpi: {
      total,
      employed: Math.round((total * employmentRate) / 100),
      furtherStudy: 5,
      unemployed: total - Math.round((total * employmentRate) / 100) - 5,
      employmentRate,
      furtherStudyRate: 5,
      unemployedRate: 100 - employmentRate - 5,
      avgSalaryMin: 11000,
      avgSalaryMax: 16000,
    },
    destinationDistribution: [{ name: '就业', count: total }],
    industryDistribution: [{ name: '软件和信息技术服务业', count: 40 }],
    orgNatureDistribution: [],
    directionDistribution: [],
    regionDistribution: [{ region: '华东', count: 55, cities: [{ city: '杭州', count: 30 }] }],
    collegeComparison: [],
    yearlyTrend: [{ year: 2025, total, employmentRate, furtherStudyRate: 5, avgSalaryMin: null, avgSalaryMax: null, industryTop: null }],
  };
}

function makeDb() {
  const reports = new Map<string, Record<string, any>>();
  const notifications: Array<Record<string, unknown>> = [];
  let seq = 0;
  return {
    trendReport: {
      create: jest.fn().mockImplementation(({ data }) => {
        seq += 1;
        const row = {
          id: `report-${seq}`,
          version: 1,
          publishedAt: null,
          publishedById: null,
          publishedByName: null,
          offlineAt: null,
          offlineReason: null,
          createdAt: new Date('2026-12-01T00:00:00Z'),
          ...data,
        };
        reports.set(row.id, row);
        return Promise.resolve(row);
      }),
      findUnique: jest.fn().mockImplementation(({ where }) => Promise.resolve(reports.get(where.id) ?? null)),
      findMany: jest.fn().mockImplementation(({ where } = {}) => {
        const all = [...reports.values()];
        return Promise.resolve(
          where?.status ? all.filter((r) => r.status === where.status) : all,
        );
      }),
      update: jest.fn().mockImplementation(({ where, data }) => {
        const old = reports.get(where.id) ?? { version: 1 };
        const version = data.version?.increment
          ? (old.version ?? 1) + data.version.increment
          : (old.version ?? 1);
        const row = { ...old, ...data, version };
        reports.set(where.id, row);
        return Promise.resolve(row);
      }),
    },
    user: {
      findMany: jest.fn().mockResolvedValue([{ id: 'stu-1' }, { id: 'stu-2' }, { id: 'stu-3' }]),
    },
    notification: {
      createMany: jest.fn().mockImplementation(({ data }) => {
        notifications.push(...(data as Array<Record<string, unknown>>));
        return Promise.resolve({ count: data.length });
      }),
    },
    _notifications: notifications,
    _reports: reports,
  } as unknown as AnyDb;
}

function makeService(db: AnyDb, aiResult: { content: string; source: string } | null = null) {
  const statService = {
    getStudentAnalysis: jest.fn().mockResolvedValue(makeSummary()),
  };
  const aiSummary = {
    getSummary: jest
      .fn()
      .mockResolvedValue(
        aiResult ?? { content: '（AI 摘要暂不可用…）', source: 'STATISTICS_FALLBACK' },
      ),
  };
  const audit = new AnalyticsAuditService({ auditLog: { create: jest.fn() } } as never);
  const service = new AnalyticsReportService(db as never, statService as never, aiSummary as never, audit);
  return { service, statService, aiSummary };
}

describe('F11-08 趋势报告生成（AnalyticsReportService.generate）', () => {
  it('统计自动计算 + AI 摘要来源落库；降级时 aiSource=STATISTICS_FALLBACK', async () => {
    const db = makeDb();
    const { service } = makeService(db);
    const report = await service.generate(
      { graduationYear: 2025, colleges: ['计算机学院'] },
      ACTOR,
    );

    expect(report.status).toBe('DRAFT');
    expect(report.title).toBe('2025 届毕业生就业趋势报告');
    expect(report.graduationYear).toBe(2025);
    expect(report.colleges).toEqual(['计算机学院']);
    expect(report.statistics.kpi.total).toBe(100);
    expect(report.aiSource).toBe('STATISTICS_FALLBACK');
    expect(report.aiSummary).toContain('AI 摘要暂不可用');
  });

  it('AI 网关正常时 aiSource=AI', async () => {
    const db = makeDb();
    const { service } = makeService(db, { content: '2025 届就业率 90%，软件行业占比最高。', source: 'AI' });
    const report = await service.generate({ graduationYear: 2025 }, ACTOR);
    expect(report.aiSource).toBe('AI');
    expect(report.aiSummary).toContain('就业率 90%');
  });
});

describe('F11-09 发布管理（publish / offline）', () => {
  it('人工发布后写版本号、发布人与发布时间，并向全员学生站内推送', async () => {
    const db = makeDb();
    const { service } = makeService(db);
    const draft = await service.generate({ graduationYear: 2025 }, ACTOR);
    const published = await service.publish(draft.id, ACTOR);

    expect(published.status).toBe('PUBLISHED');
    expect(published.version).toBe(2);
    expect(published.publishedAt).toBeTruthy();
    expect(published.publishedByName).toBe('就业办管理员');
    expect(db.notification.createMany).toHaveBeenCalledTimes(1);
    expect(db._notifications).toHaveLength(3);
    expect(db._notifications[0]).toEqual(
      expect.objectContaining({
        userId: 'stu-1',
        type: 'SYSTEM',
        channel: 'IN_APP',
        title: expect.stringContaining('就业趋势报告发布'),
      }),
    );
  });

  it('重复发布被拒绝', async () => {
    const db = makeDb();
    const { service } = makeService(db);
    const draft = await service.generate({ graduationYear: 2025 }, ACTOR);
    await service.publish(draft.id, ACTOR);
    await expect(service.publish(draft.id, ACTOR)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('下架留痕（offlineAt/offlineReason），发布历史保留（version/publishedAt 不清除）', async () => {
    const db = makeDb();
    const { service } = makeService(db);
    const draft = await service.generate({ graduationYear: 2025 }, ACTOR);
    await service.publish(draft.id, ACTOR);
    const offline = await service.offline(draft.id, '数据口径更新', ACTOR);

    expect(offline.status).toBe('OFFLINE');
    expect(offline.offlineAt).toBeTruthy();
    expect(offline.offlineReason).toBe('数据口径更新');
    expect(offline.version).toBe(2);
    expect(offline.publishedAt).toBeTruthy();
    // 已下架报告不再出现在学生端已发布列表
    const publishedList = await service.listPublished();
    expect(publishedList).toHaveLength(0);
  });

  it('学生端仅可见已发布报告（聚合内容）', async () => {
    const db = makeDb();
    const { service } = makeService(db);
    const draft = await service.generate({ graduationYear: 2025 }, ACTOR);
    await service.generate({ graduationYear: 2024 }, ACTOR);

    expect(await service.listPublished()).toHaveLength(0);
    await service.publish(draft.id, ACTOR);
    const published = await service.listPublished();
    expect(published).toHaveLength(1);
    await expect(service.getPublished(draft.id)).resolves.toMatchObject({ status: 'PUBLISHED' });
    // 学生端聚合内容不含个人信息：明细（到人）字段不应出现在报告统计中
    const detail = await service.getPublished(draft.id);
    expect(JSON.stringify(detail.statistics)).not.toContain('studentNo');
    expect(JSON.stringify(detail.statistics)).not.toContain('nameCipher');
  });
});
