/**
 * F10-04 数据备份（P52 备份恢复）：备份任务的生成与落盘。
 *
 * 方案（Windows/本地环境兼容）：
 * - 备份目录由 BACKUP_DIR 配置（相对路径按进程工作目录解析；默认 backend 运行目录下的 backups/），
 *   目录不存在时自动创建（mkdir recursive），Windows 反斜杠路径经 path.resolve 归一。
 * - 备份内容为逻辑快照 JSON：按 current_schema() 下的基础表逐表 SELECT * 全量导出，
 *   不依赖 pg_dump 等外部二进制（本地 Windows 无 PostgreSQL CLI 也能跑通）。
 * - 恢复（backup.service.restore）：事务内关闭触发器（session_replication_role=replica，
 *   绕过 audit_logs 只增触发器与外键）→ TRUNCATE 全部表 → 按快照重灌（json_populate_recordset），
 *   任一步失败整体回滚、库内数据不变。
 */
import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs';
import * as path from 'path';
import type { AppConfig } from '../config/app.config';
import { PrismaService } from '../prisma/prisma.service';
import {
  backupDatePrefix,
  buildBackupFilename,
  isBackupFilename,
  toDatePrefix,
} from './backup-file';

/** 备份文件条目（P52 备份列表：时间、大小、状态） */
export interface BackupItem {
  filename: string;
  /** 备份生成时间（文件名时间戳，ISO 字符串） */
  createdAt: string;
  sizeBytes: number;
  /** AVAILABLE：文件可解析；CORRUPT：文件损坏（JSON 解析失败 / 头部不符） */
  status: 'AVAILABLE' | 'CORRUPT';
  /** 快照内表数量（损坏时为 null） */
  tableCount: number | null;
  /** 快照内总行数（损坏时为 null） */
  rowCount: number | null;
}

/** 自动备份策略说明（P52「自动备份策略说明（每日）」） */
export interface BackupPolicy {
  /** 是否启用每日自动备份（BACKUP_SCHEDULER_ENABLED） */
  schedulerEnabled: boolean;
  /** 每日自动备份时间点（本地小时数，BACKUP_DAILY_HOUR，默认 3 点） */
  dailyHour: number;
  /** 备份存放目录（绝对路径） */
  dir: string;
}

/** 审计操作人（系统自动任务为 null） */
export interface BackupActor {
  id: string;
  name: string;
  role: string;
}

/** 恢复结果（规格书：备份操作 → 恢复结果） */
export interface RestoreResult {
  status: 'SUCCESS' | 'FAILED';
  filename: string;
  /** 实际重灌的表数量 */
  tableCount: number;
  /** 实际重灌的总行数 */
  rowCount: number;
  /** 恢复耗时（毫秒） */
  durationMs: number;
  /** 失败原因（成功时为 null） */
  message: string | null;
}

/** 快照内单表数据 */
interface SnapshotTable {
  rowCount: number;
  rows: Array<Record<string, unknown>>;
}

/** 备份快照文件结构（format 字段用于状态校验） */
interface Snapshot {
  format: string;
  version: number;
  generatedAt: string;
  tables: Record<string, SnapshotTable>;
}

/** 快照格式标识（版本化，向后兼容预留） */
const SNAPSHOT_FORMAT = 'csep-backup';
const SNAPSHOT_VERSION = 1;

/** Prisma 原生查询返回的表名行 */
interface TableNameRow {
  table_name: string;
}

@Injectable()
export class BackupService {
  private readonly logger = new Logger(BackupService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<AppConfig>,
  ) {}

  // ---------------------------------------------------------------------------
  // 备份目录（Windows/本地兼容：相对路径按 cwd 解析，目录自动创建）
  // ---------------------------------------------------------------------------

  /** 备份目录绝对路径（BACKUP_DIR 配置；默认运行目录下 backups/） */
  backupDir(): string {
    const configured = this.config.get<string>('backupDir') ?? 'backups';
    return path.isAbsolute(configured) ? configured : path.resolve(process.cwd(), configured);
  }

  /** 确保备份目录存在（幂等） */
  private ensureDir(): string {
    const dir = this.backupDir();
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  // ---------------------------------------------------------------------------
  // 备份列表（P52：时间、大小、状态、操作）
  // ---------------------------------------------------------------------------

  async list(): Promise<{ items: BackupItem[]; policy: BackupPolicy }> {
    const dir = this.backupDir();
    let entries: string[] = [];
    if (fs.existsSync(dir)) {
      entries = fs.readdirSync(dir).filter((name) => isBackupFilename(name));
    }
    const items = entries
      .map((name) => this.statItem(dir, name))
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    return { items, policy: this.policy() };
  }

  /** 备份策略说明（每日自动备份；当前实例配置快照） */
  policy(): BackupPolicy {
    const schedulerEnabled = this.config.get<boolean>('backupSchedulerEnabled') !== false;
    const dailyHour = this.config.get<number>('backupDailyHour') ?? 3;
    return { schedulerEnabled, dailyHour, dir: this.backupDir() };
  }

  /** 单个备份文件的列表条目（时间取文件名时间戳；状态按 JSON 头校验） */
  private statItem(dir: string, filename: string): BackupItem {
    const filePath = path.join(dir, filename);
    let sizeBytes = 0;
    try {
      sizeBytes = fs.statSync(filePath).size;
    } catch {
      // 竞态：列表期间文件被移除；保留占位（size 0 / CORRUPT）
    }
    // 生成时间取自文件名（backup-YYYYMMDD-HHmmss.json），与落盘时间一致
    const m = /^backup-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\.json$/.exec(filename);
    const createdAt = m
      ? new Date(
          Number(m[1]),
          Number(m[2]) - 1,
          Number(m[3]),
          Number(m[4]),
          Number(m[5]),
          Number(m[6]),
        ).toISOString()
      : new Date(0).toISOString();

    let status: BackupItem['status'] = 'CORRUPT';
    let tableCount: number | null = null;
    let rowCount: number | null = null;
    try {
      const snapshot = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Snapshot;
      if (
        snapshot.format === SNAPSHOT_FORMAT &&
        snapshot.tables &&
        typeof snapshot.tables === 'object'
      ) {
        status = 'AVAILABLE';
        tableCount = Object.keys(snapshot.tables).length;
        rowCount = Object.values(snapshot.tables).reduce((sum, t) => sum + (t.rowCount ?? 0), 0);
      }
    } catch {
      // 解析失败 → CORRUPT
    }
    return { filename, createdAt, sizeBytes, status, tableCount, rowCount };
  }

  // ---------------------------------------------------------------------------
  // 立即备份（POST /backup；系统每日自动备份复用同一实现）
  // ---------------------------------------------------------------------------

  /**
   * 执行一次备份：全表逻辑快照写入备份目录，并写审计日志（result 随成败）。
   * actor 为 null 时表示系统自动任务（审计 actor 置空，与 AuditLog 模型约定一致）。
   */
  async create(actor: BackupActor | null): Promise<BackupItem> {
    const startedAt = Date.now();
    const filename = buildBackupFilename(new Date());
    try {
      const snapshot = await this.buildSnapshot();
      const dir = this.ensureDir();
      const filePath = path.join(dir, filename);
      // 先写临时文件再原子改名，避免半途文件被当作可用备份
      const tmpPath = `${filePath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(snapshot), 'utf8');
      fs.renameSync(tmpPath, filePath);

      const sizeBytes = fs.statSync(filePath).size;
      await this.writeAudit(actor, 'backup.create', 'SUCCESS', {
        filename,
        sizeBytes,
        tableCount: Object.keys(snapshot.tables).length,
        rowCount: Object.values(snapshot.tables).reduce((sum, t) => sum + t.rowCount, 0),
        durationMs: Date.now() - startedAt,
        triggeredBy: actor ? 'MANUAL' : 'SCHEDULED',
      });
      this.logger.log(`备份完成：${filename}（${sizeBytes} 字节）`);
      return this.statItem(dir, filename);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await this.writeAudit(actor, 'backup.create', 'FAILURE', {
        filename,
        message,
        triggeredBy: actor ? 'MANUAL' : 'SCHEDULED',
      });
      throw err;
    }
  }

  /** 全表逻辑快照（current_schema() 下的基础表逐表 SELECT *） */
  private async buildSnapshot(): Promise<Snapshot> {
    const tables = await this.loadTableNames();
    const data: Record<string, SnapshotTable> = {};
    for (const table of tables) {
      const rows = (await this.prisma.$queryRawUnsafe(
        `SELECT * FROM ${quoteIdent(table)}`,
      )) as Array<Record<string, unknown>>;
      data[table] = { rowCount: rows.length, rows };
    }
    return {
      format: SNAPSHOT_FORMAT,
      version: SNAPSHOT_VERSION,
      generatedAt: new Date().toISOString(),
      tables: data,
    };
  }

  /** 当前 schema 下的全部基础表名（排除视图/物化视图/外部表） */
  private async loadTableNames(): Promise<string[]> {
    const rows = (await this.prisma.$queryRawUnsafe(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'
       ORDER BY table_name`,
    )) as TableNameRow[];
    return rows.map((r) => r.table_name).filter((name) => /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name));
  }

  // ---------------------------------------------------------------------------
  // 下载 / 恢复（P52 操作列）
  // ---------------------------------------------------------------------------

  /** 读取备份文件内容（下载用）；文件名白名单校验，杜绝路径穿越 */
  readForDownload(filename: string): { buffer: Buffer; filename: string } {
    const filePath = this.resolveExisting(filename);
    return { buffer: fs.readFileSync(filePath), filename };
  }

  /** 恢复流程：校验文件 → 事务内清库重灌 → 审计留痕（成败均写） */
  async restore(filename: string, actor: BackupActor): Promise<RestoreResult> {
    const startedAt = Date.now();
    const filePath = this.resolveExisting(filename);
    let snapshot: Snapshot;
    try {
      snapshot = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Snapshot;
    } catch {
      return this.failRestore(filename, actor, startedAt, 0, 0, '备份文件损坏（JSON 解析失败）');
    }
    if (snapshot.format !== SNAPSHOT_FORMAT || !snapshot.tables) {
      return this.failRestore(
        filename,
        actor,
        startedAt,
        0,
        0,
        '备份文件格式不符（缺少 csep-backup 头）',
      );
    }

    try {
      const { tableCount, rowCount } = await this.applySnapshot(snapshot);
      const durationMs = Date.now() - startedAt;
      await this.writeAudit(actor, 'backup.restore', 'SUCCESS', {
        filename,
        tableCount,
        rowCount,
        durationMs,
      });
      this.logger.log(`恢复完成：${filename}（${tableCount} 表 / ${rowCount} 行）`);
      return {
        status: 'SUCCESS',
        filename,
        tableCount,
        rowCount,
        durationMs,
        message: null,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return this.failRestore(
        filename,
        actor,
        startedAt,
        0,
        0,
        `恢复失败（事务已回滚，数据未变更）：${message}`,
      );
    }
  }

  /** 恢复失败收敛：写 FAILURE 审计 + 返回结果对象（不抛异常，前端展示 message） */
  private async failRestore(
    filename: string,
    actor: BackupActor,
    startedAt: number,
    tableCount: number,
    rowCount: number,
    message: string,
  ): Promise<RestoreResult> {
    await this.writeAudit(actor, 'backup.restore', 'FAILURE', {
      filename,
      message,
      durationMs: Date.now() - startedAt,
    });
    return {
      status: 'FAILED',
      filename,
      tableCount,
      rowCount,
      durationMs: Date.now() - startedAt,
      message,
    };
  }

  /**
   * 事务内应用快照（任一步失败整体回滚）：
   * 1. session_replication_role=replica 关闭触发器与外键（需数据库超级用户，
   *    兼绕过 audit_logs 只增触发器）；事务结束自动还原。
   * 2. TRUNCATE 全部基础表（CASCADE 处理表间引用）。
   * 3. 按快照逐表重灌（json_populate_recordset 按目标表列类型转换）。
   */
  private async applySnapshot(
    snapshot: Snapshot,
  ): Promise<{ tableCount: number; rowCount: number }> {
    const dbTables = await this.loadTableNames();
    const dbSet = new Set(dbTables);
    // 快照表必须仍存在于当前库（结构漂移时直接失败并给出明确原因）
    for (const table of Object.keys(snapshot.tables)) {
      if (!dbSet.has(table)) {
        throw new Error(`快照中的表在当前数据库不存在：${table}`);
      }
    }
    const allTables = dbTables.map(quoteIdent).join(', ');

    return this.prisma.$transaction(async (tx: PrismaTx) => {
      await tx.$executeRawUnsafe(`SELECT set_config('session_replication_role', 'replica', true)`);
      await tx.$executeRawUnsafe(`TRUNCATE TABLE ${allTables} CASCADE`);
      let tableCount = 0;
      let rowCount = 0;
      for (const [table, payload] of Object.entries(snapshot.tables)) {
        if (!payload.rows.length) continue;
        const json = JSON.stringify(payload.rows);
        await tx.$executeRawUnsafe(
          `INSERT INTO ${quoteIdent(table)} SELECT * FROM json_populate_recordset(NULL::${quoteIdent(table)}, $1::json)`,
          json,
        );
        tableCount += 1;
        rowCount += payload.rows.length;
      }
      return { tableCount, rowCount };
    });
  }

  // ---------------------------------------------------------------------------
  // 每日自动备份（F10-04 业务约定：每日自动备份）
  // ---------------------------------------------------------------------------

  /**
   * 每日备份（调度器入口，测试可注入 now）：当天（本地日期）已有备份则跳过，
   * 否则以系统身份执行一次备份（重启后不重复生成）。
   */
  async runDailyBackup(now: Date): Promise<{ skipped: boolean; item: BackupItem | null }> {
    const prefix = toDatePrefix(now);
    const dir = this.backupDir();
    const existing = fs.existsSync(dir)
      ? fs.readdirSync(dir).filter((name) => backupDatePrefix(name) === prefix)
      : [];
    if (existing.length > 0) {
      this.logger.log(`今日（${prefix}）已有备份 ${existing[0]}，跳过自动备份`);
      return { skipped: true, item: null };
    }
    const item = await this.create(null);
    return { skipped: false, item };
  }

  // ---------------------------------------------------------------------------
  // 内部工具
  // ---------------------------------------------------------------------------

  /** 校验文件名白名单并解析为备份目录内的绝对路径（不存在时 404） */
  private resolveExisting(filename: string): string {
    if (!isBackupFilename(filename)) {
      throw new BadRequestException('非法的备份文件名');
    }
    const filePath = path.join(this.backupDir(), filename);
    if (!fs.existsSync(filePath)) {
      throw new NotFoundException('备份文件不存在');
    }
    return filePath;
  }

  /** 写审计日志（F10-04：备份/恢复操作写审计日志；系统任务 actor 为空） */
  private async writeAudit(
    actor: BackupActor | null,
    action: string,
    result: 'SUCCESS' | 'FAILURE',
    detail: Record<string, unknown>,
  ): Promise<void> {
    try {
      await this.prisma.auditLog.create({
        data: {
          actorId: actor?.id,
          actorRole: (actor?.role ?? undefined) as never,
          actorName: actor?.name,
          action,
          targetType: 'backup',
          targetId: typeof detail.filename === 'string' ? (detail.filename as string) : null,
          result,
          reason: null,
          detail: detail as object,
        },
      });
    } catch (err) {
      // 审计写失败不阻断备份主流程（与 F5 告警写失败的处理一致）
      this.logger.warn(
        `审计日志写入失败（${action}）：${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}

/** 事务内客户端的最小类型面（避免对 Prisma.TransactionClient 的直接依赖扩散） */
interface PrismaTx {
  $executeRawUnsafe(sql: string, ...values: unknown[]): Promise<number>;
}

/** 标识符安全引用（表名来自 information_schema / 快照键白名单校验后使用） */
function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}
