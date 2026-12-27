/**
 * F5 抓取 HTTP 客户端：带超时的 GET（robots.txt 校验、JSON 接口抓取、页面文本抓取共用）。
 *
 * 仅做一次轻量封装（超时 + UA 标识 + 错误归一化），不做重试——抓取失败属于可观测事件
 * （失败告警 + 日志），由调度器在下一周期重试。
 */
import { Injectable, Logger } from '@nestjs/common';
import { CRAWLER_USER_AGENT } from './crawl-robots';

/** 默认请求超时（毫秒） */
export const DEFAULT_HTTP_TIMEOUT_MS = 10_000;

@Injectable()
export class CrawlHttpService {
  private readonly logger = new Logger(CrawlHttpService.name);

  /** GET 文本（robots.txt / 页面原文）；非 2xx 或超时抛错 */
  async fetchText(url: string, timeoutMs = DEFAULT_HTTP_TIMEOUT_MS): Promise<string> {
    const response = await this.request(url, timeoutMs);
    return response.text();
  }

  /** GET JSON（JSON 接口规则）；响应非法 JSON 抛错 */
  async fetchJson(url: string, timeoutMs = DEFAULT_HTTP_TIMEOUT_MS): Promise<unknown> {
    const response = await this.request(url, timeoutMs);
    const text = await response.text();
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new Error(`响应不是合法 JSON（url=${url}）`);
    }
  }

  private async request(url: string, timeoutMs: number): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        method: 'GET',
        signal: controller.signal,
        headers: {
          'User-Agent': CRAWLER_USER_AGENT,
          Accept: 'text/html,application/json;q=0.9,*/*;q=0.8',
        },
        redirect: 'follow',
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}（url=${url}）`);
      }
      return response;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(`抓取请求失败（url=${url}）：${message}`);
      throw err instanceof Error ? err : new Error(message);
    } finally {
      clearTimeout(timer);
    }
  }
}
