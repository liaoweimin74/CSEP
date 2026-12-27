import { ConfigService } from '@nestjs/config';
import type { CrawlSource } from '@prisma/client';
import type { AppConfig } from '../config/app.config';
import { CrawlEngineService } from './crawl-engine.service';
import { CrawlSchedulerService } from './crawl-scheduler.service';

function makeSource(overrides: Partial<CrawlSource> = {}): CrawlSource {
  return {
    id: 'src-1',
    name: '国家大学生就业服务平台',
    baseUrl: 'https://jobs.example.gov.cn',
    sourceType: 'GOVERNMENT',
    rule: { type: 'JSON', fields: { title: 'positionName' } },
    enabled: true,
    cronExpression: '0 2 * * *',
    rateLimitMs: 1000,
    complianceStatus: 'PASSED',
    complianceCheckedAt: null,
    complianceNote: null,
    lastCrawlAt: null,
    lastCrawlStatus: null,
    lastSuccessAt: null,
    lastErrorMessage: null,
    createdById: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as unknown as CrawlSource;
}

describe('CrawlSchedulerService（F5-05 定时抓取任务）', () => {
  let service: CrawlSchedulerService;
  let prisma: { crawlSource: { findMany: jest.Mock } };
  let engine: { runCrawl: jest.Mock };
  let config: { get: jest.Mock };

  beforeEach(() => {
    jest.clearAllMocks();
    prisma = { crawlSource: { findMany: jest.fn().mockResolvedValue([]) } };
    engine = { runCrawl: jest.fn().mockResolvedValue({ logId: 'log-1', status: 'SUCCESS' }) };
    config = { get: jest.fn(() => undefined) };
    service = new CrawlSchedulerService(
      prisma as never,
      engine as unknown as CrawlEngineService,
      config as unknown as ConfigService<AppConfig>,
    );
  });

  it('cron 命中当前分钟且已启用合规通过 → 触发定时抓取', async () => {
    prisma.crawlSource.findMany.mockResolvedValue([makeSource()]);
    // 2026-12-27 02:00 命中 0 2 * * *
    const now = new Date(2026, 11, 27, 2, 0, 0);

    const triggered = await service.runDueSources(now);

    expect(triggered).toEqual(['国家大学生就业服务平台']);
    expect(prisma.crawlSource.findMany).toHaveBeenCalledWith({
      where: { enabled: true, complianceStatus: 'PASSED' },
    });
    expect(engine.runCrawl).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'src-1' }),
      'SCHEDULED',
    );
  });

  it('cron 未命中不触发', async () => {
    prisma.crawlSource.findMany.mockResolvedValue([makeSource()]);
    const triggered = await service.runDueSources(new Date(2026, 11, 27, 3, 0, 0));
    expect(triggered).toEqual([]);
    expect(engine.runCrawl).not.toHaveBeenCalled();
  });

  it('仅调度「已启用且合规 PASSED」的来源（禁用源不参与定时抓取）', async () => {
    await service.runDueSources(new Date(2026, 11, 27, 2, 0, 0));
    expect(prisma.crawlSource.findMany).toHaveBeenCalledWith({
      where: { enabled: true, complianceStatus: 'PASSED' },
    });
  });

  it('单源执行异常不中断本轮其它来源', async () => {
    const failing = makeSource({ id: 'src-bad', name: '故障源' });
    const ok = makeSource({ id: 'src-ok', name: '正常源' });
    prisma.crawlSource.findMany.mockResolvedValue([failing, ok]);
    engine.runCrawl
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({ logId: 'log-2' });

    const triggered = await service.runDueSources(new Date(2026, 11, 27, 2, 0, 0));

    expect(triggered).toEqual(['正常源']);
    expect(engine.runCrawl).toHaveBeenCalledTimes(2);
  });

  it('CRAWL_SCHEDULER_ENABLED=false 时启动不建立心跳', () => {
    config = {
      get: jest.fn((key: string) => (key === 'crawlSchedulerEnabled' ? false : undefined)),
    };
    service = new CrawlSchedulerService(
      prisma as never,
      engine as unknown as CrawlEngineService,
      config as unknown as ConfigService<AppConfig>,
    );

    service.onModuleInit();

    // onModuleDestroy 后内部定时器已清空（未建立）
    expect(() => service.onModuleDestroy()).not.toThrow();
    expect(config.get).toHaveBeenCalledWith('crawlSchedulerEnabled');
  });

  it('onModuleDestroy 清理心跳定时器', () => {
    service.onModuleInit();
    expect(() => service.onModuleDestroy()).not.toThrow();
  });
});
