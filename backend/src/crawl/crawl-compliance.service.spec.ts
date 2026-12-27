import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../config/app.config';
import { CrawlComplianceService } from './crawl-compliance.service';
import { CrawlHttpService } from './crawl-http.service';

describe('CrawlComplianceService（F5-03 合规校验）', () => {
  let service: CrawlComplianceService;
  let http: { fetchText: jest.Mock };
  let config: { get: jest.Mock };

  function makeService(authorizedHosts: string): void {
    config = {
      get: jest.fn((key: string) => (key === 'crawlAuthorizedHosts' ? authorizedHosts : undefined)),
    };
    service = new CrawlComplianceService(
      http as unknown as CrawlHttpService,
      config as unknown as ConfigService<AppConfig>,
    );
  }

  beforeEach(() => {
    jest.clearAllMocks();
    http = { fetchText: jest.fn() };
  });

  it('授权域名内且 robots 允许 → PASSED', async () => {
    makeService('jobs.example.gov.cn');
    http.fetchText.mockResolvedValue('User-agent: *\nDisallow: /admin/\n');

    const result = await service.check('https://jobs.example.gov.cn/jobs/list');

    expect(result.status).toBe('PASSED');
    expect(result.details.authorized).toBe(true);
    expect(result.details.robotsAllowed).toBe(true);
    expect(http.fetchText).toHaveBeenCalledWith(
      'https://jobs.example.gov.cn/robots.txt',
      expect.any(Number),
    );
    expect(result.note).toContain('robots.txt 校验通过');
  });

  it('未授权域名 → FAILED（清单已配置但不含该站点）', async () => {
    makeService('jobs.example.gov.cn');
    http.fetchText.mockResolvedValue('User-agent: *\n');

    const result = await service.check('https://unauthorized.example.com/jobs');

    expect(result.status).toBe('FAILED');
    expect(result.details.authorized).toBe(false);
    expect(result.note).toContain('不在授权域名清单');
  });

  it('授权清单未配置 → FAILED（平台默认不抓取任何站点）', async () => {
    makeService('');
    http.fetchText.mockResolvedValue('User-agent: *\n');

    const result = await service.check('https://jobs.example.gov.cn/jobs');

    expect(result.status).toBe('FAILED');
    expect(result.note).toContain('未配置授权域名清单');
  });

  it('robots.txt 禁止抓取目标路径 → FAILED', async () => {
    makeService('jobs.example.gov.cn');
    http.fetchText.mockResolvedValue('User-agent: *\nDisallow: /jobs/\n');

    const result = await service.check('https://jobs.example.gov.cn/jobs/list');

    expect(result.status).toBe('FAILED');
    expect(result.details.authorized).toBe(true);
    expect(result.details.robotsAllowed).toBe(false);
    expect(result.note).toContain('禁止抓取该路径');
  });

  it('robots.txt 获取失败 → FAILED 且说明原因', async () => {
    makeService('jobs.example.gov.cn');
    http.fetchText.mockRejectedValue(new Error('HTTP 503'));

    const result = await service.check('https://jobs.example.gov.cn/jobs');

    expect(result.status).toBe('FAILED');
    expect(result.details.robotsFetched).toBe(false);
    expect(result.note).toContain('robots.txt 获取失败');
    expect(result.note).toContain('HTTP 503');
  });

  it('地址不是合法 URL → FAILED', async () => {
    makeService('jobs.example.gov.cn');
    const result = await service.check('not-a-url');
    expect(result.status).toBe('FAILED');
    expect(result.note).toContain('合法 URL');
    expect(http.fetchText).not.toHaveBeenCalled();
  });

  it('授权清单匹配忽略大小写', async () => {
    makeService('JOBS.EXAMPLE.GOV.CN');
    http.fetchText.mockResolvedValue('User-agent: *\n');

    const result = await service.check('https://jobs.example.gov.cn/jobs');
    expect(result.details.authorized).toBe(true);
  });
});
