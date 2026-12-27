import { BadRequestException, NotFoundException } from '@nestjs/common';
import { CrawlReviewService } from './crawl-review.service';
import { MatchQueueService } from '../match/queue/match-queue.service';

function makeJob() {
  return {
    id: 'job-1',
    title: 'Java 开发工程师',
    companyName: '某某科技公司',
    description: '',
    salaryMin: null,
    salaryMax: null,
    location: '北京市海淀区',
    city: null,
    educationRequirement: 'ANY',
    majorRequirement: null,
    skillTags: [],
    employmentType: 'FULL_TIME',
    headcount: null,
    deadline: null,
    sourceType: 'CRAWLED' as const,
    status: 'PENDING_REVIEW' as const,
    needsManualReview: true,
    crawlConfidence: 0.6,
    crawledAt: new Date(),
    createdAt: new Date(),
    rejectionReason: null,
    publishedAt: null,
  };
}

const admin = { id: 'admin-1', name: '就业办管理员' };

describe('CrawlReviewService（F5-07 低置信度人工核对）', () => {
  let service: CrawlReviewService;
  let prisma: {
    job: { findUnique: jest.Mock; update: jest.Mock };
    $transaction: jest.Mock;
    auditLog: { create: jest.Mock };
  };
  let matchQueue: { enqueueJobChanged: jest.Mock };

  beforeEach(() => {
    jest.clearAllMocks();
    prisma = {
      job: {
        findUnique: jest.fn(),
        update: jest.fn().mockResolvedValue({ id: 'job-1', status: 'PUBLISHED' }),
      },
      $transaction: jest.fn(async (ops: unknown[]) => ops),
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    };
    matchQueue = { enqueueJobChanged: jest.fn() };
    service = new CrawlReviewService(prisma as never, matchQueue as unknown as MatchQueueService);
  });

  describe('review', () => {
    it('核对通过：发布入库（PUBLISHED）、退出待核对、置信度置满并触发匹配重算', async () => {
      prisma.job.findUnique.mockResolvedValue(makeJob());

      const result = await service.review('job-1', { action: 'APPROVE' }, admin);

      expect(result.status).toBe('PUBLISHED');
      const data = prisma.job.update.mock.calls[0][0].data;
      expect(data.status).toBe('PUBLISHED');
      expect(data.needsManualReview).toBe(false);
      expect(data.publishedAt).toBeInstanceOf(Date);
      expect(Number(data.crawlConfidence)).toBe(1);
      expect(matchQueue.enqueueJobChanged).toHaveBeenCalledWith('job-1', 'crawl_review.approve');
    });

    it('核对通过并修正字段：修正内容一并落库', async () => {
      prisma.job.findUnique.mockResolvedValue(makeJob());

      await service.review(
        'job-1',
        {
          action: 'APPROVE',
          corrections: { salaryMin: 12000, salaryMax: 18000, city: '北京' },
        },
        admin,
      );

      const data = prisma.job.update.mock.calls[0][0].data;
      expect(data.salaryMin).toBe(12000);
      expect(data.salaryMax).toBe(18000);
      expect(data.city).toBe('北京');
      expect(data.title).toBe('Java 开发工程师'); // 未修正字段保留解析结果
    });

    it('修正薪资上限低于下限拒绝', async () => {
      prisma.job.findUnique.mockResolvedValue(makeJob());
      await expect(
        service.review(
          'job-1',
          { action: 'APPROVE', corrections: { salaryMin: 20000, salaryMax: 10000 } },
          admin,
        ),
      ).rejects.toThrow(/薪资上限不能低于薪资下限/);
    });

    it('驳回：状态 REJECTED + 理由必填', async () => {
      prisma.job.findUnique.mockResolvedValue(makeJob());
      prisma.job.update.mockResolvedValue({ id: 'job-1', status: 'REJECTED' });

      const result = await service.review(
        'job-1',
        { action: 'REJECT', reason: '解析内容与原文不符' },
        admin,
      );

      expect(result.status).toBe('REJECTED');
      const data = prisma.job.update.mock.calls[0][0].data;
      expect(data.rejectionReason).toBe('解析内容与原文不符');
      expect(data.needsManualReview).toBe(false);
      expect(matchQueue.enqueueJobChanged).toHaveBeenCalledWith('job-1', 'crawl_review.reject');
    });

    it('驳回缺理由拒绝', async () => {
      prisma.job.findUnique.mockResolvedValue(makeJob());
      await expect(service.review('job-1', { action: 'REJECT' }, admin)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('非待核对岗位（已核对/非抓取）返回 404 语义', async () => {
      prisma.job.findUnique.mockResolvedValue({ ...makeJob(), needsManualReview: false });
      await expect(service.review('job-1', { action: 'APPROVE' }, admin)).rejects.toThrow(
        NotFoundException,
      );
    });
  });
});
