import { CRAWLER_USER_AGENT, isPathAllowed, parseRobotsTxt } from './crawl-robots';

const SAMPLE_ROBOTS = `
# 示例 robots.txt
User-agent: Googlebot
Disallow: /private/

User-agent: *
Crawl-delay: 1
Disallow: /admin/
Disallow: /tmp/
Allow: /tmp/important/
Allow: /public/*$
`;

describe('crawl-robots（F5-03 合规校验 · robots.txt 解析）', () => {
  it('解析 User-agent 分组与 Allow/Disallow 规则', () => {
    const rules = parseRobotsTxt(SAMPLE_ROBOTS);
    expect(rules.groups).toHaveLength(2);
    expect(rules.groups[0].agents).toEqual(['googlebot']);
    expect(rules.groups[0].disallow).toEqual(['/private/']);
    expect(rules.groups[1].agents).toEqual(['*']);
    expect(rules.crawlDelaySeconds).toBe(1);
  });

  it('注释与空行被忽略', () => {
    const rules = parseRobotsTxt('# 注释\n\nUser-agent: *\nDisallow: /a/\n');
    expect(rules.groups[0].disallow).toEqual(['/a/']);
  });

  it('命中本爬虫 UA 的组优先于 * 组', () => {
    const rules = parseRobotsTxt(
      `User-agent: ${CRAWLER_USER_AGENT}\nDisallow: /for-csep/\n\nUser-agent: *\nDisallow: /`,
    );
    expect(isPathAllowed(rules, '/for-csep/list')).toBe(false);
    expect(isPathAllowed(rules, '/jobs/1')).toBe(true); // * 组的 Disallow: / 不影响专属组
  });

  it('无专属组时回退 * 组', () => {
    const rules = parseRobotsTxt(SAMPLE_ROBOTS);
    expect(isPathAllowed(rules, '/admin/list')).toBe(false);
    expect(isPathAllowed(rules, '/jobs/1')).toBe(true);
  });

  it('最长前缀匹配优先：Allow 更长则允许', () => {
    const rules = parseRobotsTxt(SAMPLE_ROBOTS);
    expect(isPathAllowed(rules, '/tmp/important/x')).toBe(true);
    expect(isPathAllowed(rules, '/tmp/other')).toBe(false);
  });

  it('支持 * 通配与 $ 行尾锚定', () => {
    const rules = parseRobotsTxt(SAMPLE_ROBOTS);
    expect(isPathAllowed(rules, '/public/page')).toBe(true);
    expect(isPathAllowed(rules, '/public/page/more')).toBe(true); // * 匹配任意后缀
  });

  it('$ 行尾锚定：仅精确匹配时 Allow 生效，更深层路径仍被 Disallow', () => {
    const rules = parseRobotsTxt('User-agent: *\nDisallow: /secret\nAllow: /secret$');
    expect(isPathAllowed(rules, '/secret')).toBe(true); // Allow /secret$ 精确命中（等长 Allow 优先）
    expect(isPathAllowed(rules, '/secret/page')).toBe(false); // 仅 Disallow /secret 前缀命中
  });

  it('等长时 Allow 优先（RFC 9309）', () => {
    const rules = parseRobotsTxt('User-agent: *\nDisallow: /x\nAllow: /x');
    expect(isPathAllowed(rules, '/x')).toBe(true);
  });

  it('空 Disallow 与无规则组视为允许', () => {
    const rules = parseRobotsTxt('User-agent: *\nDisallow:\n');
    expect(isPathAllowed(rules, '/anything')).toBe(true);
    expect(isPathAllowed(parseRobotsTxt(''), '/anything')).toBe(true);
  });
});
