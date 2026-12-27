import type { MatchedJobBrief } from "./match";

/**
 * 求职指导（F2-11 / P15）：
 * 后端优先 AI 生成（F7-01~03 接入 aiChat 网关），AI 不可用时回退规则模板；
 * 两种来源的响应结构一致。
 */
export type GuidanceSource = "AI" | "RULE_TEMPLATE";

export interface GuidanceJobItem {
  jobId: string;
  /** T17 双态 DTO：未开启态四个 match 字段为 null（列表仅消费 jobId/job 字段） */
  matchId: string | null;
  matchScore: number | null;
  reason: string | null;
  computedAt: string | null;
  job: MatchedJobBrief;
}

export interface GuidanceJobList {
  total: number;
  items: GuidanceJobItem[];
}

export interface GuidanceDimensionView {
  score: number;
  summary: string;
  matched?: string[];
  missing?: string[];
  cosine?: number | null;
  source?: string | null;
}

export interface GuidanceResumeView {
  name: string;
  major: string;
  degree: string;
  school: string;
  expectedCities: string[];
  expectedSalaryMin: number | null;
  expectedSalaryMax: number | null;
  skillNames: string[];
  projectNames: string[];
  profileCompleteness: number;
}

export interface GuidanceDetail {
  source: GuidanceSource;
  generatedAt: string;
  /** 是否命中后端 AI 结果缓存 */
  cached?: boolean;
  job: MatchedJobBrief;
  match: {
    matchId: string;
    matchScore: number;
    reason: string;
    computedAt: string;
    dimensions: Record<string, GuidanceDimensionView>;
  };
  matchReason: string[];
  resumeSuggestions: string[];
  applicationPitch: string[];
  interviewPoints: string[];
  resume: GuidanceResumeView;
}

/** P15 四个内容区块，导出/复制使用同一顺序 */
export const GUIDANCE_BLOCKS = [
  { key: "matchReason", title: "匹配理由" },
  { key: "resumeSuggestions", title: "简历优化建议" },
  { key: "applicationPitch", title: "投递话术" },
  { key: "interviewPoints", title: "面试要点" },
] as const;

export type GuidanceBlockKey = (typeof GUIDANCE_BLOCKS)[number]["key"];

export function buildGuidanceText(detail: GuidanceDetail): string {
  const lines: string[] = [
    `求职指导 · ${detail.job.title} · ${detail.job.companyName}`,
    `匹配度：${Math.round(detail.match.matchScore)}%`,
    "",
  ];
  for (const block of GUIDANCE_BLOCKS) {
    lines.push(`【${block.title}】`);
    (detail[block.key] as string[]).forEach((item) => lines.push(`- ${item}`));
    lines.push("");
  }
  lines.push(`生成时间：${new Date(detail.generatedAt).toLocaleString()}`);
  return lines.join("\n");
}
