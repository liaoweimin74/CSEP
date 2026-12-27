/**
 * 数据看板（F8-01 / P40 / #admin-dashboard）API 类型与图表数据构建：
 * - GET /admin/dashboard 返回指标卡（学生/企业/岗位/投递/匹配/抓取成功率）、
 *   投递趋势（折线）、匹配度分布（柱状）、岗位来源占比（饼图）、
 *   热门岗位方向（条形）与近期动态列表；
 * - 图表数据构建为纯函数，便于单测与复用（口径与后端保持一致）。
 */
import { api } from "./client";

/** 指标卡 */
export interface DashboardMetrics {
  students: number;
  enterprises: number;
  jobs: number;
  applications: number;
  matches: number;
  /** 抓取成功率（%）；无已完成的抓取任务时为 null */
  crawlSuccessRate: number | null;
  crawlSuccessRuns: number;
  crawlFinishedRuns: number;
}

/** 投递趋势单日数据点 */
export interface ApplicationTrendPoint {
  day: string;
  count: number;
}

/** 匹配度分布桶 */
export interface MatchScoreBucket {
  label: string;
  min: number;
  max: number;
  count: number;
}

/** 岗位来源占比条目 */
export interface JobSourceBucket {
  sourceType: "MANUAL" | "CRAWLED";
  label: string;
  count: number;
}

/** 热门岗位方向条目 */
export interface HotDirectionItem {
  direction: string;
  count: number;
}

/** 近期动态条目（type 映射见 ACTIVITY_TYPE_META） */
export interface RecentActivityItem {
  type: "APPLICATION" | "AUDIT" | "CRAWL";
  title: string;
  detail: string | null;
  at: string;
}

/** GET /admin/dashboard 响应 */
export interface DashboardStats {
  metrics: DashboardMetrics;
  applicationTrend: ApplicationTrendPoint[];
  matchScoreDistribution: MatchScoreBucket[];
  jobSourceDistribution: JobSourceBucket[];
  hotDirections: HotDirectionItem[];
  recentActivities: RecentActivityItem[];
}

/** 拉取看板统计（GET /admin/dashboard，仅就业办/系统管理员） */
export async function fetchDashboardStats(): Promise<DashboardStats> {
  const { data } = await api.get<DashboardStats>("/admin/dashboard");
  return data;
}

/** 近期动态类型展示元信息（标签 + 颜色） */
export const ACTIVITY_TYPE_META: Record<RecentActivityItem["type"], { label: string; color: string }> = {
  APPLICATION: { label: "投递", color: "blue" },
  AUDIT: { label: "审核", color: "gold" },
  CRAWL: { label: "抓取", color: "cyan" },
};

/** 岗位来源饼图配色（品牌蓝 + 抓取青） */
export const JOB_SOURCE_COLORS: Record<JobSourceBucket["sourceType"], string> = {
  MANUAL: "#0369a1",
  CRAWLED: "#0891b2",
};

/** 抓取成功率展示文案（无记录时「—」） */
export function formatCrawlSuccessRate(metrics: DashboardMetrics): string {
  return metrics.crawlSuccessRate === null ? "—" : `${metrics.crawlSuccessRate}%`;
}

/** 折线图数据：labels = MM-DD，data = 当日投递量 */
export function buildApplicationTrend(
  trend: ApplicationTrendPoint[],
): { labels: string[]; data: number[] } {
  return {
    labels: trend.map((p) => p.day.slice(5)),
    data: trend.map((p) => p.count),
  };
}

/** 柱状图数据：四档匹配度分布 */
export function buildMatchScoreDistribution(
  buckets: MatchScoreBucket[],
): { labels: string[]; data: number[] } {
  return {
    labels: buckets.map((b) => b.label),
    data: buckets.map((b) => b.count),
  };
}

/** 饼图数据：岗位来源占比 */
export function buildJobSourceDistribution(
  buckets: JobSourceBucket[],
): { labels: string[]; data: number[]; colors: string[] } {
  return {
    labels: buckets.map((b) => b.label),
    data: buckets.map((b) => b.count),
    colors: buckets.map((b) => JOB_SOURCE_COLORS[b.sourceType] ?? "#0369a1"),
  };
}

/** 条形图数据：热门岗位方向 Top N */
export function buildHotDirections(
  items: HotDirectionItem[],
): { labels: string[]; data: number[] } {
  return {
    labels: items.map((i) => i.direction),
    data: items.map((i) => i.count),
  };
}

/** 动态时间展示（YYYY-MM-DD HH:mm） */
export function formatActivityTime(at: string): string {
  return at.slice(0, 16).replace("T", " ");
}
