/**
 * F5-03 合规校验（P45）：校验来源站 robots.txt 与授权状态；不通过不可启用（F5-04）。
 *
 * 校验项：
 * 1. 授权校验：来源站点域名须在授权清单（CRAWL_AUTHORIZED_HOSTS，逗号分隔）内——
 *    平台只抓取已获授权的政府平台 / 公共服务平台 / 大厂公开校招页；
 * 2. robots.txt 校验：抓取目标路径须未被 robots.txt 禁止（本爬虫 UA：CSEPCrawler）。
 *
 * 本服务只做判定不落库；状态持久化（compliance_status/compliance_note）由
 * CrawlSourceService.runCompliance 写回 crawl_sources。
 */
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../config/app.config';
import { CrawlHttpService, DEFAULT_HTTP_TIMEOUT_MS } from './crawl-http.service';
import { CRAWLER_USER_AGENT, isPathAllowed, parseRobotsTxt } from './crawl-robots';

/** 合规校验结果 */
export interface ComplianceCheckResult {
  status: 'PASSED' | 'FAILED';
  /** 校验说明（写入 compliance_note，向就业办解释失败原因） */
  note: string;
  /** 细项：授权 / robots */
  details: {
    authorized: boolean;
    robotsFetched: boolean;
    robotsAllowed: boolean;
    crawlDelaySeconds: number | null;
  };
}

/** 合规校验的 robots.txt 请求超时（robots.txt 一般很小，5s 足够） */
const ROBOTS_TIMEOUT_MS = Math.min(5_000, DEFAULT_HTTP_TIMEOUT_MS);

@Injectable()
export class CrawlComplianceService {
  constructor(
    private readonly http: CrawlHttpService,
    private readonly config: ConfigService<AppConfig>,
  ) {}

  /** 对来源站地址执行合规校验；URL 非法、未授权、robots 获取失败或禁止抓取均判 FAILED */
  async check(baseUrl: string): Promise<ComplianceCheckResult> {
    let origin: string;
    let pathname: string;
    try {
      const url = new URL(baseUrl);
      origin = url.origin;
      pathname = `${url.pathname}${url.search}` || '/';
    } catch {
      return {
        status: 'FAILED',
        note: '来源地址不是合法 URL',
        details: {
          authorized: false,
          robotsFetched: false,
          robotsAllowed: false,
          crawlDelaySeconds: null,
        },
      };
    }

    const details: ComplianceCheckResult['details'] = {
      authorized: false,
      robotsFetched: false,
      robotsAllowed: false,
      crawlDelaySeconds: null,
    };
    const notes: string[] = [];

    // 1. 授权校验（F5-03：校验 robots.txt 与授权）
    details.authorized = this.isAuthorizedHost(urlHost(origin));
    if (!details.authorized) {
      notes.push(this.authorizationNote(origin));
    }

    // 2. robots.txt 校验
    try {
      const robotsUrl = `${origin}/robots.txt`;
      const text = await this.http.fetchText(robotsUrl, ROBOTS_TIMEOUT_MS);
      details.robotsFetched = true;
      const rules = parseRobotsTxt(text);
      details.crawlDelaySeconds = rules.crawlDelaySeconds;
      details.robotsAllowed = isPathAllowed(rules, pathname, CRAWLER_USER_AGENT);
      if (details.robotsAllowed) {
        notes.push('robots.txt 校验通过');
      } else {
        notes.push('robots.txt 禁止抓取该路径');
      }
    } catch (err) {
      notes.push(`robots.txt 获取失败：${err instanceof Error ? err.message : String(err)}`);
    }

    const passed = details.authorized && details.robotsFetched && details.robotsAllowed;
    return {
      status: passed ? 'PASSED' : 'FAILED',
      note: notes.join('；'),
      details,
    };
  }

  /** 来源域名是否在授权清单内；清单未配置视为未授权（平台默认不抓任何站点） */
  private isAuthorizedHost(host: string): boolean {
    const authorizedHosts = this.config
      .get<string>('crawlAuthorizedHosts')
      ?.split(',')
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean);
    if (!authorizedHosts || authorizedHosts.length === 0) return false;
    return authorizedHosts.includes(host);
  }

  private authorizationNote(origin: string): string {
    const authorizedHosts = this.config.get<string>('crawlAuthorizedHosts')?.trim();
    return authorizedHosts
      ? `站点 ${origin} 不在授权域名清单（CRAWL_AUTHORIZED_HOSTS）内，未获授权`
      : '未配置授权域名清单（CRAWL_AUTHORIZED_HOSTS），视为未获授权';
  }
}

/** 取 URL 的主机名（origin → host，小写） */
function urlHost(origin: string): string {
  try {
    return new URL(origin).host.toLowerCase();
  } catch {
    return '';
  }
}
