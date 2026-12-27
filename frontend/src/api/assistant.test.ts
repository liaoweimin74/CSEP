/**
 * F14 AI 求职助手前端工具函数单元测试（纯函数，无 DOM/网络）：
 * - 今日剩余提问次数文案；
 * - 引用来源标签与跳转路径；
 * - 风控结果（拦截/超限/降级）提示条文案。
 */
import { describe, expect, it } from "vitest";
import { formatQuotaText, resultAlert, sourceLabel, sourceTarget } from "./assistant";
import type { AssistantQuota } from "./assistant";

describe("formatQuotaText", () => {
  it("有额度时展示剩余/上限", () => {
    const quota: AssistantQuota = { limit: 20, used: 5, remaining: 15 };
    expect(formatQuotaText(quota)).toBe("今日剩余提问次数：15/20");
  });

  it("未加载额度时返回空文案", () => {
    expect(formatQuotaText(null)).toBe("");
  });
});

describe("sourceLabel / sourceTarget", () => {
  it("来源标签：岗位 / 课程 / 趋势报告", () => {
    expect(sourceLabel("JOB")).toBe("岗位");
    expect(sourceLabel("COURSE")).toBe("课程");
    expect(sourceLabel("TREND_REPORT")).toBe("趋势报告");
  });

  it("来源跳转：岗位详情 / 课程中心 / 学生端趋势报告", () => {
    expect(sourceTarget({ type: "JOB", id: "j1", title: "岗位A" })).toBe("/jobs/j1");
    expect(sourceTarget({ type: "COURSE", id: "c1", title: "课程B" })).toBe("/student/courses");
    expect(sourceTarget({ type: "TREND_REPORT", id: "r1", title: "报告C" })).toBe("/student/trend-reports");
  });
});

describe("resultAlert", () => {
  it("敏感拦截 → 引导人工渠道警告", () => {
    const alert = resultAlert("BLOCKED");
    expect(alert?.type).toBe("warning");
    expect(alert?.text).toContain("人工渠道");
  });

  it("超限 → 次日再用提示", () => {
    const alert = resultAlert("LIMIT");
    expect(alert?.type).toBe("warning");
    expect(alert?.text).toContain("今日提问次数已达上限");
  });

  it("AI 降级 → 知识库检索说明", () => {
    expect(resultAlert("FALLBACK")?.text).toContain("知识库");
  });

  it("AI 正常回复 → 无提示条", () => {
    expect(resultAlert("REPLIED")).toBeNull();
  });
});
