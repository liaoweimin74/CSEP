import {
  BadRequestException,
  forwardRef,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { GraduationMatchService } from '../student/graduation-match.service';
import { MATCH_DIMENSIONS } from './match-engine';
import {
  enterpriseMatchEligibleStudentWhere,
  isStudentMatchEligible,
  MATCH_STATUS_HINT_DISABLED,
} from '../student/match-eligibility';
import type {
  EnterpriseMatchStudentsQueryDto,
  StudentMatchJobsQueryDto,
} from './dto/match-query.dto';

/** UUID（8-4-4-4-12 十六进制）格式：D-02（TC-I-033）API-9 非法路径参数守卫依据 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * T14 匹配结果查询（F6-3 双向匹配展示 / F6-4 可解释性 / F6-5 排序）：
 * - 学生端推荐岗位（P13 数据源之一 / P14 匹配分析 / P10 为你推荐）：
 *   GET /match/me/jobs、GET /match/me/jobs/:jobId；
 * - 企业端推荐学生（P24）：GET /match/jobs/:jobId/students、
 *   GET /match/jobs/:jobId/students/:studentId。
 *
 * 数据全部来自 T13 异步流水线落库的 match_results（规则 4 维 + AI 语义 2 维 +
 * 匹配理由 + 逐维度可解释明细 + 权重快照），本服务只做联查/筛选/排序与隐私复核，
 * 不重复计算：T11/T12 的打分口径见 match-engine/ 与 semantic/。
 *
 * 口径约束：
 * - 学生侧：仅展示「已发布且未过截止时间」岗位的匹配结果（F4 岗位退出展示）；
 * - 企业侧：岗位必须属于当前企业且仍在招；学生必须「对企业可见」且账号 ACTIVE
 *   （F2-2，查询时复核，防止 Redis 故障期间清理任务丢失导致的越权展示）；
 * - 匹配度降序为两端默认排序（F6-5），学生端可切换发布时间/薪资，企业端可切换最近更新。
 */

/** 岗位来源标签（与岗位库/岗位搜索口径一致） */
function sourceLabel(sourceType: string, sourceName: string | null): string {
  return sourceType === 'MANUAL' ? '手工发布' : `抓取 · ${sourceName ?? '互联网抓取'}`;
}

/** Decimal | number | string → 数值（Prisma Decimal JSON 序列化为字符串，统一转数值出参） */
function toNumber(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** 小数权重（0-1）→ 百分比（两位小数），与 P44 权重配置页面口径一致 */
function toPercent(weight: unknown): number {
  return Math.round(toNumber(weight) * 10000) / 100;
}

/** 匹配结果行携带的岗位形状（include job 产出） */
type MatchResultWithJob = Prisma.MatchResultGetPayload<{
  include: { job: { include: { crawlSource: { select: { name: true } } } } };
}>;

/** 匹配结果行携带的学生形状 */
type MatchResultWithStudent = Prisma.MatchResultGetPayload<{
  include: { student: { select: typeof MatchStudentSelect } };
}>;

/** 企业端可见的学生字段（F3-3：名称/专业/学历/技能/意向等简历级信息） */
const MatchStudentSelect = {
  id: true,
  name: true,
  major: true,
  degree: true,
  graduationYear: true,
  school: true,
  skills: true,
  summary: true,
  expectedJobDirection: true,
  updatedAt: true,
} as const;

/** 单维度可解释明细视图（score + summary + 命中/缺失 + 语义附加信息） */
export interface MatchDimensionReasonView {
  score: number;
  summary: string;
  /** 技能维度：命中的岗位技能标签 */
  matched?: string[];
  /** 技能维度：未命中的岗位技能标签 */
  missing?: string[];
  /** AI 语义维度：余弦相似度（T12 提供） */
  cosine?: number | null;
  /** AI 语义维度：得分来源（embedding | fallback） */
  source?: string | null;
}

/** AI 语义明细附加元信息（T13 enrichDimensionReasons 写入 dimensionReasons.semantic） */
export interface MatchSemanticMeta {
  degraded: boolean | null;
  degradeReason: string | null;
  model: string | null;
}

/** 匹配岗位简要信息（P13 卡片 / P14 匹配分析上下文） */
export interface MatchedJobBrief {
  id: string;
  title: string;
  companyName: string;
  salaryMin: number | null;
  salaryMax: number | null;
  location: string;
  city: string | null;
  educationRequirement: string;
  majorRequirement: string | null;
  skillTags: string[];
  employmentType: string;
  headcount: number | null;
  deadline: string | null;
  publishedAt: string | null;
  source: { type: string; label: string; sourceName: string | null };
}

/** 学生端推荐岗位条目（T17 API-6 双态 DTO：未开启态 match 字段均为 null） */
export interface MatchedJobItem {
  /** T17：未开启态 null（开启态 match_results 行 ID） */
  matchId: string | null;
  /** T17：未开启态 null（开启态 0-100 数值口径） */
  matchScore: number | null;
  /** T17：未开启态 null */
  reason: string | null;
  /** T17：未开启态 null */
  computedAt: string | null;
  job: MatchedJobBrief;
}

export interface MatchedJobList {
  total: number;
  page: number;
  pageSize: number;
  /** T17 新增：当前学生企业双向匹配开关状态 */
  matchEnabled: boolean;
  /** T17 新增：未开启态提示文案（设计 §7 原文）；开启态 null */
  hint: string | null;
  items: MatchedJobItem[];
}

/** 企业端推荐学生条目（P24 卡片） */
export interface MatchedStudentBrief {
  studentId: string;
  name: string;
  major: string;
  degree: string;
  graduationYear: number;
  school: string;
  /** 技能名称列表（students.skills[].name） */
  skills: string[];
  summary: string | null;
  expectedJobDirection: string | null;
  /** 学生资料最近更新时间（「最近更新」排序依据） */
  updatedAt: string;
}

export interface MatchedStudentItem {
  matchId: string;
  matchScore: number;
  reason: string;
  computedAt: string;
  student: MatchedStudentBrief;
}

export interface MatchedStudentList {
  total: number;
  page: number;
  pageSize: number;
  items: MatchedStudentItem[];
}

/** 单对匹配完整明细（P14 匹配分析面板 / 企业端学生匹配明细抽屉） */
export interface MatchDetailResponse {
  matchId: string;
  matchScore: number;
  reason: string;
  computedAt: string;
  algorithmVersion: string;
  /** 6 维可解释明细（键为 skill/educationMajor/location/salary/directionSemantic/experienceSemantic） */
  dimensions: Record<string, MatchDimensionReasonView>;
  /** 计算时使用的权重快照（百分比口径，与总分配平可复算） */
  weights: Record<string, number>;
  /** AI 语义附加元信息（降级原因/模型；非语义明细行时为 null） */
  semantic: MatchSemanticMeta | null;
  /** 学生视角附带岗位信息；企业视角为 null */
  job: MatchedJobBrief | null;
  /** 企业视角附带学生信息；学生视角为 null */
  student: MatchedStudentBrief | null;
}

/** skills JSONB（[{name, level?}]）→ 技能名列表（容错非数组结构，与 T13 处理器口径一致） */
function extractSkillNames(skills: unknown): string[] {
  if (!Array.isArray(skills)) return [];
  return skills
    .map((item) =>
      item && typeof item === 'object'
        ? typeof (item as { name?: unknown }).name === 'string'
          ? (item as { name: string }).name.trim() || null
          : null
        : null,
    )
    .filter((name): name is string => name != null);
}

/** 任意 JSON 值 → 字符串或 null */
function strOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

/** 数组字段（matched/missing）清洗：仅保留非空字符串 */
function strArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const list = value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
  return list.length > 0 ? list : undefined;
}

@Injectable()
export class MatchQueryService {
  private readonly logger = new Logger(MatchQueryService.name);

  constructor(
    private readonly prisma: PrismaService,
    // T17 B-1：惰性兜底入口依赖 GraduationMatchService（MatchModule ↔ StudentModule
    // 经 MatchQueueModule 成环，双方 forwardRef 注入）
    @Inject(forwardRef(() => GraduationMatchService))
    private readonly graduation: GraduationMatchService,
  ) {}

  // -------------------------------------------------------------------------
  // 学生端：推荐岗位列表 / 单对匹配明细
  // -------------------------------------------------------------------------

  /**
   * 学生端推荐岗位列表（P13/P10 数据源，F2-3/F6-5 + T17 API-6 双态 DTO）：
   * - 开启态：match_results（该学生）× 岗位（已发布且未过截止时间），默认匹配度降序，
   *   可切换发布时间/薪资排序；筛选：方向/城市/薪资区间/学历/工作性质/来源；
   *   顶层新增 matchEnabled:true, hint:null。
   * - 未开启态（matchEnabled=false，REV-3 定稿）：不读、不计 match_results；
   *   相近岗位复用 publishedJobWhere（仅 PUBLISHED 且未过 deadline，含全部筛选参数），
   *   item 的 matchId/matchScore/reason/computedAt 均为 null；MATCH 排序降级为
   *   publishedAt desc, createdAt desc（TIME/SALARY 口径不变）；顶层 hint 提示文案。
   */
  async listStudentMatchedJobs(
    userId: string,
    dto: StudentMatchJobsQueryDto,
  ): Promise<MatchedJobList> {
    let student = await this.requireStudent(userId);

    // T17 B-1 惰性兜底入口（设计定稿三入口之一，与 match-status / approveStudent 并列）：
    // 未开启态列表查询前尝试自动开启——队列降级期间补偿定时扫描缺失（eventKey + CAS 幂等，
    // 失败仅 WARN 不阻断查询）。明细接口 getStudentJobMatch 按设计不设兜底入口。
    if (!student.matchEnabled) {
      await this.graduation.ensureAutoEnabledForUser(userId).catch((err: unknown) => {
        this.logger.warn(
          `match jobs 惰性兜底失败（userId=${userId}）：${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      });
      // 兜底可能已在本请求内翻转开关（毕业学年学生首次查询即自动开启）：
      // 重读后按最新状态分流，避免刚开启仍返回未开启态 DTO/hint。
      student = await this.requireStudent(userId);
    }

    const page = dto.page ?? 1;
    const pageSize = dto.pageSize ?? 10;

    // 未开启态：不查 match_results，相近岗位推荐（publishedJobWhere 同 M1 筛选口径）
    if (!student.matchEnabled) {
      const jobWhere = this.publishedJobWhere(dto);
      const [total, jobs] = await this.prisma.$transaction([
        this.prisma.job.count({ where: jobWhere }),
        this.prisma.job.findMany({
          where: jobWhere,
          orderBy:
            dto.sort === 'TIME'
              ? [{ publishedAt: 'desc' }, { createdAt: 'desc' }]
              : dto.sort === 'SALARY'
                ? [{ salaryMax: 'desc' }, { salaryMin: 'desc' }, { publishedAt: 'desc' }]
                : [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
          include: { crawlSource: { select: { name: true } } },
        }),
      ]);
      return {
        total,
        page,
        pageSize,
        matchEnabled: false,
        hint: MATCH_STATUS_HINT_DISABLED,
        items: jobs.map((job) => ({
          matchId: null,
          matchScore: null,
          reason: null,
          computedAt: null,
          job: this.toJobBrief({ job }),
        })),
      };
    }

    const where: Prisma.MatchResultWhereInput = {
      studentId: student.id,
      job: this.publishedJobWhere(dto),
    };

    const orderBy: Prisma.MatchResultOrderByWithRelationInput[] =
      dto.sort === 'TIME'
        ? [{ job: { publishedAt: 'desc' } }, { job: { createdAt: 'desc' } }, { matchScore: 'desc' }]
        : dto.sort === 'SALARY'
          ? [
              { job: { salaryMax: 'desc' } },
              { job: { salaryMin: 'desc' } },
              { job: { publishedAt: 'desc' } },
            ]
          : [{ matchScore: 'desc' }, { job: { publishedAt: 'desc' } }];

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.matchResult.count({ where }),
      this.prisma.matchResult.findMany({
        where,
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { job: { include: { crawlSource: { select: { name: true } } } } },
      }),
    ]);

    return {
      total,
      page,
      pageSize,
      matchEnabled: true,
      hint: null,
      items: rows.map((row) => ({
        matchId: row.id,
        matchScore: toNumber(row.matchScore),
        reason: row.reason,
        computedAt: row.computedAt.toISOString(),
        job: this.toJobBrief(row),
      })),
    };
  }

  /**
   * 学生端单对匹配明细（P14 匹配分析面板）：6 维得分 + 逐维度可解释明细 +
   * 权重快照 + 匹配理由；T17 API-7：未开启态（matchEnabled=false）直接 404 不查
   * match_results（TC-F-T17-019/020）；开启态岗位未发布/已下架或结果未生成时 404。
   */
  async getStudentJobMatch(userId: string, jobId: string): Promise<MatchDetailResponse> {
    const student = await this.requireStudent(userId);

    if (!student.matchEnabled) {
      throw new NotFoundException('匹配未开启，暂不提供匹配分析');
    }

    const row = await this.prisma.matchResult.findUnique({
      where: { studentId_jobId: { studentId: student.id, jobId } },
      include: { job: { include: { crawlSource: { select: { name: true } } } } },
    });

    if (!row || !this.isJobDisplayable(row.job)) {
      throw new NotFoundException('暂无匹配结果：岗位不在招或匹配结果尚未生成');
    }

    return this.toDetailResponse(row, this.toJobBrief(row), null);
  }

  // -------------------------------------------------------------------------
  // 企业端：推荐学生列表 / 单对匹配明细
  // -------------------------------------------------------------------------

  /**
   * 企业端推荐学生列表（P24，F3-3）：某岗位下全部可参与学生的匹配结果，
   * 默认匹配度降序，可切换「最近更新」（学生资料更新时间）排序；
   * 查询时复核学生隐私档位与账号状态（F2-2），仅展示对企业可见的学生。
   */
  async listJobMatchedStudents(
    userId: string,
    jobId: string,
    dto: EnterpriseMatchStudentsQueryDto,
  ): Promise<MatchedStudentList> {
    const enterprise = await this.requireEnterprise(userId);
    await this.requireOwnedOpenJob(enterprise.id, jobId);
    const page = dto.page ?? 1;
    const pageSize = dto.pageSize ?? 10;

    const studentWhere: Prisma.StudentWhereInput = {
      // 资格单一事实源（T17 BR-2 三条件，S-1 统一）：ACTIVE + VISIBLE_TO_ENTERPRISE +
      // matchEnabled=true；低年级/已关闭开关学生不出现在列表与 total 中（API-8）
      ...enterpriseMatchEligibleStudentWhere(),
      ...(dto.major?.trim() ? { major: { contains: dto.major.trim() } } : {}),
      ...(dto.degree ? { degree: dto.degree } : {}),
      ...(dto.city?.trim() ? { expectedCities: { has: dto.city.trim() } } : {}),
    };

    const where: Prisma.MatchResultWhereInput = { jobId, student: studentWhere };

    const orderBy: Prisma.MatchResultOrderByWithRelationInput[] =
      dto.sort === 'TIME'
        ? [{ student: { updatedAt: 'desc' } }, { matchScore: 'desc' }]
        : [{ matchScore: 'desc' }, { student: { updatedAt: 'desc' } }];

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.matchResult.count({ where }),
      this.prisma.matchResult.findMany({
        where,
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { student: { select: MatchStudentSelect } },
      }),
    ]);

    return {
      total,
      page,
      pageSize,
      items: rows.map((row) => ({
        matchId: row.id,
        matchScore: toNumber(row.matchScore),
        reason: row.reason,
        computedAt: row.computedAt.toISOString(),
        student: this.toStudentBrief(row.student),
      })),
    };
  }

  /**
   * 企业端单对匹配明细（P24「查看匹配明细」抽屉）：校验岗位归属与学生可见性后，
   * 返回该学生 × 该岗位的 6 维明细与匹配理由（F6-4 学生/企业双方可见）。
   */
  async getJobStudentMatch(
    userId: string,
    jobId: string,
    studentId: string,
  ): Promise<MatchDetailResponse> {
    // D-02（TC-I-033）：API-9 错误码仅 200/404（无 400）——jobId/studentId 非 UUID 不进 Prisma
    // （Prisma 对非法 UUID 抛 Inconsistent column data → 500），与「不存在 / 不合规」同口径
    // 404「未找到该学生的匹配结果」，不泄露存在性（RISK-2）。
    if (!UUID_RE.test(jobId) || !UUID_RE.test(studentId)) {
      throw new NotFoundException('未找到该学生的匹配结果');
    }

    const enterprise = await this.requireEnterprise(userId);
    await this.requireOwnedOpenJob(enterprise.id, jobId);

    const row = await this.prisma.matchResult.findUnique({
      where: { studentId_jobId: { studentId, jobId } },
      include: {
        student: {
          select: {
            ...MatchStudentSelect,
            privacyLevel: true,
            matchEnabled: true,
            user: { select: { status: true } },
          },
        },
      },
    });

    // 资格复核（F2-2 + T17 BR-2 三条件，S-1 统一到 isStudentMatchEligible 单一事实源）：
    // 不存在 / 不对企业可见 / 账号非 ACTIVE / 匹配开关关闭一律 404，不泄露存在性
    // （API-9 / RISK-2）
    if (!row || !isStudentMatchEligible(row.student)) {
      throw new NotFoundException('未找到该学生的匹配结果');
    }

    return this.toDetailResponse(row, null, this.toStudentBrief(row.student));
  }

  // -------------------------------------------------------------------------
  // 内部工具
  // -------------------------------------------------------------------------

  /** users.id → students.id 映射（match_results.student_id 为学生档案 ID；T17 带出 matchEnabled） */
  private async requireStudent(userId: string): Promise<{ id: string; matchEnabled: boolean }> {
    const student = await this.prisma.student.findUnique({
      where: { userId },
      select: { id: true, matchEnabled: true },
    });
    if (!student) {
      throw new NotFoundException('学生档案不存在，请先完善学生认证资料');
    }
    return student;
  }

  /** users.id → enterprises.id 映射（jobs.enterprise_id 为企业档案 ID） */
  private async requireEnterprise(userId: string): Promise<{ id: string; name: string }> {
    const enterprise = await this.prisma.enterprise.findUnique({
      where: { userId },
      select: { id: true, name: true },
    });
    if (!enterprise) {
      throw new NotFoundException('企业档案不存在，请先完成企业认证');
    }
    return enterprise;
  }

  /** 在招岗位过滤条件（F4：仅已发布且未过截止时间岗位参与匹配与展示） */
  private publishedJobWhere(dto: StudentMatchJobsQueryDto): Prisma.JobWhereInput {
    const now = new Date();
    const and: Prisma.JobWhereInput[] = [];
    if (dto.direction?.trim()) {
      const direction = dto.direction.trim();
      and.push({
        OR: [
          { title: { contains: direction } },
          { skillTags: { has: direction } },
          { description: { contains: direction } },
        ],
      });
    }
    if (dto.city?.trim()) {
      and.push({ city: dto.city.trim() });
    }
    if (dto.educationRequirement) {
      and.push({ educationRequirement: dto.educationRequirement });
    }
    if (dto.employmentType) {
      and.push({ employmentType: dto.employmentType });
    }
    if (dto.sourceType) {
      and.push({ sourceType: dto.sourceType });
    }
    // 薪资：岗位区间与筛选区间重叠（同岗位搜索口径）
    if (dto.salaryMin != null) {
      and.push({ salaryMax: { gte: dto.salaryMin } });
    }
    if (dto.salaryMax != null) {
      and.push({ salaryMin: { lte: dto.salaryMax } });
    }

    return {
      status: 'PUBLISHED',
      OR: [{ deadline: null }, { deadline: { gt: now } }],
      ...(and.length > 0 ? { AND: and } : {}),
    };
  }

  /** 岗位是否可展示（已发布且未过截止时间；deadline 兜底懒惰过期） */
  private isJobDisplayable(job: { status: string; deadline: Date | null }): boolean {
    return (
      job.status === 'PUBLISHED' && (job.deadline === null || job.deadline.getTime() > Date.now())
    );
  }

  /** 企业岗位归属与在招校验：非本企业岗位 404（不泄露存在性），非在招岗位 400 */
  private async requireOwnedOpenJob(enterpriseId: string, jobId: string): Promise<void> {
    const job = await this.prisma.job.findUnique({
      where: { id: jobId },
      select: { id: true, enterpriseId: true, status: true, deadline: true },
    });
    if (!job || job.enterpriseId !== enterpriseId) {
      throw new NotFoundException('岗位不存在');
    }
    if (!this.isJobDisplayable(job)) {
      throw new BadRequestException('岗位未发布或已过期，暂无匹配结果');
    }
  }

  /** 岗位行（含 crawlSource）→ 岗位简要信息（match_results 行或未开启态相近岗位共用） */
  private toJobBrief(row: { job: MatchResultWithJob['job'] }): MatchedJobBrief {
    const job = row.job;
    const sourceName = job.crawlSource?.name ?? null;
    return {
      id: job.id,
      title: job.title,
      companyName: job.companyName,
      salaryMin: job.salaryMin,
      salaryMax: job.salaryMax,
      location: job.location,
      city: job.city,
      educationRequirement: job.educationRequirement,
      majorRequirement: job.majorRequirement,
      skillTags: Array.isArray(job.skillTags) ? (job.skillTags as string[]) : [],
      employmentType: job.employmentType,
      headcount: job.headcount,
      deadline: job.deadline ? job.deadline.toISOString() : null,
      publishedAt: job.publishedAt ? job.publishedAt.toISOString() : null,
      source: {
        type: job.sourceType,
        label: sourceLabel(job.sourceType, sourceName),
        sourceName,
      },
    };
  }

  /** 学生行 → 企业端可见的学生简要信息 */
  private toStudentBrief(
    student: Prisma.StudentGetPayload<{ select: typeof MatchStudentSelect }>,
  ): MatchedStudentBrief {
    return {
      studentId: student.id,
      name: student.name,
      major: student.major,
      degree: student.degree,
      graduationYear: student.graduationYear,
      school: student.school,
      skills: extractSkillNames(student.skills),
      summary: student.summary,
      expectedJobDirection: student.expectedJobDirection,
      updatedAt: student.updatedAt.toISOString(),
    };
  }

  /**
   * 匹配结果行 → 完整明细响应：
   * - 6 维得分取行内 Decimal 列（权威值），明细摘要/命中标签取 dimensionReasons JSONB；
   * - 权重快照换算百分比（与总分复算口径一致）；
   * - dimensionReasons 损坏/缺失时摘要回退空串（得分列仍完整，页面可降级展示）。
   */
  private toDetailResponse(
    row: MatchResultWithJob | MatchResultWithStudent,
    job: MatchedJobBrief | null,
    student: MatchedStudentBrief | null,
  ): MatchDetailResponse {
    const reasons = (row.dimensionReasons ?? {}) as Record<string, unknown>;
    const semanticMeta = reasons.semantic as
      { degraded?: unknown; degradeReason?: unknown; model?: unknown } | undefined;

    const dimensionScores: Record<string, number> = {
      skill: toNumber(row.skillScore),
      educationMajor: toNumber(row.educationMajorScore),
      location: toNumber(row.locationScore),
      salary: toNumber(row.salaryScore),
      directionSemantic: toNumber(row.directionSemanticScore),
      experienceSemantic: toNumber(row.experienceSemanticScore),
    };

    const dimensions: Record<string, MatchDimensionReasonView> = {};
    for (const key of MATCH_DIMENSIONS) {
      const detail = (reasons[key] ?? {}) as Record<string, unknown>;
      dimensions[key] = {
        score: dimensionScores[key],
        summary: strOrNull(detail.summary) ?? '',
        ...(strArray(detail.matched) ? { matched: strArray(detail.matched) } : {}),
        ...(strArray(detail.missing) ? { missing: strArray(detail.missing) } : {}),
        ...(detail.cosine != null ? { cosine: toNumber(detail.cosine) } : {}),
        ...(strOrNull(detail.source) ? { source: strOrNull(detail.source) } : {}),
      };
    }

    const weightsSnapshot = (row.weightsSnapshot ?? {}) as Record<string, unknown>;
    const weights: Record<string, number> = {};
    for (const key of MATCH_DIMENSIONS) {
      weights[key] = toPercent(weightsSnapshot[key]);
    }

    return {
      matchId: row.id,
      matchScore: toNumber(row.matchScore),
      reason: row.reason,
      computedAt: row.computedAt.toISOString(),
      algorithmVersion: row.algorithmVersion,
      dimensions,
      weights,
      semantic: semanticMeta
        ? {
            degraded: typeof semanticMeta.degraded === 'boolean' ? semanticMeta.degraded : null,
            degradeReason: strOrNull(semanticMeta.degradeReason),
            model: strOrNull(semanticMeta.model),
          }
        : null,
      job,
      student,
    };
  }
}
