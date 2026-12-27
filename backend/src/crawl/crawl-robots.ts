/**
 * F5-03 合规校验 · robots.txt 解析与路径许可判断（纯函数，无网络 I/O）。
 *
 * 按 RFC 9309 的简化语义实现：
 * - 按 User-agent 分组，命中本爬虫 UA 的组优先；无命中组时回退 `*` 组；
 * - Allow/Disallow 规则取「最长前缀匹配优先」，等长时 Allow 优先（RFC 9309 §5.3）；
 * - 规则支持 `*` 通配与 `$` 行尾锚定；
 * - Disallow 空值（`Disallow:`）视为不限制。
 */

export const CRAWLER_USER_AGENT = 'CSEPCrawler';

/** robots.txt 解析结果：按 User-agent 分组的 Allow/Disallow 规则 */
export interface RobotsRules {
  groups: RobotsGroup[];
  /** `Crawl-delay: <秒>`（取命中组或 `*` 组；未声明为 null） */
  crawlDelaySeconds: number | null;
}

export interface RobotsGroup {
  agents: string[];
  allow: string[];
  disallow: string[];
}

/** 解析 robots.txt 文本；无法解析时返回空规则（视为允许） */
export function parseRobotsTxt(text: string): RobotsRules {
  const groups: RobotsGroup[] = [];
  const globalDelays: number[] = [];
  let current: RobotsGroup | null = null;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;

    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const field = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();

    if (field === 'user-agent') {
      const agent = value.toLowerCase();
      // 相邻连续 user-agent 行归入同一组
      if (!current || current.allow.length > 0 || current.disallow.length > 0) {
        current = { agents: [], allow: [], disallow: [] };
        groups.push(current);
      }
      current.agents.push(agent);
      continue;
    }

    if (field === 'crawl-delay') {
      const seconds = Number(value);
      if (Number.isFinite(seconds) && seconds >= 0) {
        globalDelays.push(seconds);
      }
      continue;
    }

    if (field === 'allow' || field === 'disallow') {
      if (!current) {
        // 规则行出现在任何 user-agent 之前：按 RFC 忽略
        continue;
      }
      if (field === 'allow') {
        current.allow.push(value);
      } else if (value) {
        current.disallow.push(value);
      }
    }
  }

  return { groups, crawlDelaySeconds: globalDelays[0] ?? null };
}

/** robots 规则模式 → 正则（支持 `*` 通配与 `$` 行尾锚定，其余字符字面匹配） */
function patternToRegExp(pattern: string): RegExp {
  const anchored = pattern.endsWith('$');
  const body = anchored ? pattern.slice(0, -1) : pattern;
  let source = '';
  for (const ch of body) {
    if (ch === '*') {
      source += '.*';
    } else {
      source += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${source}${anchored ? '$' : ''}`);
}

/** 命中给定 UA 的规则组：先取完全匹配本爬虫 UA 的组，否则回退 `*` 组 */
function selectGroup(rules: RobotsRules, userAgent: string): RobotsGroup | null {
  const ua = userAgent.toLowerCase();
  const direct = rules.groups.find((g) => g.agents.includes(ua));
  if (direct) return direct;
  return rules.groups.find((g) => g.agents.includes('*')) ?? null;
}

/**
 * 判断给定路径是否允许抓取。
 * @param rules parseRobotsTxt 的解析结果
 * @param pathname 站点路径（以 / 开头，如 /jobs/list）
 * @param userAgent 爬虫 UA（默认 CSEPCrawler）
 */
export function isPathAllowed(
  rules: RobotsRules,
  pathname: string,
  userAgent = CRAWLER_USER_AGENT,
): boolean {
  const group = selectGroup(rules, userAgent);
  if (!group) return true;

  let best: { pattern: string; allow: boolean } | null = null;
  for (const pattern of group.allow) {
    if (patternToRegExp(pattern).test(pathname)) {
      if (!best || pattern.length > best.pattern.length) best = { pattern, allow: true };
    }
  }
  for (const pattern of group.disallow) {
    if (patternToRegExp(pattern).test(pathname)) {
      // 等长时 Allow 优先：仅在严格更长时覆盖
      if (!best || pattern.length > best.pattern.length) best = { pattern, allow: false };
    }
  }
  return best ? best.allow : true;
}
