/**
 * 数据备份恢复（F10-04 / P52 / #sys-backup）API 类型与纯函数：
 * - GET    /backup                        备份列表 + 自动备份策略说明（仅系统管理员）
 * - POST   /backup                        立即备份
 * - GET    /backup/download?filename=…    下载备份文件（Blob，带登录态）
 * - POST   /backup/:filename/restore      恢复（confirm=true 二次确认，事务内清库重灌）
 * - 大小/状态展示格式化为纯函数，便于单测与复用。
 */
import { api } from "./client";

/** 备份文件条目（时间、大小、状态） */
export interface BackupItem {
  filename: string;
  /** 备份生成时间（ISO 字符串） */
  createdAt: string;
  sizeBytes: number;
  /** AVAILABLE：可恢复；CORRUPT：文件损坏（不可恢复） */
  status: "AVAILABLE" | "CORRUPT";
  /** 快照内表数量（损坏时为 null） */
  tableCount: number | null;
  /** 快照内总行数（损坏时为 null） */
  rowCount: number | null;
}

/** 自动备份策略说明（每日） */
export interface BackupPolicy {
  schedulerEnabled: boolean;
  /** 每日自动备份时刻（本地小时数） */
  dailyHour: number;
  /** 备份存放目录（服务端绝对路径） */
  dir: string;
}

/** GET /backup 响应 */
export interface BackupListResult {
  items: BackupItem[];
  policy: BackupPolicy;
}

/** 恢复结果 */
export interface RestoreResult {
  status: "SUCCESS" | "FAILED";
  filename: string;
  tableCount: number;
  rowCount: number;
  durationMs: number;
  /** 失败原因（成功时为 null） */
  message: string | null;
}

/** 拉取备份列表 + 策略（GET /backup，仅系统管理员） */
export async function fetchBackups(): Promise<BackupListResult> {
  const { data } = await api.get<BackupListResult>("/backup");
  return data;
}

/** 立即备份（POST /backup），返回新建备份条目 */
export async function createBackup(): Promise<BackupItem> {
  const { data } = await api.post<BackupItem>("/backup");
  return data;
}

/** 恢复（POST /backup/:filename/restore，confirm 二次确认） */
export async function restoreBackup(filename: string): Promise<RestoreResult> {
  const { data } = await api.post<RestoreResult>(`/backup/${encodeURIComponent(filename)}/restore`, {
    confirm: true,
  });
  return data;
}

/** 下载备份文件（Blob：走统一 axios 实例附带登录态，再触发浏览器保存） */
export async function downloadBackup(filename: string): Promise<void> {
  const res = await api.get<Blob>("/backup/download", {
    params: { filename },
    responseType: "blob",
  });
  const url = URL.createObjectURL(res.data);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** 字节数人性化展示（B/KB/MB/GB，保留 1 位小数；仅 1KB 以上显示小数） */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

/** 时间展示（YYYY-MM-DD HH:mm） */
export function formatBackupTime(iso: string): string {
  if (!iso) return "—";
  return iso.slice(0, 16).replace("T", " ");
}

/** 备份状态展示元信息（标签 + 颜色） */
export const BACKUP_STATUS_META: Record<
  BackupItem["status"],
  { color: string; label: string }
> = {
  AVAILABLE: { color: "green", label: "可用" },
  CORRUPT: { color: "red", label: "损坏" },
};

/** 自动备份策略说明文案（P52「自动备份策略说明（每日）」） */
export function buildPolicyText(policy: BackupPolicy): string {
  const time = `${String(policy.dailyHour).padStart(2, "0")}:00`;
  const base = `自动备份策略：每日 ${time}（本地时间）自动备份一次，当天已有备份则跳过；${
    policy.schedulerEnabled ? "当前已启用。" : "当前已停用（BACKUP_SCHEDULER_ENABLED=false）。"
  }`;
  return `${base}备份文件存放于服务器目录：${policy.dir}`;
}
