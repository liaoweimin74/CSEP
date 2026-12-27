import {
  buildBackupFilename,
  backupDatePrefix,
  isBackupFilename,
  toDatePrefix,
} from './backup-file';

describe('backup-file（F10-04 备份文件名工具）', () => {
  it('buildBackupFilename 生成 backup-YYYYMMDD-HHmmss.json（本地时间）', () => {
    expect(buildBackupFilename(new Date(2026, 11, 27, 8, 5, 3))).toBe(
      'backup-20261227-080503.json',
    );
    expect(buildBackupFilename(new Date(2026, 0, 2, 23, 59, 59))).toBe(
      'backup-20260102-235959.json',
    );
  });

  it('isBackupFilename 白名单校验：合法文件名通过，路径穿越/分隔符/扩展名不符拒绝', () => {
    expect(isBackupFilename('backup-20261227-080503.json')).toBe(true);
    expect(isBackupFilename('../secret.txt')).toBe(false);
    expect(isBackupFilename('backup.json')).toBe(false);
    expect(isBackupFilename('backup-20261227-080503.json.bak')).toBe(false);
    expect(isBackupFilename('sub/backup-20261227-080503.json')).toBe(false);
    expect(isBackupFilename('sub\\backup-20261227-080503.json')).toBe(false);
    expect(isBackupFilename('')).toBe(false);
    expect(isBackupFilename('backup-20261227-080503.json/..')).toBe(false);
  });

  it('backupDatePrefix 提取日期部分；非法文件名返回 null', () => {
    expect(backupDatePrefix('backup-20261227-080503.json')).toBe('20261227');
    expect(backupDatePrefix('not-a-backup.json')).toBeNull();
  });

  it('toDatePrefix 与文件名日期部分一致（本地时间）', () => {
    expect(toDatePrefix(new Date(2026, 11, 27, 23, 59, 59))).toBe('20261227');
    expect(toDatePrefix(new Date(2026, 0, 1, 0, 0, 0))).toBe('20260101');
  });
});
