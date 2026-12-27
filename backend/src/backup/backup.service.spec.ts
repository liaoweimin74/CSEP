import { BadRequestException, NotFoundException } from '@nestjs/common';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BackupService } from './backup.service';

/** 构造合法快照 JSON（csep-backup 头） */
function snapshotJson(
  tables: Record<string, { rowCount: number; rows: Array<Record<string, unknown>> }>,
): string {
  return JSON.stringify({
    format: 'csep-backup',
    version: 1,
    generatedAt: '2026-12-27T03:00:00.000Z',
    tables,
  });
}

describe('BackupService（F10-04 数据备份恢复）', () => {
  let service: BackupService;
  let tmpDir: string;
  let prisma: {
    $queryRawUnsafe: jest.Mock;
    $executeRawUnsafe: jest.Mock;
    $transaction: jest.Mock;
    auditLog: { create: jest.Mock };
  };
  let config: { get: jest.Mock };

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'csep-backup-test-'));
  });

  afterAll(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    jest.clearAllMocks();
    // 清空临时目录（避免用例间文件残留影响列表/判重）
    for (const f of fs.readdirSync(tmpDir)) {
      fs.rmSync(path.join(tmpDir, f), { recursive: true, force: true });
    }
    prisma = {
      $queryRawUnsafe: jest.fn(),
      $executeRawUnsafe: jest.fn(),
      $transaction: jest.fn(),
      auditLog: { create: jest.fn(async () => ({})) },
    };
    config = {
      get: jest.fn((key: string) =>
        key === 'backupDir'
          ? tmpDir
          : key === 'backupSchedulerEnabled'
            ? true
            : key === 'backupDailyHour'
              ? 3
              : undefined,
      ),
    };
    service = new BackupService(prisma as never, config as never);
  });

  const ACTOR = { id: 'admin-1', name: '系统管理员', role: 'SYSTEM_ADMIN' };

  /** 表清单与逐表 SELECT 的统一打桩 */
  function stubQueries(rowsByTable: Record<string, Array<Record<string, unknown>>>): void {
    prisma.$queryRawUnsafe.mockImplementation(async (sql: string) => {
      if (sql.includes('information_schema.tables')) {
        return Object.keys(rowsByTable)
          .sort()
          .map((t) => ({ table_name: t }));
      }
      const table = /FROM "([^"]+)"/.exec(sql)?.[1] ?? '';
      return rowsByTable[table] ?? [];
    });
  }

  // ---------------------------------------------------------------------------
  // 立即备份
  // ---------------------------------------------------------------------------

  describe('create（立即备份）', () => {
    it('全表快照落盘 + 审计 SUCCESS（MANUAL），返回 AVAILABLE 条目', async () => {
      stubQueries({
        users: [
          { id: 'u1', name: '张三' },
          { id: 'u2', name: '李四' },
        ],
        audit_logs: [],
      });

      const item = await service.create(ACTOR);

      expect(item.status).toBe('AVAILABLE');
      expect(item.tableCount).toBe(2);
      expect(item.rowCount).toBe(2);
      expect(item.sizeBytes).toBeGreaterThan(0);
      expect(item.filename).toMatch(/^backup-\d{8}-\d{6}\.json$/);

      // 备份文件已落盘（无 .tmp 残留），内容含 csep-backup 头
      const files = fs.readdirSync(tmpDir);
      expect(files).toContain(item.filename);
      expect(files.some((f) => f.endsWith('.tmp'))).toBe(false);
      const content = JSON.parse(fs.readFileSync(path.join(tmpDir, item.filename), 'utf8')) as {
        format: string;
        tables: Record<string, unknown>;
      };
      expect(content.format).toBe('csep-backup');
      expect(Object.keys(content.tables)).toEqual(['audit_logs', 'users']);

      // 审计：backup.create / SUCCESS / MANUAL / 目标为备份文件
      expect(prisma.auditLog.create).toHaveBeenCalledTimes(1);
      const audit = prisma.auditLog.create.mock.calls[0][0].data;
      expect(audit.action).toBe('backup.create');
      expect(audit.result).toBe('SUCCESS');
      expect(audit.actorId).toBe('admin-1');
      expect(audit.targetType).toBe('backup');
      expect(audit.detail.triggeredBy).toBe('MANUAL');
    });

    it('快照查询失败：审计 FAILURE 并向上抛错', async () => {
      prisma.$queryRawUnsafe.mockRejectedValue(new Error('数据库连接失败'));

      await expect(service.create(ACTOR)).rejects.toThrow('数据库连接失败');

      const audit = prisma.auditLog.create.mock.calls[0][0].data;
      expect(audit.action).toBe('backup.create');
      expect(audit.result).toBe('FAILURE');
      expect(audit.detail.message).toBe('数据库连接失败');
    });
  });

  // ---------------------------------------------------------------------------
  // 备份列表
  // ---------------------------------------------------------------------------

  describe('list（备份列表）', () => {
    it('仅列出备份文件，含时间/大小/状态/表数/行数，按时间倒序；策略说明随列表返回', async () => {
      fs.writeFileSync(
        path.join(tmpDir, 'backup-20261226-030000.json'),
        snapshotJson({
          users: { rowCount: 3, rows: [] },
        }),
      );
      fs.writeFileSync(path.join(tmpDir, 'backup-20261227-030000.json'), 'not-json{{');
      fs.writeFileSync(path.join(tmpDir, 'unrelated.txt'), 'ignore me');

      const result = await service.list();

      expect(result.items.map((i) => i.filename)).toEqual([
        'backup-20261227-030000.json',
        'backup-20261226-030000.json',
      ]);
      expect(result.items[1].status).toBe('AVAILABLE');
      expect(result.items[1].tableCount).toBe(1);
      expect(result.items[1].rowCount).toBe(3);
      expect(result.items[1].createdAt).toBe(new Date(2026, 11, 26, 3, 0, 0).toISOString());
      // 损坏文件标记 CORRUPT（可据此在页面提示不可恢复）
      expect(result.items[0].status).toBe('CORRUPT');
      expect(result.items[0].tableCount).toBeNull();

      expect(result.policy.schedulerEnabled).toBe(true);
      expect(result.policy.dailyHour).toBe(3);
      expect(result.policy.dir).toBe(tmpDir);
    });
  });

  // ---------------------------------------------------------------------------
  // 下载
  // ---------------------------------------------------------------------------

  describe('readForDownload（下载）', () => {
    it('返回文件内容；文件名白名单外抛 400，文件不存在抛 404', async () => {
      fs.writeFileSync(path.join(tmpDir, 'backup-20261227-030000.json'), 'payload');

      const file = service.readForDownload('backup-20261227-030000.json');
      expect(file.filename).toBe('backup-20261227-030000.json');
      expect(file.buffer.toString('utf8')).toBe('payload');

      expect(() => service.readForDownload('../attack.json')).toThrow(BadRequestException);
      expect(() => service.readForDownload('backup-20990101-000000.json')).toThrow(
        NotFoundException,
      );
    });
  });

  // ---------------------------------------------------------------------------
  // 恢复
  // ---------------------------------------------------------------------------

  describe('restore（恢复）', () => {
    it('事务内关触发器 → TRUNCATE 全表 → 按快照重灌；审计 SUCCESS', async () => {
      fs.writeFileSync(
        path.join(tmpDir, 'backup-20261226-030000.json'),
        snapshotJson({
          users: { rowCount: 2, rows: [{ id: 'u1' }, { id: 'u2' }] },
          audit_logs: { rowCount: 0, rows: [] },
        }),
      );
      prisma.$queryRawUnsafe.mockResolvedValue([
        { table_name: 'audit_logs' },
        { table_name: 'users' },
      ]);
      const tx = { $executeRawUnsafe: jest.fn(async () => 1) };
      prisma.$transaction.mockImplementation(async (cb: (t: unknown) => Promise<unknown>) =>
        cb(tx),
      );

      const result = await service.restore('backup-20261226-030000.json', ACTOR);

      expect(result.status).toBe('SUCCESS');
      expect(result.tableCount).toBe(1); // 空表不重灌，只计非空表
      expect(result.rowCount).toBe(2);
      expect(result.message).toBeNull();

      const sql = tx.$executeRawUnsafe.mock.calls.map((c) => (c as unknown[])[0] as string);
      expect(sql[0]).toContain("set_config('session_replication_role', 'replica'");
      expect(sql[1]).toBe('TRUNCATE TABLE "audit_logs", "users" CASCADE');
      expect(sql[2]).toContain('INSERT INTO "users"');
      expect(sql[2]).toContain('json_populate_recordset(NULL::"users"');
      expect((tx.$executeRawUnsafe.mock.calls[2] as unknown[])[1]).toBe(
        JSON.stringify([{ id: 'u1' }, { id: 'u2' }]),
      );

      const audit = prisma.auditLog.create.mock.calls[0][0].data;
      expect(audit.action).toBe('backup.restore');
      expect(audit.result).toBe('SUCCESS');
      expect(audit.detail.filename).toBe('backup-20261226-030000.json');
    });

    it('快照表在当前库不存在：恢复失败（FAILED）且写 FAILURE 审计', async () => {
      fs.writeFileSync(
        path.join(tmpDir, 'backup-20261226-030000.json'),
        snapshotJson({ ghost_table: { rowCount: 1, rows: [{ id: 'g1' }] } }),
      );
      prisma.$queryRawUnsafe.mockResolvedValue([{ table_name: 'users' }]);
      const tx = { $executeRawUnsafe: jest.fn() };
      prisma.$transaction.mockImplementation(async (cb: (t: unknown) => Promise<unknown>) =>
        cb(tx),
      );

      const result = await service.restore('backup-20261226-030000.json', ACTOR);

      expect(result.status).toBe('FAILED');
      expect(result.message).toContain('ghost_table');
      expect(tx.$executeRawUnsafe).not.toHaveBeenCalled(); // 事务尚未开启
      const audit = prisma.auditLog.create.mock.calls[0][0].data;
      expect(audit.result).toBe('FAILURE');
    });

    it('事务执行失败：返回 FAILED（提示已回滚）且写 FAILURE 审计', async () => {
      fs.writeFileSync(
        path.join(tmpDir, 'backup-20261226-030000.json'),
        snapshotJson({ users: { rowCount: 1, rows: [{ id: 'u1' }] } }),
      );
      prisma.$queryRawUnsafe.mockResolvedValue([{ table_name: 'users' }]);
      const tx = { $executeRawUnsafe: jest.fn().mockRejectedValueOnce(new Error('权限不足')) };
      prisma.$transaction.mockImplementation(async (cb: (t: unknown) => Promise<unknown>) =>
        cb(tx),
      );

      const result = await service.restore('backup-20261226-030000.json', ACTOR);

      expect(result.status).toBe('FAILED');
      expect(result.message).toContain('回滚');
      expect(result.message).toContain('权限不足');
      const audit = prisma.auditLog.create.mock.calls[0][0].data;
      expect(audit.result).toBe('FAILURE');
    });

    it('损坏/格式不符的备份文件：直接 FAILED，不动数据库', async () => {
      fs.writeFileSync(path.join(tmpDir, 'backup-20261225-030000.json'), '{oops');
      fs.writeFileSync(
        path.join(tmpDir, 'backup-20261224-030000.json'),
        JSON.stringify({ foo: 'bar' }),
      );
      const tx = { $executeRawUnsafe: jest.fn() };
      prisma.$transaction.mockImplementation(async (cb: (t: unknown) => Promise<unknown>) =>
        cb(tx),
      );

      const bad = await service.restore('backup-20261225-030000.json', ACTOR);
      const wrongFormat = await service.restore('backup-20261224-030000.json', ACTOR);

      expect(bad.status).toBe('FAILED');
      expect(bad.message).toContain('损坏');
      expect(wrongFormat.status).toBe('FAILED');
      expect(wrongFormat.message).toContain('格式不符');
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.auditLog.create).toHaveBeenCalledTimes(2);
    });
  });

  // ---------------------------------------------------------------------------
  // 每日自动备份
  // ---------------------------------------------------------------------------

  describe('runDailyBackup（每日自动备份判定）', () => {
    it('当天已有备份：跳过，不重复生成', async () => {
      fs.writeFileSync(
        path.join(tmpDir, 'backup-20261227-080000.json'),
        snapshotJson({
          users: { rowCount: 0, rows: [] },
        }),
      );

      const result = await service.runDailyBackup(new Date(2026, 11, 27, 15, 0, 0));

      expect(result.skipped).toBe(true);
      expect(result.item).toBeNull();
      expect(prisma.$queryRawUnsafe).not.toHaveBeenCalled();
      expect(prisma.auditLog.create).not.toHaveBeenCalled();
    });

    it('当天无备份：以系统身份生成（审计 actor 为空，triggeredBy=SCHEDULED）', async () => {
      stubQueries({ users: [{ id: 'u1' }] });

      const result = await service.runDailyBackup(new Date(2026, 11, 27, 3, 0, 0));

      expect(result.skipped).toBe(false);
      expect(result.item).not.toBeNull();
      expect(result.item?.filename).toMatch(/^backup-20261227-\d{6}\.json$/);
      const audit = prisma.auditLog.create.mock.calls[0][0].data;
      expect(audit.actorId).toBeUndefined();
      expect(audit.detail.triggeredBy).toBe('SCHEDULED');
    });
  });
});
