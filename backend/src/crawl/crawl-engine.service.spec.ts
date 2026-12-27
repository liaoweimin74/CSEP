import { ConfigService } from '@nestjs/config';
import type { CrawlSource } from '@prisma/client';
import type { AppConfig } from '../config/app.config';
import { CrawlEngineService, DEFAULT_LOW_CONFIDENCE_THRESHOLD } from './crawl-engine.service';
import { CrawlAlertService } from './crawl-alert.service';
import { CrawlHttpService } from './crawl-http.service';

/** 构造测试抓取源（JSON 规则，限速 0 避免等待） */
function makeSource(ruleOverride: Record<string, unknown> = {}): CrawlSource {
  return {
    id: 'src-1',
    name: '国家大学生就业服务平台',
    baseUrl: 'https://jobs.example.gov.cn',
    sourceType: 'GOVERNMENT',
    rule: {
      type: 'JSON',
      listPath: 'data.list',
      externalIdPath: 'id',
      fields: {
        title: 'positionName',
        companyName: 'corpName',
        salaryText: 'salary',
        location: 'workPlace',
      },
      ...ruleOverride,
    },
    enabled: true,
    cronExpression: '0 2 * * *',
    rateLimitMs: 0,
    complianceStatus: 'PASSED',
    complianceCheckedAt: new Date(),
    complianceNote: null,
    lastCrawlAt: null,
    lastCrawlStatus: null,
    lastSuccessAt: null,
    lastErrorMessage: null,
    createdById: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  } as CrawlSource;
}

describe('CrawlEngineService（F5-05/06/07/08/10 抓取执行编排）', () => {
  let service: CrawlEngineService;
  let prisma: {
    crawlLog: { create: jest.Mock; update: jest.Mock };
    crawlSource: { update: jest.Mock };
    job: { findFirst: jest.Mock; create: jest.Mock; update: jest.Mock };
    systemConfig: { findUnique: jest.Mock };
  };
  let http: { fetchJson: jest.Mock; fetchText: jest.Mock };
  let alert: { notifyCrawlFailure: jest.Mock };

  beforeEach(() => {
    jest.clearAllMocks();
    prisma = {
      crawlLog: {
        create: jest.fn().mockResolvedValue({ id: 'log-1' }),
        update: jest.fn().mockResolvedValue({ id: 'log-1' }),
      },
      crawlSource: { update: jest.fn().mockResolvedValue({}) },
      job: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn(), update: jest.fn() },
      systemConfig: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    http = { fetchJson: jest.fn(), fetchText: jest.fn() };
    alert = { notifyCrawlFailure: jest.fn().mockResolvedValue(undefined) };
    const config = { get: jest.fn() } as unknown as ConfigService<AppConfig>;
    service = new CrawlEngineService(
      prisma as never,
      http as unknown as CrawlHttpService,
      alert as unknown as CrawlAlertService,
      config,
    );
  });

  const highConfidenceItem = {
    id: 'JOB-1',
    positionName: 'Java 开发工程师',
    corpName: '某某科技公司',
    salary: '15k-25k',
    workPlace: '北京市海淀区',
  };

  it('新岗位且置信度达标：直接发布入库（PUBLISHED），日志 SUCCESS 计数正确', async () => {
    http.fetchJson.mockResolvedValue({ data: { list: [highConfidenceItem] } });

    const summary = await service.runCrawl(makeSource(), 'SCHEDULED');

    expect(summary.status).toBe('SUCCESS');
    expect(summary.totalCount).toBe(1);
    expect(summary.successCount).toBe(1);
    expect(summary.newJobCount).toBe(1);
    expect(summary.lowConfidenceCount).toBe(0);
    expect(summary.errorMessage).toBeNull();

    expect(prisma.job.create).toHaveBeenCalledTimes(1);
    const created = prisma.job.create.mock.calls[0][0].data;
    expect(created.status).toBe('PUBLISHED');
    expect(created.needsManualReview).toBe(false);
    expect(created.sourceType).toBe('CRAWLED');
    expect(created.crawlSourceId).toBe('src-1');
    expect(created.sourceExternalId).toBe('JOB-1');
    expect(created.salaryMin).toBe(15000);
    expect(created.salaryMax).toBe(25000);
    expect(created.publishedAt).toBeInstanceOf(Date);
  });

  it('同一来源同一外部 ID 已存在 → 更新既有记录（updatedCount），不新建', async () => {
    http.fetchJson.mockResolvedValue({ data: { list: [highConfidenceItem] } });
    prisma.job.findFirst.mockResolvedValue({ id: 'job-9', status: 'PUBLISHED' });

    const summary = await service.runCrawl(makeSource(), 'SCHEDULED');

    expect(summary.updatedCount).toBe(1);
    expect(summary.newJobCount).toBe(0);
    expect(prisma.job.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'job-9' } }),
    );
    expect(prisma.job.create).not.toHaveBeenCalled();
  });

  it('企业+岗位名+地点指纹命中 → 判重跳过（duplicateCount），保留既有记录（F5-08）', async () => {
    http.fetchJson.mockResolvedValue({ data: { list: [highConfidenceItem] } });
    // 第一次 findFirst（外部 ID 未命中）返回 null，第二次（指纹）命中
    prisma.job.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'job-7', status: 'PUBLISHED' });

    const summary = await service.runCrawl(makeSource(), 'SCHEDULED');

    expect(summary.duplicateCount).toBe(1);
    expect(prisma.job.update).not.toHaveBeenCalled();
    expect(prisma.job.create).not.toHaveBeenCalled();
    // 指纹查询条件：企业 + 岗位名 + 地点（F5-08 口径）
    const where = prisma.job.findFirst.mock.calls[1][0].where;
    expect(where.companyName).toBe('某某科技公司');
    expect(where.title).toBe('Java 开发工程师');
    expect(where.location).toBe('北京市海淀区');
  });

  it('低置信度记录 → 待人工核对（PENDING_REVIEW + needsManualReview），核对前不入库（F5-07）', async () => {
    http.fetchJson.mockResolvedValue({
      // 仅岗位名+企业（0.5）与地点（+0.15）命中，缺薪资/职责/城市/技能 → 0.65 < 0.7
      data: {
        list: [{ id: 'JOB-2', positionName: '前端开发', corpName: '某公司', workPlace: '上海市' }],
      },
    });

    const summary = await service.runCrawl(makeSource(), 'SCHEDULED');

    expect(summary.status).toBe('SUCCESS');
    expect(summary.lowConfidenceCount).toBe(1);
    expect(prisma.job.create).toHaveBeenCalledTimes(1);
    const created = prisma.job.create.mock.calls[0][0].data;
    expect(created.status).toBe('PENDING_REVIEW');
    expect(created.needsManualReview).toBe(true);
    expect(created.publishedAt).toBeNull();
    expect(Number(created.crawlConfidence)).toBeLessThan(DEFAULT_LOW_CONFIDENCE_THRESHOLD);
  });

  it('必填字段缺失（无岗位名）→ 解析失败计数，日志 PARTIAL（F5-10）', async () => {
    http.fetchJson.mockResolvedValue({
      data: { list: [{ id: 'JOB-3', corpName: '某公司', workPlace: '上海市' }] },
    });

    const summary = await service.runCrawl(makeSource(), 'SCHEDULED');

    expect(summary.status).toBe('PARTIAL');
    expect(summary.failedCount).toBe(1);
    expect(summary.successCount).toBe(0);
    expect(prisma.job.create).not.toHaveBeenCalled();
    expect(prisma.crawlLog.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'log-1' },
        data: expect.objectContaining({
          status: 'PARTIAL',
          failedCount: 1,
          detail: expect.anything(),
        }),
      }),
    );
  });

  it('抓取整体失败 → 日志 FAILED + 失败原因 + 告警就业办（F5-09），不写岗位（保留上一版数据）', async () => {
    http.fetchJson.mockRejectedValue(new Error('HTTP 503'));

    const summary = await service.runCrawl(makeSource(), 'SCHEDULED');

    expect(summary.status).toBe('FAILED');
    expect(summary.errorMessage).toContain('HTTP 503');
    expect(prisma.job.create).not.toHaveBeenCalled();
    expect(prisma.job.update).not.toHaveBeenCalled();
    expect(prisma.crawlLog.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'FAILED',
          errorMessage: expect.stringContaining('HTTP 503'),
        }),
      }),
    );
    expect(prisma.crawlSource.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          lastCrawlStatus: 'FAILED',
          lastErrorMessage: expect.stringContaining('HTTP 503'),
        }),
      }),
    );
    expect(alert.notifyCrawlFailure).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceId: 'src-1',
        logId: 'log-1',
        errorMessage: expect.stringContaining('HTTP 503'),
      }),
    );
  });

  it('listPath 未取到数组 → 视为抓取失败', async () => {
    http.fetchJson.mockResolvedValue({ data: { list: 'not-an-array' } });

    const summary = await service.runCrawl(makeSource(), 'SCHEDULED');

    expect(summary.status).toBe('FAILED');
    expect(summary.errorMessage).toContain('listPath');
    expect(alert.notifyCrawlFailure).toHaveBeenCalled();
  });

  it('REGEX 规则整页抓取为单条记录', async () => {
    const source = makeSource({
      type: 'REGEX',
      listPath: undefined,
      fields: {
        title: '<h1>([^<]+)</h1>',
        companyName: '单位：([^<]+)<',
        salaryText: '月薪(\\d+)元',
        location: '地点：([^<]+)<',
      },
    });
    http.fetchText.mockResolvedValue(
      '<h1>招聘公告</h1><p>单位：某研究院<</p><p>月薪8000元</p><p>地点：上海市<</p>',
    );

    const summary = await service.runCrawl(source, 'MANUAL');

    expect(summary.status).toBe('SUCCESS');
    expect(summary.totalCount).toBe(1);
    expect(summary.newJobCount).toBe(1);
    expect(http.fetchText).toHaveBeenCalledWith('https://jobs.example.gov.cn');
  });

  it('system_configs 配置的阈值优先于默认值（crawl.low_confidence_threshold）', async () => {
    prisma.systemConfig.findUnique.mockResolvedValue({
      key: 'crawl.low_confidence_threshold',
      value: 0.9,
    });
    // 岗位名+企业+地点+薪资 = 0.8：≥ 默认阈值但 < 0.9，验证 DB 配置优先
    http.fetchJson.mockResolvedValue({
      data: {
        list: [
          {
            id: 'JOB-4',
            positionName: '测试',
            corpName: '某公司',
            workPlace: '广州市',
            salary: '10k-15k',
          },
        ],
      },
    });

    const summary = await service.runCrawl(makeSource(), 'SCHEDULED');

    expect(prisma.systemConfig.findUnique).toHaveBeenCalledWith({
      where: { key: 'crawl.low_confidence_threshold' },
    });
    expect(summary.lowConfidenceCount).toBe(1);
    expect(summary.newJobCount).toBe(0);
  });

  it('成功后回写来源最近抓取状态（lastCrawlAt/lastCrawlStatus/lastSuccessAt）', async () => {
    http.fetchJson.mockResolvedValue({ data: { list: [highConfidenceItem] } });

    await service.runCrawl(makeSource(), 'SCHEDULED');

    expect(prisma.crawlSource.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'src-1' },
        data: expect.objectContaining({ lastCrawlStatus: 'SUCCESS', lastErrorMessage: null }),
      }),
    );
    const data = prisma.crawlSource.update.mock.calls[0][0].data;
    expect(data.lastSuccessAt).toBeInstanceOf(Date);
    expect(data.lastCrawlAt).toBeInstanceOf(Date);
  });
});
