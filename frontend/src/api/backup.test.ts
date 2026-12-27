import { describe, expect, it } from "vitest";
import { formatBackupTime, formatSize, buildPolicyText, BACKUP_STATUS_META } from "./backup";
import type { BackupItem, BackupPolicy } from "./backup";

describe("backup api 纯函数（F10-04）", () => {
  it("formatSize 按字节量级人性化展示", () => {
    expect(formatSize(512)).toBe("512 B");
    expect(formatSize(2048)).toBe("2.0 KB");
    expect(formatSize(5 * 1024 * 1024)).toBe("5.0 MB");
    expect(formatSize(3 * 1024 * 1024 * 1024)).toBe("3.0 GB");
  });

  it("formatBackupTime 转为 YYYY-MM-DD HH:mm；空值显示 —", () => {
    expect(formatBackupTime("2026-12-27T08:05:03.000Z")).toBe("2026-12-27 08:05");
    expect(formatBackupTime("")).toBe("—");
  });

  it("BACKUP_STATUS_META 覆盖全部状态", () => {
    expect(BACKUP_STATUS_META.AVAILABLE.label).toBe("可用");
    expect(BACKUP_STATUS_META.CORRUPT.label).toBe("损坏");
  });

  it("buildPolicyText 包含每日时刻、启停与目录", () => {
    const policy: BackupPolicy = { schedulerEnabled: true, dailyHour: 3, dir: "/data/backups" };
    const text = buildPolicyText(policy);
    expect(text).toContain("每日 03:00");
    expect(text).toContain("已启用");
    expect(text).toContain("/data/backups");

    const disabled = buildPolicyText({ ...policy, schedulerEnabled: false });
    expect(disabled).toContain("已停用");
  });

  it("BackupItem 类型字段齐全（编译期校验）", () => {
    const item: BackupItem = {
      filename: "backup-20261227-030000.json",
      createdAt: "2026-12-27T03:00:00.000Z",
      sizeBytes: 1024,
      status: "AVAILABLE",
      tableCount: 12,
      rowCount: 345,
    };
    expect(item.status).toBe("AVAILABLE");
  });
});
