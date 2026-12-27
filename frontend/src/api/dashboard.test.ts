/**
 * F8-01 数据看板前端工具函数单元测试（纯函数，无 DOM/网络）：
 * - 抓取成功率文案（null → 「—」）；
 * - 投递趋势 / 匹配度分布 / 岗位来源占比 / 热门岗位方向 → Chart.js 数据构建；
 * - 近期动态时间格式化。
 */
import { describe, expect, it } from "vitest";
import {
  ACTIVITY_TYPE_META,
  buildApplicationTrend,
  buildHotDirections,
  buildJobSourceDistribution,
  buildMatchScoreDistribution,
  formatActivityTime,
  formatCrawlSuccessRate,
} from "./dashboard";
import type { DashboardMetrics } from "./dashboard";

const baseMetrics: DashboardMetrics = {
  students: 120,
  enterprises: 35,
  jobs: 210,
  applications: 460,
  matches: 890,
  crawlSuccessRate: 58.33,
  crawlSuccessRuns: 7,
  crawlFinishedRuns: 12,
};

describe("formatCrawlSuccessRate", () => {
  it("有成功率时展示百分比", () => {
    expect(formatCrawlSuccessRate(baseMetrics)).toBe("58.33%");
  });

  it("无抓取记录时展示「—」", () => {
    expect(formatCrawlSuccessRate({ ...baseMetrics, crawlSuccessRate: null })).toBe("—");
  });
});

describe("buildApplicationTrend", () => {
  it("映射为 MM-DD 标签与计数数组", () => {
    const { labels, data } = buildApplicationTrend([
      { day: "2026-12-14", count: 0 },
      { day: "2026-12-15", count: 3 },
      { day: "2026-12-27", count: 12 },
    ]);
    expect(labels).toEqual(["12-14", "12-15", "12-27"]);
    expect(data).toEqual([0, 3, 12]);
  });

  it("空趋势返回空数组", () => {
    expect(buildApplicationTrend([])).toEqual({ labels: [], data: [] });
  });
});

describe("buildMatchScoreDistribution", () => {
  it("保留后端四档标签与计数", () => {
    const { labels, data } = buildMatchScoreDistribution([
      { label: "匹配度偏低（<40）", min: 0, max: 39.99, count: 1 },
      { label: "匹配度一般（40-59）", min: 40, max: 59.99, count: 2 },
      { label: "较为匹配（60-79）", min: 60, max: 79.99, count: 2 },
      { label: "高度匹配（≥80）", min: 80, max: 100, count: 2 },
    ]);
    expect(labels).toEqual([
      "匹配度偏低（<40）",
      "匹配度一般（40-59）",
      "较为匹配（60-79）",
      "高度匹配（≥80）",
    ]);
    expect(data).toEqual([1, 2, 2, 2]);
  });
});

describe("buildJobSourceDistribution", () => {
  it("按来源类型映射配色", () => {
    const { labels, data, colors } = buildJobSourceDistribution([
      { sourceType: "MANUAL", label: "手工发布", count: 145 },
      { sourceType: "CRAWLED", label: "抓取", count: 65 },
    ]);
    expect(labels).toEqual(["手工发布", "抓取"]);
    expect(data).toEqual([145, 65]);
    expect(colors).toEqual(["#0369a1", "#0891b2"]);
  });
});

describe("buildHotDirections", () => {
  it("映射方向标签与人数", () => {
    const { labels, data } = buildHotDirections([
      { direction: "后端开发", count: 42 },
      { direction: "数据分析", count: 18 },
    ]);
    expect(labels).toEqual(["后端开发", "数据分析"]);
    expect(data).toEqual([42, 18]);
  });
});

describe("formatActivityTime", () => {
  it("ISO 时间转为 YYYY-MM-DD HH:mm", () => {
    expect(formatActivityTime("2026-12-20T11:30:00.000Z")).toBe("2026-12-20 11:30");
  });
});

describe("ACTIVITY_TYPE_META", () => {
  it("三类动态均有标签与颜色", () => {
    for (const type of ["APPLICATION", "AUDIT", "CRAWL"] as const) {
      expect(ACTIVITY_TYPE_META[type].label.length).toBeGreaterThan(0);
      expect(ACTIVITY_TYPE_META[type].color.length).toBeGreaterThan(0);
    }
  });
});
