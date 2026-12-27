import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { CrawlSource } from '@prisma/client';
import { CrawlSourceService } from './crawl-source.service';
import { CrawlComplianceService } from './crawl-compliance.service';
import { CrawlEngineService } from './crawl-engine.service';
import type { CrawlSourceUpsertDto } from './dto/crawl.dto';

function makeDto(overrides: Partial<CrawlSourceUpsertDto> = {}): CrawlSourceUpsertDto {
  return {
    name: '国家大学生就业服务平台',
    baseUrl: 'https://jobs.example.gov.cn',
    sourceType: 'GOVERNMENT',
    rule: { type: 'JSON', listPath: 'data.list', fields: { title: 'positionName' } },
    ...overrides,
  } as CrawlSourceUpsertDto;
}

function makeSource(overrides: Partial<CrawlSource> = {}): CrawlSource {
  return {
    id: 'src-1',
    name: '国家大学生就业服务平台',
    baseUrl: 'https://jobs.example.gov.cn',
    sourceType: 'GOVERNMENT',
    rule: {},
    enabled: false,
    cronExpression: '0 2 * * *',
    rateLimitMs: 1000,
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
    ...overrides,
  } as unknown as CrawlSource;
}

const admin = { id: 'admin-1', name: '就业办管理员' };

describe('CrawlSourceService（F5-01/02/03/04 抓取源管理）', () => {
  let service: CrawlSourceService;
  let prisma: {
    crawlSource: {
      findUnique: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
    };
    auditLog: { create: jest.Mock };
  };
  let compliance: { check: jest.Mock };
  let engine: { runCrawl: jest.Mock };

  beforeEach(() => {
    jest.clearAllMocks();
    prisma = {
      crawlSource: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest
          .fn()
          .mockImplementation((args) => Promise.resolve({ id: 'src-new', ...args.data })),
        update: jest
          .fn()
          .mockImplementation((args) => Promise.resolve({ ...makeSource(), ...args.data })),
      },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    };
    compliance = { check: jest.fn() };
    engine = { runCrawl: jest.fn() };
    service = new CrawlSourceService(
      prisma as never,
      compliance as unknown as CrawlComplianceService,
      engine as unknown as CrawlEngineService,
    );
  });

  describe('create（F5-02）', () => {
    it('创建默认停用，写入创建人与审计日志', async () => {
      const result = await service.create(makeDto(), admin);

      expect(result.id).toBe('src-new');
      expect(prisma.crawlSource.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          name: '国家大学生就业服务平台',
          enabled: false,
          createdById: 'admin-1',
        }),
      });
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'crawl_source.create',
            targetType: 'crawl_source',
          }),
        }),
      );
    });

    it('名称重复拒绝创建', async () => {
      prisma.crawlSource.findUnique.mockResolvedValue({ id: 'src-exist' });
      await expect(service.create(makeDto(), admin)).rejects.toThrow(BadRequestException);
    });

    it('规则缺 type / fields 校验失败（F5-02：需填规则）', async () => {
      await expect(service.create(makeDto({ rule: { listPath: 'x' } }), admin)).rejects.toThrow(
        BadRequestException,
      );
      await expect(service.create(makeDto({ rule: { type: 'JSON' } }), admin)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('非法 URL / 非法 Cron 拒绝创建', async () => {
      await expect(
        service.create(makeDto({ baseUrl: 'javascript:alert(1)' }), admin),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.create(makeDto({ cronExpression: '0 25 * * *' }), admin),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('update（F5-02）', () => {
    it('baseUrl 变更重置合规状态为待校验', async () => {
      prisma.crawlSource.findUnique.mockResolvedValue(makeSource());

      const result = await service.update(
        'src-1',
        makeDto({ baseUrl: 'https://new.example.gov.cn' }),
        admin,
      );

      expect(result.message).toContain('重新合规校验');
      expect(prisma.crawlSource.update).toHaveBeenCalledWith({
        where: { id: 'src-1' },
        data: expect.objectContaining({
          baseUrl: 'https://new.example.gov.cn',
          complianceStatus: 'PENDING',
        }),
      });
    });

    it('地址未变不重置合规状态', async () => {
      prisma.crawlSource.findUnique
        .mockResolvedValueOnce(makeSource()) // requireSource(id)
        .mockResolvedValueOnce(null); // 名称查重（名称已改，无重复）

      await service.update('src-1', makeDto({ name: '改名后的源' }), admin);

      const data = prisma.crawlSource.update.mock.calls[0][0].data;
      expect(data.complianceStatus).toBeUndefined();
    });

    it('来源不存在返回 404', async () => {
      prisma.crawlSource.findUnique.mockResolvedValue(null);
      await expect(service.update('src-1', makeDto(), admin)).rejects.toThrow(NotFoundException);
    });
  });

  describe('runCompliance（F5-03）', () => {
    it('校验结果写回 crawl_sources（状态/时间/说明）', async () => {
      prisma.crawlSource.findUnique.mockResolvedValue(makeSource());
      compliance.check.mockResolvedValue({
        status: 'PASSED',
        note: 'robots.txt 校验通过',
        details: {
          authorized: true,
          robotsFetched: true,
          robotsAllowed: true,
          crawlDelaySeconds: null,
        },
      });

      const result = await service.runCompliance('src-1');

      expect(result.status).toBe('PASSED');
      expect(prisma.crawlSource.update).toHaveBeenCalledWith({
        where: { id: 'src-1' },
        data: expect.objectContaining({
          complianceStatus: 'PASSED',
          complianceNote: 'robots.txt 校验通过',
        }),
      });
    });
  });

  describe('enable / disable（F5-04）', () => {
    it('合规未通过不可启用（禁用源不可启动）', async () => {
      prisma.crawlSource.findUnique.mockResolvedValue(
        makeSource({ complianceStatus: 'FAILED', complianceNote: 'robots.txt 禁止抓取该路径' }),
      );

      await expect(service.enable('src-1')).rejects.toThrow(BadRequestException);
      await expect(service.enable('src-1')).rejects.toThrow(/不可启用/);
    });

    it('未校验（PENDING）不可启用', async () => {
      prisma.crawlSource.findUnique.mockResolvedValue(makeSource({ complianceStatus: 'PENDING' }));
      await expect(service.enable('src-1')).rejects.toThrow(/尚未通过合规校验/);
    });

    it('合规通过后启用成功并写审计', async () => {
      prisma.crawlSource.findUnique.mockResolvedValue(makeSource());

      const result = await service.enable('src-1');

      expect(result.enabled).toBe(true);
      expect(prisma.crawlSource.update).toHaveBeenCalledWith({
        where: { id: 'src-1' },
        data: { enabled: true },
      });
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ action: 'crawl_source.enable' }),
        }),
      );
    });

    it('停用成功；重复停用拒绝', async () => {
      prisma.crawlSource.findUnique.mockResolvedValue(makeSource({ enabled: true }));
      const result = await service.disable('src-1');
      expect(result.enabled).toBe(false);

      prisma.crawlSource.findUnique.mockResolvedValue(makeSource({ enabled: false }));
      await expect(service.disable('src-1')).rejects.toThrow(BadRequestException);
    });
  });

  describe('triggerOnce（F5-05 手动触发）', () => {
    it('未启用的来源拒绝手动抓取', async () => {
      prisma.crawlSource.findUnique.mockResolvedValue(makeSource({ enabled: false }));
      await expect(service.triggerOnce('src-1')).rejects.toThrow(/未启用/);
      expect(engine.runCrawl).not.toHaveBeenCalled();
    });

    it('已启用且合规通过 → 调引擎手动执行', async () => {
      const source = makeSource({ enabled: true });
      prisma.crawlSource.findUnique.mockResolvedValue(source);
      engine.runCrawl.mockResolvedValue({
        logId: 'log-1',
        status: 'SUCCESS',
        totalCount: 0,
        successCount: 0,
        failedCount: 0,
        newJobCount: 0,
        updatedCount: 0,
        duplicateCount: 0,
        lowConfidenceCount: 0,
        errorMessage: null,
      });

      const summary = await service.triggerOnce('src-1');

      expect(engine.runCrawl).toHaveBeenCalledWith(source, 'MANUAL');
      expect(summary.status).toBe('SUCCESS');
    });
  });
});
