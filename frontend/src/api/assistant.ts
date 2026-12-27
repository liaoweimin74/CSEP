import { api } from "./client";

/**
 * F14 学生 AI 就业助手（P19 全局悬浮球，仅学生端）：
 * - 会话管理：新建 / 列表 / 历史消息 / 删除（保留 90 天，删除不可逆）；
 * - 对话：提问 + 追问（多轮上下文），AI 回复附引用来源与免责声明；
 * - 风控：每日提问上限（默认 20 次/日，可配置）、敏感话题拦截提示。
 */

export interface AssistantSource {
  type: "JOB" | "COURSE" | "TREND_REPORT";
  id: string;
  title: string;
}

export interface AssistantMessage {
  id: string;
  role: "USER" | "ASSISTANT";
  content: string;
  sources: AssistantSource[];
  createdAt: string;
}

export interface AssistantConversation {
  id: string;
  title: string;
  lastMessageAt: string;
  createdAt: string;
}

export interface AssistantConversationDetail extends AssistantConversation {
  messages: AssistantMessage[];
}

export interface AssistantQuota {
  limit: number;
  used: number;
  remaining: number;
}

/** REPLIED=AI 回复 / FALLBACK=AI 降级（知识库检索结果）/ BLOCKED=敏感拦截 / LIMIT=超限 */
export type AssistantSendResult = "REPLIED" | "FALLBACK" | "BLOCKED" | "LIMIT";

export interface AssistantSendMessageResponse {
  conversationId: string;
  conversationTitle: string;
  userMessage: AssistantMessage;
  reply: AssistantMessage | null;
  result: AssistantSendResult;
  quota: AssistantQuota;
}

export async function fetchConversations(): Promise<AssistantConversation[]> {
  const res = await api.get<AssistantConversation[]>("/students/me/assistant/conversations");
  return res.data;
}

export async function fetchConversationDetail(id: string): Promise<AssistantConversationDetail> {
  const res = await api.get<AssistantConversationDetail>(`/students/me/assistant/conversations/${id}`);
  return res.data;
}

export async function createConversation(): Promise<AssistantConversation> {
  const res = await api.post<AssistantConversation>("/students/me/assistant/conversations");
  return res.data;
}

export async function deleteConversation(id: string): Promise<void> {
  await api.delete(`/students/me/assistant/conversations/${id}`);
}

export async function sendMessage(
  conversationId: string,
  question: string,
): Promise<AssistantSendMessageResponse> {
  const res = await api.post<AssistantSendMessageResponse>(
    `/students/me/assistant/conversations/${conversationId}/messages`,
    { question },
    { timeout: 30000 },
  );
  return res.data;
}

export async function fetchQuota(): Promise<AssistantQuota> {
  const res = await api.get<AssistantQuota>("/students/me/assistant/quota");
  return res.data;
}

/** 免责声明（F14-01 固定展示） */
export const AI_DISCLAIMER = "AI 生成内容仅供参考，不构成录用或承诺依据";

/** 每日上限提示 */
export function formatQuotaText(quota: AssistantQuota | null): string {
  if (!quota) return "";
  return `今日剩余提问次数：${quota.remaining}/${quota.limit}`;
}

/** 来源类型 → 展示标签 */
export function sourceLabel(type: AssistantSource["type"]): string {
  if (type === "JOB") return "岗位";
  if (type === "COURSE") return "课程";
  return "趋势报告";
}

/** 来源 → 跳转路径（岗位详情 / 课程中心 / 学生端趋势报告） */
export function sourceTarget(source: AssistantSource): string | null {
  if (source.type === "JOB") return `/jobs/${source.id}`;
  if (source.type === "COURSE") return "/student/courses";
  if (source.type === "TREND_REPORT") return "/student/trend-reports";
  return null;
}

/** 结果 → 拦截/降级提示条文案；REPLIED 返回 null */
export function resultAlert(result: AssistantSendResult): { type: "warning" | "info"; text: string } | null {
  if (result === "BLOCKED") {
    return {
      type: "warning",
      text: "该话题涉及敏感内容，AI 助手不生成自动回复，已为您引导至人工渠道（心理咨询中心 / 就业办）。",
    };
  }
  if (result === "LIMIT") {
    return { type: "warning", text: "今日提问次数已达上限，请明日再来。会话内容已保留，可随时回看。" };
  }
  if (result === "FALLBACK") {
    return { type: "info", text: "AI 服务暂时不可用，以下回复来自平台知识库检索结果。" };
  }
  return null;
}
