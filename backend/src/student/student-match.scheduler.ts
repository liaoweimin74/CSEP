/**
 * T17 定时扫描唯一宿主 · StudentMatchScheduler（REV-2 / REV-4 / REV-5）。
 *
 * 职责：
 * - runDailyScan(now)：毕业学年候选学生自动开启批量扫描——游标分页（batchSize 默认 100、
 *   上限 500、maxPages 默认 50 → 单次最多约 5,000 名）+ system_configs 断点续跑 +
 *   单学生事务失败不中断整批（student_match_scan_failed 计数，OBS-2 纳入日检）+
 *   背压跳过重算入队转 deferred 补偿（SUG-7 / OBS-1）；
 * - Redis Advisory 锁：`SET csep:student-match:scan:<target>:<yyyy-MM-dd> <instanceId> NX PX 600000`，
 *   finally 以 Lua compare-and-del 释放（仅删本实例锁值，防锁过期误删，SUG-7）；
 *   即便锁异常失效，GraduationMatchService 的 eventKey + CAS 仍保证数据幂等；
 * - deferred 补偿：system_configs 键 `t17.match_enqueue_deferred`（Json 数组，
 *   批间追加去重、上限 studentMatchDeferredLimit、溢出转 WARN）；
 *   每次运行入口（Advisory 锁分支前，S-5 统一处理）队列低于阈值即逐个入队
 *   成功后再移除 id（OBS-1）；
 * - 队列降级（matchQueueEnabled=false / Redis 不可用）：不执行扫描，计
 *   student_match_scan_disabled，由学生端 match-status / GET /match/me/jobs 惰性兜底
 *   补偿（B-1 已接线：MatchQueryService 列表入口触发 ensureAutoEnabledForUser）。
 *
 * repeatable job（每日 01:00，学年起始月同源时区）由 StudentMatchQueue 的最小 Worker
 * 消费并调用 runDailyScan(new Date())（REV-5 方向 ①）；多实例去重 = repeatable 单份注册
 * + 单队列单消费者 + Advisory 锁 + eventKey/CAS 四层兜底。
 */
import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import type { AppConfig } from '../config/app.config';
import { PrismaService } from '../prisma/prisma.service';
import { MatchQueueService } from '../match/queue/match-queue.service';
import { MATCH_JOB_CALCULATE, studentCalculateJobId } from '../match/queue/match-queue.constants';
import { getAcademicYearParts, type AcademicYearConfig } from './academic-year';
import { GraduationMatchService } from './graduation-match.service';
import {
  StudentMatchMetricsService,
  type StudentMatchScanSummary,
} from './student-match.metrics.service';

/** Advisory 锁键前缀（含 targetGraduationYear 与本地日期，按学年维度隔离） */
export const SCAN_LOCK_KEY_PREFIX = 'csep:student-match:scan:';

/** Advisory 锁 TTL（毫秒）：覆盖单轮扫描最坏耗时，过期由 eventKey+CAS 兜底 */
export const SCAN_LOCK_TTL_MS = 600_000;

/** 断点续跑游标键（system_configs，零 schema 变更） */
export const SCAN_CURSOR_KEY = 't17.graduation_auto_enable_cursor';

/** deferred 补偿集合键（system_configs，零 schema 变更） */
export const SCAN_DEFERRED_KEY = 't17.match_enqueue_deferred';

/** Lua compare-and-del：仅当锁值仍为本实例 instanceId 时删除（SUG-7 防过期误删） */
const COMPARE_AND_DEL_LUA =
  "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

/** 游标断点值（system_configs.value JSON） */
export interface ScanCursorValue {
  targetGraduationYear: number;
  lastStudentId: string | null;
  updatedAt: string;
}

/** 将数组按并发上限逐个执行（保序，失败由 fn 内部吞掉并在结果中标记） */
export async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from(
    { length: Math.max(1, Math.min(concurrency, items.length)) },
    async () => {
      for (;;) {
        const index = next;
        next += 1;
        if (index >= items.length) return;
        results[index] = await fn(items[index], index);
      }
    },
  );
  await Promise.all(workers);
  return results;
}

function emptySummary(): StudentMatchScanSummary {
  return {
    disabled: false,
    lockSkipped: false,
    truncated: false,
    scanned: 0,
    enabled: 0,
    skippedEventKey: 0,
    failed: 0,
    enqueueDeferred: 0,
    emailPending: 0,
    durationMs: 0,
  };
}

@Injectable()
export class StudentMatchScheduler implements OnModuleDestroy {
  private readonly logger = new Logger(StudentMatchScheduler.name);
  private academicYearConfig: AcademicYearConfig = {
    startMonth: this.config.get<number>('academicYearStartMonth') ?? 9,
    timeZone: this.config.get<string>('academicYearTimezone') ?? 'Asia/Shanghai',
  };
  /** Advisory 锁专用 Redis 客户端（惰性创建；连接失败不阻断扫描，eventKey+CAS 兜底） */
  private lockClient: Redis | null = null;
  private readonly instanceId = `scan-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<AppConfig>,
    private readonly matchQueue: MatchQueueService,
    private readonly graduation: GraduationMatchService,
    private readonly metrics: StudentMatchMetricsService,
  ) {}

  onModuleDestroy(): void {
    void this.lockClient?.quit().catch(() => undefined);
    this.lockClient = null;
  }

  // -------------------------------------------------------------------------
  // 扫描主入口（最小 Worker processor 调用；单测可直接注入 now）
  // -------------------------------------------------------------------------

  async runDailyScan(now: Date = new Date()): Promise<StudentMatchScanSummary> {
    const startedAt = Date.now();
    const summary = emptySummary();

    // 队列降级（matchQueueEnabled=false / Redis 不可用）：不执行扫描，惰性兜底补偿（§4）
    if (!this.matchQueue.isAvailable) {
      summary.disabled = true;
      summary.durationMs = Date.now() - startedAt;
      this.metrics.recordScanRun(summary);
      this.logger.warn(
        '匹配队列不可用（降级中），本轮毕业学年自动开启扫描跳过：由学生端 match-status / GET /match/me/jobs 惰性兜底补偿（B-1 已接线）',
      );
      return summary;
    }

    const cfg = this.resolveConfig();
    const { targetGraduationYear } = getAcademicYearParts(now, cfg);

    // deferred 补偿统一在 Advisory 锁分支之前处理（S-5）：锁被他实例持有提前返回时
    // 也执行补队，消除「锁跳过 → deferred 补偿一并被跳过」的单日缺口；
    // 本轮扫描期间新产生的 deferred id 已持久化，由下次运行入口统一补偿。
    const deferred = await this.processDeferredEnqueue();
    summary.enqueueDeferred += deferred.retained;
    if (deferred.enqueued > 0) {
      this.logger.log(
        `deferred 重算补队：入队 ${deferred.enqueued} 个（保留 ${deferred.retained} 个待下次）`,
      );
    }

    // Advisory 锁：多实例/手动触发并发去重（第二层保险；第一层为 repeatable 单份注册）
    const lock = await this.acquireScanLock(targetGraduationYear, now, cfg);
    if (!lock.acquired) {
      summary.lockSkipped = true;
      summary.durationMs = Date.now() - startedAt;
      this.metrics.recordScanRun(summary);
      this.logger.warn(
        `Advisory 锁被其他实例持有（${lock.key}），本轮扫描跳过（每实例锁内单执行）`,
      );
      return summary;
    }

    try {
      await this.scanCandidates(targetGraduationYear, now, cfg, summary);
    } finally {
      await this.releaseScanLock(lock);
    }

    summary.durationMs = Date.now() - startedAt;
    this.metrics.recordScanRun(summary);
    this.logger.log(
      `毕业学年自动开启扫描完成（target=${targetGraduationYear}）：候选 ${summary.scanned}，` +
        `开启 ${summary.enabled}，跳过(同学年已决) ${summary.skippedEventKey}，失败 ${summary.failed}，` +
        `deferred ${summary.enqueueDeferred}，邮件 PENDING ${summary.emailPending}` +
        `${summary.truncated ? '，触及上限断点续跑' : ''}，耗时 ${summary.durationMs}ms`,
    );
    return summary;
  }

  // -------------------------------------------------------------------------
  // 候选扫描：游标分页 + 断点续跑 + 背压
  // -------------------------------------------------------------------------

  private async scanCandidates(
    targetGraduationYear: number,
    now: Date,
    cfg: AcademicYearConfig,
    summary: StudentMatchScanSummary,
  ): Promise<void> {
    const batchSize = Math.min(
      Math.max(1, this.config.get<number>('studentMatchScanBatchSize') ?? 100),
      500,
    );
    const maxPages = Math.max(1, this.config.get<number>('studentMatchScanMaxPages') ?? 50);
    const concurrency = Math.max(1, this.config.get<number>('studentMatchScanConcurrency') ?? 2);
    const paceMs = Math.max(0, this.config.get<number>('studentMatchEnqueuePaceMs') ?? 200);
    const threshold = Math.max(
      0,
      this.config.get<number>('studentMatchQueueBacklogThreshold') ?? 2000,
    );

    // 断点续跑：同学年断点取 lastStudentId 续扫；跨学年丢弃旧游标从头开始（§5）
    let lastStudentId = await this.loadCursor(targetGraduationYear);
    let truncated = false;

    for (let page = 0; page < maxPages; page += 1) {
      const students = await this.prisma.student.findMany({
        where: {
          graduationYear: targetGraduationYear,
          ...(lastStudentId ? { id: { gt: lastStudentId } } : {}),
        },
        orderBy: { id: 'asc' },
        take: batchSize,
        select: { id: true, userId: true },
      });
      if (students.length === 0) {
        // 扫描完毕：清空游标（§5）
        await this.prisma.systemConfig.deleteMany({ where: { key: SCAN_CURSOR_KEY } });
        return;
      }

      // 背压判定（每批一次）：队列不可用或等待任务超阈值 → 跳过重算入队转 deferred
      const backlogOver = await this.isBacklogOver(threshold);

      const outcomes = await mapWithConcurrency(students, concurrency, async (student) => {
        try {
          const outcome = await this.graduation.autoEnableForStudent({
            userId: student.userId,
            studentId: student.id,
            targetGraduationYear,
            now,
            skipEnqueue: backlogOver,
          });
          if (outcome.enabled && backlogOver) {
            return { ok: true, enabled: true, deferred: true };
          }
          return { ok: true, enabled: outcome.enabled, deferred: false };
        } catch (err) {
          // 单学生事务失败不中断整批：计 failed 指标（OBS-2 纳入日检）继续下一学生
          this.logger.warn(
            `毕业学年自动开启失败（studentId=${student.id}）：${
              err instanceof Error ? err.message : String(err)
            }`,
          );
          return { ok: false, enabled: false, deferred: false };
        }
      });

      for (const outcome of outcomes) {
        summary.scanned += 1;
        if (!outcome.ok) {
          summary.failed += 1;
        } else if (outcome.deferred) {
          summary.enabled += 1;
          summary.enqueueDeferred += 1;
        } else if (outcome.enabled) {
          summary.enabled += 1;
        } else {
          summary.skippedEventKey += 1;
        }
      }

      // deferred id 集合追加持久化（批间追加去重，溢出转 WARN）
      if (backlogOver) {
        const deferredIds = students
          .map((student, idx) => (outcomes[idx]?.deferred ? student.id : null))
          .filter((id): id is string => typeof id === 'string');
        if (deferredIds.length > 0) {
          await this.appendDeferredIds(deferredIds);
        }
      }

      lastStudentId = students[students.length - 1].id;
      await this.saveCursor(targetGraduationYear, lastStudentId);

      // 触及 maxPages 上限：保留断点，下一轮续跑（§5）
      if (students.length < batchSize) {
        await this.prisma.systemConfig.deleteMany({ where: { key: SCAN_CURSOR_KEY } });
        return;
      }
      if (page === maxPages - 1) {
        truncated = true;
        break;
      }
      if (paceMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, paceMs));
      }
    }

    summary.truncated = truncated;
    if (truncated) {
      this.logger.warn(
        `毕业学年自动开启扫描触及 maxPages=${maxPages} 上限（scanTruncated），已保存断点待下轮续跑`,
      );
    }
  }

  // -------------------------------------------------------------------------
  // deferred 补偿（OBS-1：逐个入队成功后再移除 id）
  // -------------------------------------------------------------------------

  /** 队列可用且等待任务数未超阈值时，对 deferred 集合逐个入队重算；成功才移除 id */
  async processDeferredEnqueue(): Promise<{ enqueued: number; retained: number }> {
    const ids = await this.readDeferredIds();
    if (ids.length === 0) {
      return { enqueued: 0, retained: 0 };
    }
    const queue = this.matchQueue.currentQueue;
    const threshold = Math.max(
      0,
      this.config.get<number>('studentMatchQueueBacklogThreshold') ?? 2000,
    );
    if (!queue || !this.matchQueue.isAvailable || (await this.waitingCount()) > threshold) {
      return { enqueued: 0, retained: ids.length };
    }

    const maxAttempts = this.config.get<number>('matchJobMaxAttempts') ?? 3;
    const retained: string[] = [];
    let enqueued = 0;
    for (const studentId of ids) {
      try {
        // OBS-1：await 单个入队，成功才视为已补偿；失败保留 id 次日重试
        await queue.add(
          MATCH_JOB_CALCULATE,
          {
            kind: MATCH_JOB_CALCULATE,
            scope: 'STUDENT',
            studentId,
            source: 'student.match.deferred_reenqueue',
          },
          {
            jobId: studentCalculateJobId(studentId),
            attempts: maxAttempts,
            backoff: { type: 'exponential', delay: 3000 },
          },
        );
        enqueued += 1;
      } catch (err) {
        retained.push(studentId);
        this.logger.warn(
          `deferred 重算补队失败（studentId=${studentId}）：${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }
    await this.writeDeferredIds(retained);
    return { enqueued, retained: retained.length };
  }

  /** 读 deferred 集合（system_configs JSON 数组，容错损坏值） */
  private async readDeferredIds(): Promise<string[]> {
    const row = await this.prisma.systemConfig.findUnique({ where: { key: SCAN_DEFERRED_KEY } });
    const value = row?.value as unknown;
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
  }

  /** 写 deferred 集合（追加去重 + 上限截断，溢出 WARN 转既有清理/全量重算兜底） */
  private async appendDeferredIds(ids: string[]): Promise<void> {
    const existing = await this.readDeferredIds();
    const limit = Math.max(1, this.config.get<number>('studentMatchDeferredLimit') ?? 10000);
    const merged = [...new Set([...existing, ...ids])];
    if (merged.length > limit) {
      this.logger.warn(
        `deferred 集合超过上限 ${limit}（当前 ${merged.length}），截断保留前 ${limit} 条，余量依赖既有清理/全量重算兜底`,
      );
    }
    await this.writeDeferredIds(merged.slice(0, limit));
  }

  private async writeDeferredIds(ids: string[]): Promise<void> {
    if (ids.length === 0) {
      await this.prisma.systemConfig.deleteMany({ where: { key: SCAN_DEFERRED_KEY } });
      return;
    }
    await this.prisma.systemConfig.upsert({
      where: { key: SCAN_DEFERRED_KEY },
      update: { value: ids as unknown as import('@prisma/client').Prisma.InputJsonValue },
      create: {
        key: SCAN_DEFERRED_KEY,
        value: ids as unknown as import('@prisma/client').Prisma.InputJsonValue,
        category: 'matching',
        description: 'T17 毕业学年自动开启：背压/降级期延迟重算的学生 ID 集合',
      },
    });
  }

  // -------------------------------------------------------------------------
  // 游标断点（system_configs）
  // -------------------------------------------------------------------------

  private async loadCursor(targetGraduationYear: number): Promise<string | null> {
    const row = await this.prisma.systemConfig.findUnique({ where: { key: SCAN_CURSOR_KEY } });
    const value = row?.value as ScanCursorValue | undefined;
    if (!value || value.targetGraduationYear !== targetGraduationYear) {
      return null; // 跨学年换键：丢弃旧游标从头开始（§3 跨学年语义）
    }
    return value.lastStudentId ?? null;
  }

  private async saveCursor(targetGraduationYear: number, lastStudentId: string): Promise<void> {
    const value: ScanCursorValue = {
      targetGraduationYear,
      lastStudentId,
      updatedAt: new Date().toISOString(),
    };
    await this.prisma.systemConfig.upsert({
      where: { key: SCAN_CURSOR_KEY },
      update: { value: value as unknown as import('@prisma/client').Prisma.InputJsonValue },
      create: {
        key: SCAN_CURSOR_KEY,
        value: value as unknown as import('@prisma/client').Prisma.InputJsonValue,
        category: 'matching',
        description: 'T17 毕业学年自动开启：游标分页断点续跑游标',
      },
    });
  }

  // -------------------------------------------------------------------------
  // Advisory 锁（ioredis；Lua compare-and-del 释放，SUG-7）
  // -------------------------------------------------------------------------

  /** 获取扫描锁；Redis 不可用时不阻断扫描（eventKey + CAS 数据层幂等兜底） */
  private async acquireScanLock(
    targetGraduationYear: number,
    now: Date,
    cfg: AcademicYearConfig,
  ): Promise<{
    acquired: boolean;
    key: string | null;
    client: Redis | null;
    instanceId: string | null;
  }> {
    const client = await this.getLockClient();
    if (!client) {
      return { acquired: true, key: null, client: null, instanceId: null };
    }
    const key = `${SCAN_LOCK_KEY_PREFIX}${targetGraduationYear}:${this.localDateKey(now, cfg)}`;
    try {
      const acquired = await client.set(key, this.instanceId, 'PX', SCAN_LOCK_TTL_MS, 'NX');
      return {
        acquired: acquired === 'OK',
        key,
        client,
        instanceId: this.instanceId,
      };
    } catch (err) {
      this.logger.warn(
        `Advisory 锁获取失败（不阻断扫描，eventKey+CAS 兜底）：${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return { acquired: true, key: null, client: null, instanceId: null };
    }
  }

  /** 锁释放：Lua 值比对后删除，仅删本实例锁值（防锁过期被他实例获取后误删） */
  private async releaseScanLock(lock: {
    key: string | null;
    client: Redis | null;
    instanceId: string | null;
  }): Promise<void> {
    if (!lock.key || !lock.client || !lock.instanceId) {
      return;
    }
    try {
      await lock.client.eval(COMPARE_AND_DEL_LUA, 1, lock.key, lock.instanceId);
    } catch (err) {
      this.logger.warn(
        `Advisory 锁释放失败（TTL 过期自动回收）：${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  /** 锁客户端（惰性创建，连接/命令失败返回 null 由调用方降级） */
  private async getLockClient(): Promise<Redis | null> {
    if (this.lockClient) {
      try {
        await this.lockClient.ping();
        return this.lockClient;
      } catch {
        return null;
      }
    }
    try {
      const client = new Redis(this.config.get<string>('redisUrl') ?? 'redis://localhost:6379', {
        maxRetriesPerRequest: 1,
        connectTimeout: 3000,
        lazyConnect: false,
      });
      await client.ping();
      this.lockClient = client;
      return client;
    } catch (err) {
      this.logger.warn(
        `Advisory 锁 Redis 连接失败（不阻断扫描，eventKey+CAS 兜底）：${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return null;
    }
  }

  // -------------------------------------------------------------------------
  // 小工具
  // -------------------------------------------------------------------------

  private resolveConfig(): AcademicYearConfig {
    try {
      this.academicYearConfig = {
        startMonth: this.config.get<number>('academicYearStartMonth') ?? 9,
        timeZone: this.config.get<string>('academicYearTimezone') ?? 'Asia/Shanghai',
      };
    } catch {
      // 配置缺失回退默认（GraduationMatchService.onModuleInit 已做启动校验）
    }
    return this.academicYearConfig;
  }

  /** 学年时区下的本地日期键（yyyy-MM-dd），用于锁键按天隔离 */
  private localDateKey(now: Date, cfg: AcademicYearConfig): string {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: cfg.timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  }

  private async waitingCount(): Promise<number> {
    try {
      return (await this.matchQueue.currentQueue?.getWaitingCount()) ?? 0;
    } catch {
      return 0;
    }
  }

  /** 背压判定：队列不可用或等待任务数超阈值 */
  private async isBacklogOver(threshold: number): Promise<boolean> {
    if (!this.matchQueue.isAvailable) {
      return true;
    }
    return (await this.waitingCount()) > threshold;
  }
}
