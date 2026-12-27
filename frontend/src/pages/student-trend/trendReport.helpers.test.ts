/**
 * F12-03 趋势报告查看前端辅助函数单元测试（纯函数，无 DOM/网络）：
 * - 报告范围文案 / 发布时间格式化；
 * - 最新已发布报告选取；
 * - P17 报告亮点 KPI 构建。
 */
import { describe, expect, it } from "vitest";
import type { TrendReportItem } from "../../api/analytics";
import {
  buildReportHighlights,
  formatPublishedAt,
  formatPublishedDateTime,
  formatReportScope,
  pickLatestPublishedReport,
} from "./trendReport.helpers";

function report(overrides: Partial<TrendReportItem>): TrendReportItem {
  return {
    id: "r1",
    title: "2025-2026 学年就业趋势报告",
    graduationYear: 2025,
    colleges: [],
    majors: [],
    status: "PUBLISHED",
    version: 1,
    aiSource: "AI",
    publishedAt: "2026-12-20T10:00:00.000Z",
    offlineAt: null,
    createdAt: "2026-12-18T09:00:00.000Z",
    ...overrides,
  };
}

describe("formatReportScope", () => {
  it("学院与专业均为空时展示「全校」", () => {
    expect(formatReportScope(report({ colleges: [], majors: [] }))).toBe("全校");
  });

  it("拼接学院与专业范围", () => {
    expect(
      formatReportScope(report({ colleges: ["信息学院"], majors: ["软件工程", "数据科学"] })),
    ).toBe("信息学院、软件工程、数据科学");
  });
});

describe("formatPublishedAt / formatPublishedDateTime", () => {
  it("日期取 YYYY-MM-DD", () => {
    expect(formatPublishedAt("2026-12-20T10:30:00.000Z")).toBe("2026-12-20");
  });

  it("时间取 YYYY-MM-DD HH:mm", () => {
    expect(formatPublishedDateTime("2026-12-20T10:30:00.000Z")).toBe("2026-12-20 10:30");
  });

  it("空值展示「—」", () => {
    expect(formatPublishedAt(null)).toBe("—");
    expect(formatPublishedDateTime(null)).toBe("—");
  });
});

describe("pickLatestPublishedReport", () => {
  it("无报告时返回 null", () => {
    expect(pickLatestPublishedReport([])).toBeNull();
  });

  it("按发布时间取最新一篇", () => {
    const older = report({ id: "old", publishedAt: "2026-06-12T08:00:00.000Z" });
    const newer = report({ id: "new", publishedAt: "2026-12-23T08:00:00.000Z" });
    expect(pickLatestPublishedReport([older, newer])?.id).toBe("new");
  });

  it("发布时间为空时按创建时间兜底", () => {
    const fallback = report({ id: "draft-time", publishedAt: null, createdAt: "2026-12-25T08:00:00.000Z" });
    const published = report({ id: "published", publishedAt: "2026-12-20T08:00:00.000Z" });
    expect(pickLatestPublishedReport([published, fallback])?.id).toBe("draft-time");
  });
});

describe("buildReportHighlights", () => {
  it("构建统计人数与三率亮点，率带百分号后缀", () => {
    expect(
      buildReportHighlights({ total: 320, employmentRate: 93.8, furtherStudyRate: 26.4, unemployedRate: 4.1 }),
    ).toEqual([
      { label: "统计人数", value: 320 },
      { label: "就业率", value: 93.8, suffix: "%" },
      { label: "升学率", value: 26.4, suffix: "%" },
      { label: "待就业率", value: 4.1, suffix: "%" },
    ]);
  });
});
