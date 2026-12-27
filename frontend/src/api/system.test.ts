/**
 * F10-02/03 系统管理前端工具函数单元测试（纯函数，无 DOM/网络）：
 * 分类元信息回退、操作结果元信息完整性、审计时间格式化。
 */
import { describe, expect, it } from "vitest";
import { AUDIT_RESULT_META, categoryMeta, formatAuditTime } from "./system";

describe("categoryMeta", () => {
  it("已知分类返回预置标签与配色", () => {
    expect(categoryMeta("mail")).toEqual({ label: "邮件网关", color: "blue" });
    expect(categoryMeta("ai")).toEqual({ label: "AI 服务", color: "purple" });
  });

  it("未知分类回退为分类原样展示", () => {
    expect(categoryMeta("backup")).toEqual({ label: "backup", color: "default" });
  });
});

describe("AUDIT_RESULT_META", () => {
  it("四类操作结果均有标签与配色", () => {
    for (const result of ["SUCCESS", "FAILURE", "REJECTED", "DENIED"] as const) {
      expect(AUDIT_RESULT_META[result].label.length).toBeGreaterThan(0);
      expect(AUDIT_RESULT_META[result].color.length).toBeGreaterThan(0);
    }
  });
});

describe("formatAuditTime", () => {
  it("ISO 时间转为 YYYY-MM-DD HH:mm", () => {
    expect(formatAuditTime("2026-12-27T08:30:00.000Z")).toBe("2026-12-27 08:30");
  });
});
