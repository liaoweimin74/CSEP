/**
 * T13 异步匹配流水线 · MatchProcessor（任务处理器）
 *
 * 职责（技术路线 §3.3-3 匹配链路的异步算分与落库）：
 * 1. match.calculate：
 *    - scope=STUDENT：该学生 × 全部在招岗位逐对计算（学生简历/隐私变更触发，F6-2）；
 *    - scope=JOB：全部可参与学生 × 该岗位逐对计算（岗位发布/下架/过期触发）；
 *    - 学生或岗位不再满足参与条件（隐私非「对企业可见」/账号非 ACTIVE/岗位非 PUBLISHED
 *      或已过截止时间）→ 删除该范围的失配结果（F2-2/F3「退出匹配与展示」）。
 * 2. match.recalculateAll：全部可参与学生 × 全部在招岗位全量重算（权重调整 F6-08、
 *    手动触发），按页扫描学生、分块并发计算。
 * 3. match.cleanup：批量清理「岗位退出匹配」与「学生退出匹配」的失配结果
 *    （懒惰过期后的兜底清理，覆盖 Redis 故障期间丢失触发事件的场景）。
 *
 * 单对计算：SemanticMatchService.scoreStudentJob()（T12 语义 2 维，永不抛异常，
 * 失败降级规则分）→ computeMatchScore()（T11 规则 4 维 + 权重加权，纯函数）→
 * 按 (student_id, job_id) 唯一键 upsert match_results（幂等：重放/并发不产生重复行）。
 * 语义明细（余弦值/来源/降级原因）并入 dimensionReasons 一并落库（F6-4 可解释性）。
 */
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import type { Job } from 'bullmq';
import { PrismaService } from '../../prisma/prisma.service';
import { computeMatchScore } from '../match-engine';
import {
  isStudentMatchEligible,
  enterpriseMatchEligibleStudentWhere,
} from '../../student/match-eligibility';
import type {
  DimensionReasons,
  JobMatchInput,
  MatchWeights,
  StudentMatchInput,
} from '../match-engine';
import { MatchService } from '../match.service';
import type {
  JobSemanticInput,
  SemanticScoreResult,
  StudentSemanticInput,
} from '../semantic/semantic-match.service';
import { SemanticMatchService } from '../semantic/semantic-match.service';
import {
  MATCH_JOB_CALCULATE,
  MATCH_JOB_CLEANUP,
  MATCH_JOB_RECALCULATE_ALL,
} from './match-queue.constants';
import type { MatchCalculateJobData, MatchQueueJobData } from './match-queue.constants';
import { MatchQueueMetricsService } from './match-queue-metrics.service';

/** 单对计算并发块大小（控制同时打出的 embedding/DB 调用量） */
export const PAIR_CHUNK_SIZE = 20;

/** 处理器输出的任务摘要（worker completed 事件计入监控指标） */
export interface MatchTaskSummary {
  kind: string;
  scope?: string;
  /** 扫描的学生/岗位数（全量重算为分页累计） */
  studentsScanned: number;
  jobsScanned: number;
  /** 参与计算的对数 */
  pairsComputed: number;
  resultsUpserted: number;
  resultsRemoved: number;
  /** 语义维度降级（规则分兜底）的对数 */
  semanticDegraded: number;
}

function emptySummary(kind: string, scope?: string): MatchTaskSummary {
  return {
    kind,
    scope,
    studentsScanned: 0,
    jobsScanned: 0,
    pairsComputed: 0,
    resultsUpserted: 0,
    resultsRemoved: 0,
    semanticDegraded: 0,
  };
}

/** 任意 JSON 值 → 字符串或 null（清洗 JSONB 字段内容） */
function strOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

/** 学生技能 JSONB（[{name, level?}]）→ 技能名列表（去空白，容错非数组结构） */
export function extractSkillNames(skills: unknown): string[] {
  if (!Array.isArray(skills)) return [];
  return skills
    .map((item) =>
      item && typeof item === 'object' ? strOrNull((item as { name?: unknown }).name) : null,
    )
    .filter((name): name is string => name != null);
}

/** 学生项目/实习 JSONB → 语义输入结构（容错非数组结构） */
export function extractProjects(
  projects: unknown,
): Array<{ name: string | null; role: string | null; description: string | null }> {
  if (!Array.isArray(projects)) return [];
  return projects.map((item) => {
    if (!item || typeof item !== 'object') {
      return { name: null, role: null, description: null };
    }
    const row = item as { name?: unknown; role?: unknown; description?: unknown };
    return {
      name: strOrNull(row.name),
      role: strOrNull(row.role),
      description: strOrNull(row.description),
    };
  });
}

/** 处理器需要的学生行形状（Prisma 查询 select/include 产出） */
export interface MatchStudentRow {
  id: string;
  major: string;
  degree: string;
  skills: unknown;
  projects: unknown;
  summary: string | null;
  expectedJobDirection: string | null;
  expectedCities: string[];
  expectedSalaryMin: number | null;
  expectedSalaryMax: number | null;
  privacyLevel: string;
  /** T17 匹配开关（F2-08 v1.1）：关闭即退出匹配 */
  matchEnabled: boolean;
  user?: { status: string } | null;
}

/** 处理器需要的岗位行形状 */
export interface MatchJobRow {
  id: string;
  title: string;
  description: string;
  skillTags: unknown;
  educationRequirement: string;
  majorRequirement: string | null;
  city: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  status: string;
  deadline: Date | null;
}

/**
 * 学生参与匹配条件（F2-2/F6 + T17 F2-08 v1.1 三条件）：「对企业可见」+ 账号 ACTIVE +
 * 匹配开关开启（matchEnabled）。单一事实源见 student/match-eligibility.ts，
 * 处理器计算路径、查询复核（match-query）与清理判定共用同一口径。
 * 纯函数：便于单测。
 */
export function isStudentEligible(student: MatchStudentRow): boolean {
  return isStudentMatchEligible(student);
}

/**
 * 岗位参与匹配条件（F3/F4）：仅「已发布且未过截止时间」的岗位参与匹配
 * （过期岗位由懒惰过期置 EXPIRED，此处以截止时间兜底）。
 */
export function isJobEligible(job: MatchJobRow, now: Date = new Date()): boolean {
  return (
    job.status === 'PUBLISHED' && (job.deadline === null || job.deadline.getTime() > now.getTime())
  );
}

/** students 行 → T11 规则打分输入（纯映射，便于单测） */
export function toStudentMatchInput(student: MatchStudentRow): StudentMatchInput {
  return {
    skills: extractSkillNames(student.skills),
    major: student.major,
    degree: student.degree as StudentMatchInput['degree'],
    expectedCities: Array.isArray(student.expectedCities) ? student.expectedCities : [],
    expectedSalaryMin: student.expectedSalaryMin ?? null,
    expectedSalaryMax: student.expectedSalaryMax ?? null,
  };
}

/** students 行 → T12 语义文本输入 */
export function toStudentSemanticInput(student: MatchStudentRow): StudentSemanticInput {
  return {
    expectedJobDirection: student.expectedJobDirection,
    summary: student.summary,
    skills: extractSkillNames(student.skills),
    projects: extractProjects(student.projects),
  };
}

/** jobs 行 → T11 规则打分输入 */
export function toJobMatchInput(job: MatchJobRow): JobMatchInput {
  return {
    skillTags: Array.isArray(job.skillTags) ? (job.skillTags as string[]) : [],
    educationRequirement: job.educationRequirement as JobMatchInput['educationRequirement'],
    majorRequirement: job.majorRequirement,
    city: job.city,
    salaryMin: job.salaryMin,
    salaryMax: job.salaryMax,
  };
}

/** jobs 行 → T12 语义文本输入 */
export function toJobSemanticInput(job: MatchJobRow): JobSemanticInput {
  return {
    title: job.title,
    description: job.description,
    skillTags: Array.isArray(job.skillTags) ? (job.skillTags as string[]) : [],
  };
}

/**
 * 语义明细并入逐维度可解释明细（match_results.dimension_reasons）：
 * - 语义两维附加 cosine/source（来源：embedding | fallback）；
 * - 降级时摘要追加深级原因（F6-4：学生/企业双方可解释）；
 * - 附加 semantic 元信息（degraded/degradeReason/model）供排障与看板统计。
 */
export function enrichDimensionReasons(
  scored: DimensionReasons,
  semantic: SemanticScoreResult,
): Record<string, unknown> {
  const withDetail = (
    reason: DimensionReasons[keyof DimensionReasons],
    detail: SemanticScoreResult['details']['direction'],
  ): Record<string, unknown> => ({
    ...reason,
    cosine: detail.cosine,
    source: detail.source,
    summary:
      detail.source === 'fallback' && semantic.details.degradeReason
        ? `${reason.summary}（降级原因：${semantic.details.degradeReason}）`
        : reason.summary,
  });
  return {
    ...scored,
    directionSemantic: withDetail(scored.directionSemantic, semantic.details.direction),
    experienceSemantic: withDetail(scored.experienceSemantic, semantic.details.experience),
    semantic: {
      degraded: semantic.details.degraded,
      degradeReason: semantic.details.degradeReason,
      model: semantic.details.model,
    },
  };
}

/** 将数组按 size 分块（尾块可小于 size） */
export function chunk<T>(items: T[], size: number): T[][] {
  const blocks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    blocks.push(items.slice(i, i + size));
  }
  return blocks;
}

@Injectable()
export class MatchProcessorService {
  private readonly logger = new Logger(MatchProcessorService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly matchService: MatchService,
    private readonly semantic: SemanticMatchService,
    private readonly metrics: MatchQueueMetricsService,
    private readonly config: ConfigService,
  ) {}

  /** Worker 入口：按载荷类型分发 */
  async process(job: Job<MatchQueueJobData>): Promise<MatchTaskSummary> {
    return this.processData(job.data);
  }

  /** 按载荷分发（process 的实现本体；测试可直接调用，未知类型抛错由 BullMQ 计入 failed） */
  async processData(data: MatchQueueJobData): Promise<MatchTaskSummary> {
    switch (data.kind) {
      case MATCH_JOB_CALCULATE:
        return this.processCalculate(data);
      case MATCH_JOB_RECALCULATE_ALL:
        return this.processRecalculateAll(data);
      case MATCH_JOB_CLEANUP:
        return this.processCleanup(data);
      default:
        throw new Error(`未知的匹配任务类型：${(data as { kind?: string }).kind ?? 'undefined'}`);
    }
  }

  // -------------------------------------------------------------------------
  // match.calculate
  // -------------------------------------------------------------------------

  private async processCalculate(data: MatchCalculateJobData): Promise<MatchTaskSummary> {
    if (data.scope === 'STUDENT') {
      if (!data.studentId) {
        throw new Error('match.calculate(STUDENT) 缺少 studentId');
      }
      return this.calculateForStudent(data.studentId);
    }
    if (!data.jobId) {
      throw new Error('match.calculate(JOB) 缺少 jobId');
    }
    return this.calculateForJob(data.jobId);
  }

  /** 学生维度：该学生 × 全部在招岗位（学生不可参与时清理其全部结果） */
  private async calculateForStudent(studentId: string): Promise<MatchTaskSummary> {
    const summary = emptySummary(MATCH_JOB_CALCULATE, 'STUDENT');

    const student = await this.prisma.student.findUnique({
      where: { id: studentId },
      include: { user: { select: { status: true } } },
    });
    if (!student) {
      // 学生已被删除：match_results 由外键级联删除，无需处理
      this.logger.warn(`match.calculate 跳过：学生不存在（${studentId}）`);
      return summary;
    }
    const studentRow = student as unknown as MatchStudentRow;

    if (!isStudentEligible(studentRow)) {
      const removed = await this.prisma.matchResult.deleteMany({ where: { studentId } });
      summary.studentsScanned = 1;
      summary.resultsRemoved = removed.count;
      this.metrics.recordResultsRemoved(removed.count);
      this.logger.log(
        `match.calculate(STUDENT ${studentId})：学生退出匹配，清理 ${removed.count} 条结果`,
      );
      return summary;
    }

    const [weights, jobs] = await Promise.all([
      this.matchService.getActiveWeights(),
      this.fetchEligibleJobs(),
    ]);
    const studentInput = toStudentMatchInput(studentRow);
    const studentSemantic = toStudentSemanticInput(studentRow);
    summary.studentsScanned = 1;
    summary.jobsScanned = jobs.length;

    for (const block of chunk(jobs, PAIR_CHUNK_SIZE)) {
      const outcomes = await Promise.all(
        block.map((job) =>
          this.computeAndUpsertPair(studentRow, studentInput, studentSemantic, job, weights),
        ),
      );
      this.accumulate(summary, outcomes);
    }
    return summary;
  }

  /** 岗位维度：全部可参与学生 × 该岗位（岗位不可参与时清理其全部结果） */
  private async calculateForJob(jobId: string): Promise<MatchTaskSummary> {
    const summary = emptySummary(MATCH_JOB_CALCULATE, 'JOB');

    const job = await this.prisma.job.findUnique({ where: { id: jobId } });
    if (!job) {
      this.logger.warn(`match.calculate 跳过：岗位不存在（${jobId}）`);
      return summary;
    }
    const jobRow = job as unknown as MatchJobRow;
    summary.jobsScanned = 1;

    if (!isJobEligible(jobRow)) {
      const removed = await this.prisma.matchResult.deleteMany({ where: { jobId } });
      summary.resultsRemoved = removed.count;
      this.metrics.recordResultsRemoved(removed.count);
      this.logger.log(`match.calculate(JOB ${jobId})：岗位退出匹配，清理 ${removed.count} 条结果`);
      return summary;
    }

    const [weights, students] = await Promise.all([
      this.matchService.getActiveWeights(),
      this.fetchEligibleStudents(),
    ]);
    summary.studentsScanned = students.length;

    for (const block of chunk(students, PAIR_CHUNK_SIZE)) {
      const outcomes = await Promise.all(
        block.map((studentRow) => {
          const studentInput = toStudentMatchInput(studentRow);
          const studentSemantic = toStudentSemanticInput(studentRow);
          return this.computeAndUpsertPair(
            studentRow,
            studentInput,
            studentSemantic,
            jobRow,
            weights,
          );
        }),
      );
      this.accumulate(summary, outcomes);
    }
    return summary;
  }

  // -------------------------------------------------------------------------
  // match.recalculateAll（F6-08：权重变更全量重算）
  // -------------------------------------------------------------------------

  private async processRecalculateAll(data: { reason: string }): Promise<MatchTaskSummary> {
    const startedAt = Date.now();
    const summary = emptySummary(MATCH_JOB_RECALCULATE_ALL);
    const pageSize = this.config.get<number>('matchRecalcPageSize') ?? 100;

    const weights = await this.matchService.getActiveWeights();
    const jobs = await this.fetchEligibleJobs();
    summary.jobsScanned = jobs.length;

    // 分页扫描学生（可参与口径），逐页与全部在招岗位计算；页内分块并发
    for (let skip = 0; ; skip += pageSize) {
      const students = await this.prisma.student.findMany({
        where: enterpriseMatchEligibleStudentWhere(),
        select: this.studentSelect,
        orderBy: { createdAt: 'asc' },
        skip,
        take: pageSize,
      });
      if (students.length === 0) break;
      summary.studentsScanned += students.length;

      for (const studentRow of students as unknown as MatchStudentRow[]) {
        if (!isStudentEligible(studentRow)) {
          // 扫描期间隐私/账号状态变化：清理该学生的失配结果
          const removed = await this.prisma.matchResult.deleteMany({
            where: { studentId: studentRow.id },
          });
          summary.resultsRemoved += removed.count;
          this.metrics.recordResultsRemoved(removed.count);
          continue;
        }
        const studentInput = toStudentMatchInput(studentRow);
        const studentSemantic = toStudentSemanticInput(studentRow);
        for (const block of chunk(jobs, PAIR_CHUNK_SIZE)) {
          const outcomes = await Promise.all(
            block.map((job) =>
              this.computeAndUpsertPair(studentRow, studentInput, studentSemantic, job, weights),
            ),
          );
          this.accumulate(summary, outcomes);
        }
      }
    }

    this.metrics.recordRecalcAll({
      at: new Date().toISOString(),
      reason: data.reason,
      durationMs: Date.now() - startedAt,
      studentsScanned: summary.studentsScanned,
      jobsScanned: summary.jobsScanned,
      pairsComputed: summary.pairsComputed,
      resultsUpserted: summary.resultsUpserted,
      resultsRemoved: summary.resultsRemoved,
    });
    this.logger.log(
      `全量重算完成：${summary.studentsScanned} 学生 × ${summary.jobsScanned} 岗位，` +
        `计算 ${summary.pairsComputed} 对，写入 ${summary.resultsUpserted} 条，耗时 ${Date.now() - startedAt}ms`,
    );
    return summary;
  }

  // -------------------------------------------------------------------------
  // match.cleanup（失配结果批量清理）
  // -------------------------------------------------------------------------

  private async processCleanup(data: { reason: string }): Promise<MatchTaskSummary> {
    const summary = emptySummary(MATCH_JOB_CLEANUP);

    // 岗位侧：非已发布 / 已过截止时间的岗位退出匹配（F4：过期/下架不参与展示）
    const jobSide = await this.prisma.matchResult.deleteMany({
      where: {
        job: {
          OR: [{ status: { not: 'PUBLISHED' } }, { deadline: { lte: new Date() } }],
        },
      },
    });
    // 学生侧：隐私档位非「对企业可见」/账号非 ACTIVE/匹配开关关闭（T17 F2-08）的学生退出匹配（F2-2）
    const studentSide = await this.prisma.matchResult.deleteMany({
      where: {
        student: {
          OR: [
            { privacyLevel: { not: 'VISIBLE_TO_ENTERPRISE' } },
            { user: { status: { not: 'ACTIVE' } } },
            { matchEnabled: false },
          ],
        },
      },
    });

    summary.resultsRemoved = jobSide.count + studentSide.count;
    this.metrics.recordResultsRemoved(summary.resultsRemoved);
    this.logger.log(
      `失配结果清理完成（${data.reason}）：岗位侧 ${jobSide.count} 条 + 学生侧 ${studentSide.count} 条`,
    );
    return summary;
  }

  // -------------------------------------------------------------------------
  // 单对计算与落库
  // -------------------------------------------------------------------------

  /**
   * 计算 学生 × 岗位 一对并 upsert match_results（幂等）：
   * T12 语义 2 维（降级安全）→ T11 六维加权（纯函数）→ 唯一键 upsert。
   */
  private async computeAndUpsertPair(
    student: MatchStudentRow,
    studentInput: StudentMatchInput,
    studentSemantic: StudentSemanticInput,
    job: MatchJobRow,
    weights: MatchWeights,
  ): Promise<{ upserted: boolean; degraded: boolean }> {
    const semantic = await this.semantic.scoreStudentJob(studentSemantic, toJobSemanticInput(job));
    const scored = computeMatchScore(studentInput, toJobMatchInput(job), weights, {
      semantic: {
        directionSemantic: semantic.directionSemantic,
        experienceSemantic: semantic.experienceSemantic,
      },
    });

    const data = {
      matchScore: scored.matchScore,
      skillScore: scored.skillScore,
      educationMajorScore: scored.educationMajorScore,
      locationScore: scored.locationScore,
      salaryScore: scored.salaryScore,
      directionSemanticScore: scored.directionSemanticScore,
      experienceSemanticScore: scored.experienceSemanticScore,
      reason: scored.reason,
      dimensionReasons: enrichDimensionReasons(
        scored.dimensionReasons,
        semantic,
      ) as Prisma.InputJsonValue,
      weightsSnapshot: scored.weightsSnapshot as unknown as Prisma.InputJsonValue,
      algorithmVersion: scored.algorithmVersion,
      computedAt: new Date(),
    };

    await this.prisma.matchResult.upsert({
      where: { studentId_jobId: { studentId: student.id, jobId: job.id } },
      update: data,
      create: { studentId: student.id, jobId: job.id, ...data },
    });

    return { upserted: true, degraded: semantic.details.degraded };
  }

  private accumulate(
    summary: MatchTaskSummary,
    outcomes: Array<{ upserted: boolean; degraded: boolean }>,
  ): void {
    for (const outcome of outcomes) {
      if (outcome.upserted) {
        summary.pairsComputed += 1;
        summary.resultsUpserted += 1;
      }
      if (outcome.degraded) {
        summary.semanticDegraded += 1;
      }
    }
  }

  // -------------------------------------------------------------------------
  // 参与匹配范围查询（数据库层先行过滤，处理器内再以纯函数兜底校验）
  // -------------------------------------------------------------------------

  private readonly studentSelect = {
    id: true,
    major: true,
    degree: true,
    skills: true,
    projects: true,
    summary: true,
    expectedJobDirection: true,
    expectedCities: true,
    expectedSalaryMin: true,
    expectedSalaryMax: true,
    privacyLevel: true,
    // T17 匹配开关：参与条件兜底校验（isStudentEligible → isStudentMatchEligible）
    matchEnabled: true,
    // 参与条件兜底校验需要账号状态（isStudentEligible）
    user: { select: { status: true } },
  } as const;

  /** 全部在招（已发布且未过截止时间）岗位的匹配输入字段 */
  private async fetchEligibleJobs(): Promise<MatchJobRow[]> {
    const rows = await this.prisma.job.findMany({
      where: {
        status: 'PUBLISHED',
        OR: [{ deadline: null }, { deadline: { gt: new Date() } }],
      },
      select: {
        id: true,
        title: true,
        description: true,
        skillTags: true,
        educationRequirement: true,
        majorRequirement: true,
        city: true,
        salaryMin: true,
        salaryMax: true,
        status: true,
        deadline: true,
      },
      orderBy: { createdAt: 'asc' },
    });
    return rows as unknown as MatchJobRow[];
  }

  /** 全部可参与（对企业可见 + 账号 ACTIVE + 匹配开关开启）学生的匹配输入字段 */
  private async fetchEligibleStudents(): Promise<MatchStudentRow[]> {
    const rows = await this.prisma.student.findMany({
      where: enterpriseMatchEligibleStudentWhere(),
      select: this.studentSelect,
      orderBy: { createdAt: 'asc' },
    });
    return rows as unknown as MatchStudentRow[];
  }
}
