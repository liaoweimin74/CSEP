/**
 * F10-04 备份文件 · 文件名与校验（纯函数，无 I/O，便于单测）。
 *
 * 备份文件固定为 `backup-YYYYMMDD-HHmmss.json`（本地时间戳）：
 * - 文件名即元数据（生成时间），下载/恢复接口按此白名单校验，
 *   天然杜绝路径穿越（../、绝对路径、分隔符均不匹配）。
 */

/** 备份文件名格式（含扩展名） */
export const BACKUP_FILE_PATTERN = /^backup-\d{8}-\d{6}\.json$/;

/** 日期部分（YYYYMMDD），用于「每日自动备份」判重 */
export const BACKUP_DATE_PREFIX_PATTERN = /^backup-(\d{8})-\d{6}\.json$/;

/** 补零 */
function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** 由时间生成备份文件名（本地时间：backup-YYYYMMDD-HHmmss.json） */
export function buildBackupFilename(date: Date): string {
  const y = date.getFullYear();
  const mo = pad2(date.getMonth() + 1);
  const d = pad2(date.getDate());
  const h = pad2(date.getHours());
  const mi = pad2(date.getMinutes());
  const s = pad2(date.getSeconds());
  return `backup-${y}${mo}${d}-${h}${mi}${s}.json`;
}

/** 是否为合法备份文件名（白名单：同时拒绝路径分隔符，杜绝路径穿越） */
export function isBackupFilename(name: string): boolean {
  if (!name || name.includes('/') || name.includes('\\') || name.includes('..')) return false;
  return BACKUP_FILE_PATTERN.test(name);
}

/** 取备份文件名中的日期部分（YYYYMMDD）；非法文件名返回 null */
export function backupDatePrefix(name: string): string | null {
  const m = BACKUP_DATE_PREFIX_PATTERN.exec(name);
  return m ? (m[1] as string) : null;
}

/** 时间戳转 YYYYMMDD（本地时间） */
export function toDatePrefix(date: Date): string {
  return `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}`;
}
