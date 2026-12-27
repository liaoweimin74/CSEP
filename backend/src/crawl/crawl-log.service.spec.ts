import { NotFoundException } from '@nestjs/common';
import { CrawlLogService } from './crawl-log.service';

function makeLog() {
  return {
    id: 'log-1',
    sourceId: 'src-1',
    sourceName: '国家大学生就业服务平台',
    status: 'FAILED',
    triggeredBy: 'SCHEDULED',
    startedAt: new Date('2026-12-27T02:00:00Z'),
    finishedAt: new Date('2026-12-27T02:00:05Z'),
    durationMs: 5000,
    totalCount: 10,
    successCount: 0,
    failedCount: 10,
    newJobCount: 0,
    updatedCount: 0,
    duplicateCount: 0,
    lowConfidenceCount: 0,
    errorMessage: 'HTTP 503',
    detail: [{ index: 0, outcome: 'INVALID', message: '岗位名称/企业名称/工作地点缺失' }],
    createdAt: new Date(),
  };
}

describe('CrawlLogService（F5-10 抓取日志）', () => {
  let service: CrawlLogService;
  let prisma: {
    crawlLog: { findUnique: jest.Mock; count: jest.Mock; findMany: jest.Mock };
    $transaction: jest.Mock;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    prisma = {
      crawlLog: { findUnique: jest.fn(), count: jest.fn(), findMany: jest.fn() },
      $transaction: jest.fn(async (ops: unknown[]) => ops),
    };
    service = new CrawlLogService(prisma as never);
  });

  it('列表分页与筛选透传（状态/来源）', async () => {
    prisma.$transaction.mockResolvedValue([1, [makeLog()]]);

    const result = await service.list({
      status: 'FAILED',
      sourceId: 'src-1',
      page: 2,
      pageSize: 10,
    });

    expect(result.total).toBe(1);
    expect(result.page).toBe(2);
    expect(result.items[0].status).toBe('FAILED');
    expect(result.items[0].errorMessage).toBe('HTTP 503');
    expect(prisma.crawlLog.count.mock.calls[0][0]).toEqual({
      where: { status: 'FAILED', sourceId: 'src-1' },
    });
    expect(prisma.crawlLog.findMany.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        where: { status: 'FAILED', sourceId: 'src-1' },
        orderBy: { startedAt: 'desc' },
        skip: 10,
        take: 10,
      }),
    );
  });

  it('详情含逐条失败明细（可追溯）', async () => {
    prisma.crawlLog.findUnique.mockResolvedValue(makeLog());

    const detail = await service.get('log-1');

    expect(detail.status).toBe('FAILED');
    expect(detail.detail).toEqual([{ index: 0, outcome: 'INVALID', message: expect.any(String) }]);
    expect(detail.durationMs).toBe(5000);
  });

  it('日志不存在返回 404', async () => {
    prisma.crawlLog.findUnique.mockResolvedValue(null);
    await expect(service.get('log-404')).rejects.toThrow(NotFoundException);
  });
});
