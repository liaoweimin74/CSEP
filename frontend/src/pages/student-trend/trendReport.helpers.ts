/**
 * 趋势报告查看辅助函数（P17 就业早知道 / P17b 学生端趋势报告列表，F12-03）：
 * 纯函数，无 DOM/网络，供两个页面与单元测试复用。
 */
import type { TrendReportItem } from "../../api/analytics";

/** 报告范围文案：学院/专业为空时展示「全校」 */
export function formatReportScope(report: Pick<TrendReportItem, "colleges" | "majors">): string {
  return report.colleges.length || report.majors.length
    ? [...report.colleges, ...report.majors].join("、")
    : "全校";
}

/** 发布日期文案（YYYY-MM-DD，空值展示「—」） */
export function formatPublishedAt(iso: string | null): string {
  return iso ? iso.slice(0, 10) : "—";
}

/** 发布时间文案（YYYY-MM-DD HH:mm，空值展示「—」） */
export function formatPublishedDateTime(iso: string | null): string {
  return iso ? iso.slice(0, 16).replace("T", " ") : "—";
}

/** 已发布报告中最新一篇（按发布时间倒序；发布时间为空时按创建时间兜底） */
export function pickLatestPublishedReport(reports: TrendReportItem[]): TrendReportItem | null {
  if (!reports.length) return null;
  return [...reports].sort(
    (a, b) =>
      Date.parse(b.publishedAt ?? b.createdAt) - Date.parse(a.publishedAt ?? a.createdAt),
  )[0];
}

export interface ReportHighlightStat {
  label: string;
  value: number;
  suffix?: string;
}

/** P17 最新报告亮点 KPI（统计人数 / 就业率 / 升学率 / 待就业率），仅聚合口径 */
export function buildReportHighlights(kpi: {
  total: number;
  employmentRate: number;
  furtherStudyRate: number;
  unemployedRate: number;
}): ReportHighlightStat[] {
  return [
    { label: "统计人数", value: kpi.total },
    { label: "就业率", value: kpi.employmentRate, suffix: "%" },
    { label: "升学率", value: kpi.furtherStudyRate, suffix: "%" },
    { label: "待就业率", value: kpi.unemployedRate, suffix: "%" },
  ];
}
