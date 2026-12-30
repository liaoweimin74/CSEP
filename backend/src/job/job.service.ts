import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { MatchQueueService } from '../match/queue/match-queue.service';
import { NotificationDispatchService } from '../notification/notification-dispatch.service';
import {
  JOB_DESCRIPTION_MAX,
  JobAdminListQueryDto,
  JobLibraryQueryDto,
  JobOwnListQueryDto,
  JobSearchQueryDto,
  JobUpsertDto,
} from './dto/job.dto';

/** 审核动作命名与 T03 审计口径一致（见 backend/docs/数据模型说明.md §job.review） */
const AUDIT_ACTION_REVIEW = 'job.review';

/** 岗位标题最大长度（与 jobs.title VarChar(200) 一致） */
const JOB_TITLE_MAX = 200;
/** 工作地点最大长度（与 jobs.location VarChar(120) 一致） */
const JOB_LOCATION_MAX = 120;

/** 岗位来源展示（F4-04：手工 / 抓取 + 具体源名） */
export interface JobSourceInfo {
  type: 'MANUAL' | 'CRAWLED';
  /** 手工发布 → 「手工发布」；抓取 → 「抓取 · <源名>」 */
  label: string;
  /** 抓取源名称（手工岗位为 null） */
  sourceName: string | null;
}

export interface JobOwnItem {
  id: string;
  title: string;
  companyName: string;
  status: string;
  rejectionReason: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  location: string;
  city: string | null;
  educationRequirement: string;
  majorRequirement: string | null;
  skillTags: string[];
  employmentType: string;
  headcount: number | null;
  deadline: Date | null;
  publishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  applicationCount: number;
}

export interface JobLibraryItem {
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
  deadline: Date | null;
  publishedAt: Date | null;
  source: JobSourceInfo;
}

export interface JobDetail extends Omit<JobLibraryItem, 'source'> {
  description: string;
  status: string;
  rejectionReason: string | null;
  headcount: number | null;
  sourceType: 'MANUAL' | 'CRAWLED';
  sourceName: string | null;
  sourceUrl: string | null;
}

export interface JobAdminItem extends JobOwnItem {
  description: string;
  sourceType: 'MANUAL' | 'CRAWLED';
  sourceName: string | null;
}

/** 岗位搜索条目（T10 P13 列表卡片；登录学生附匹配度与理由摘要） */
export interface JobSearchItem extends Omit<JobLibraryItem, 'source'> {
  source: JobSourceInfo;
  /** 0-100；登录学生且 match_results 已生成时返回，否则 null */
  matchScore: number | null;
  /** 匹配理由摘要（同上条件返回） */
  matchReason: string | null;
}

export interface JobSearchResult {
  total: number;
  page: number;
  pageSize: number;
  items: JobSearchItem[];
}

/** 岗位搜索原生行（$queryRaw 返回的下划线列名 + 匹配/相关度附加列） */
interface JobSearchRawRow {
  id: string;
  title: string;
  company_name: string;
  salary_min: number | null;
  salary_max: number | null;
  location: string;
  city: string | null;
  education_requirement: string;
  major_requirement: string | null;
  skill_tags: string[] | null;
  employment_type: string;
  deadline: Date | null;
  published_at: Date | null;
  source_type: string;
  source_name: string | null;
  matchScore?: Prisma.Decimal | number | string | null;
  matchReason?: string | null;
}

/**
 * 构造 to_tsquery 查询串（'simple' 配置 + 前缀匹配）：
 * - 按空白分词，仅保留字母/数字/CJK 词元（天然排除 to_tsquery 语法字符，防注入）；
 * - 每个词元加 `:*` 前缀匹配（如 java:* 命中 java开发），多词 AND 组合；
 * - 无有效词元返回 null（回退到 ILIKE 子串匹配）。
 */
export function buildTsQuery(raw: string): string | null {
  const terms = raw
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter((t) => t.length > 0)
    .slice(0, 8);
  if (terms.length === 0) {
    return null;
  }
  return terms.map((t) => `${t.toLowerCase()}:*`).join(' & ');
}

/** ILIKE 模式串转义（% _ \ 为通配/转义字符，须原样匹配） */
export function likePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, (m) => `\\${m}`);
}

/**
 * 发布时间边界解析：
 * - publishedFrom → 当天 00:00（含）；
 * - publishedTo 纯日期（YYYY-MM-DD）→ 当天末尾（含当天），其余按 ISO 时间戳解析。
 */
export function parsePublishedFrom(raw?: string): Date | null {
  if (!raw) return null;
  const d = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T00:00:00.000Z`) : new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function parsePublishedTo(raw?: string): Date | null {
  if (!raw) return null;
  const d = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T23:59:59.999Z`) : new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

type JobRowWithCount = Prisma.JobGetPayload<{
  include: { _count: { select: { applications: true } } };
}>;

/**
 * JobService：岗位全流程（T09，F3-2/F3-3/F3-4/F4-01/F8-04）+ 岗位搜索（T10，F4-02）。
 *
 * 状态机（backend/docs/数据模型说明.md）：
 *   DRAFT → PENDING_REVIEW → PUBLISHED / REJECTED；PUBLISHED → OFFLINE / EXPIRED。
 *   - 企业：发布（草稿/提交审核）、编辑（仅草稿/驳回，F3-03）、提交审核、下架（F3-04）；
 *   - 就业办：审核通过（→ PUBLISHED 并入库参与匹配）/ 驳回（理由必填，F8-04）；
 *   - 过期下架：deadline 已过的 PUBLISHED 岗位在读列表/详情前统一置为 EXPIRED
 *     （懒惰过期，无需常驻定时任务；仅「已发布且未过期」岗位参与展示与匹配）；
 *   - 岗位库：手工 + 抓取统一列表，来源标注（F4-01/F4-04），多条件组合筛选（F4-02）；
 *   - 岗位搜索（T10 P13/P14）：tsvector 全文检索 + 方向/城市/薪资/学历/专业/来源/时间筛选，
 *     匹配度/时间/薪资排序与分页；
 *   - 岗位变更（创建/编辑/提交/审核/下架）与懒惰过期经 T13 触发钩子发 match.calculate /
 *     match.cleanup 任务，异步重算或清理该岗位的匹配结果（F6-2/F3-4）。
 */
@Injectable()
export class JobService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly matchQueue: MatchQueueService,
    private readonly notificationDispatch: NotificationDispatchService,
  ) {}

  // -------------------------------------------------------------------------
  // 企业端：发布 / 编辑 / 提交审核 / 下架（P22 / P23）
  // -------------------------------------------------------------------------

  /**
   * 发布岗位（P22）：结构化字段入库。
   * - 仅已认证（ACTIVE）企业可发布；
   * - action=DRAFT 保存草稿（字段可不完整）；action=SUBMIT 提交审核（必填齐全 + 截止时间晚于当前）；
   * - 企业信息取自企业认证资料：enterprise_id 关联 + company_name 全称快照。
   */
  async create(
    userId: string,
    dto: JobUpsertDto,
  ): Promise<{ id: string; status: string; message: string }> {
    const enterprise = await this.requireActiveEnterprise(userId);

    if (dto.action === 'SUBMIT') {
      this.assertSubmittable(dto, undefined);
    }

    const status = dto.action === 'SUBMIT' ? 'PENDING_REVIEW' : 'DRAFT';
    const job = await this.prisma.job.create({
      data: {
        enterpriseId: enterprise.id,
        companyName: enterprise.name,
        sourceType: 'MANUAL',
        title: dto.title ?? '',
        description: dto.description ?? '',
        salaryMin: dto.salaryMin ?? null,
        salaryMax: dto.salaryMax ?? null,
        location: dto.location ?? '',
        city: dto.city?.trim() || null,
        educationRequirement: dto.educationRequirement ?? 'ANY',
        majorRequirement: dto.majorRequirement?.trim() || null,
        skillTags: dto.skillTags ?? [],
        employmentType: dto.employmentType ?? 'FULL_TIME',
        headcount: dto.headcount ?? null,
        deadline: dto.deadline ? new Date(dto.deadline) : null,
        status,
      },
    });

    await this.writeAudit({
      actorId: userId,
      actorRole: 'ENTERPRISE',
      actorName: enterprise.contactName,
      action: 'job.create',
      targetId: job.id,
      reason: dto.action === 'SUBMIT' ? '企业提交岗位，待就业办审核' : '企业保存岗位草稿',
      detail: { title: job.title, action: dto.action, enterpriseName: enterprise.name },
    });

    // T13 触发钩子：岗位信息变更（草稿/待审核阶段处理器按参与条件清理旧结果或跳过）
    this.matchQueue.enqueueJobChanged(job.id, 'job.create');

    return {
      id: job.id,
      status,
      message:
        dto.action === 'SUBMIT'
          ? '岗位已提交，等待就业办审核，审核结果将通过站内消息通知'
          : '草稿已保存，可随时编辑后提交审核',
    };
  }

  /**
   * 编辑岗位（P23 编辑入口，F3-03：仅草稿/驳回可编辑）。
   * - 已发布岗位须先下架；待审核/已下架/已过期均不可编辑；
   * - 驳回岗位编辑后保存仍为 REJECTED（保留驳回理由），重新提交后理由清除。
   */
  async update(
    userId: string,
    jobId: string,
    dto: JobUpsertDto,
  ): Promise<{ id: string; status: string; message: string }> {
    const enterprise = await this.requireEnterprise(userId);
    const job = await this.requireOwnedJob(jobId, enterprise.id);

    if (job.status !== 'DRAFT' && job.status !== 'REJECTED') {
      throw new BadRequestException(this.editForbiddenMessage(job.status));
    }

    if (dto.action === 'SUBMIT') {
      this.assertSubmittable(dto, job);
    }

    const nextStatus = dto.action === 'SUBMIT' ? 'PENDING_REVIEW' : job.status;
    const updated = await this.prisma.job.update({
      where: { id: job.id },
      data: {
        title: dto.title ?? job.title,
        description: dto.description ?? job.description,
        salaryMin: dto.salaryMin ?? job.salaryMin,
        salaryMax: dto.salaryMax ?? job.salaryMax,
        location: dto.location ?? job.location,
        city: dto.city !== undefined ? dto.city.trim() || null : (job.city as string | null),
        educationRequirement: dto.educationRequirement ?? job.educationRequirement,
        majorRequirement:
          dto.majorRequirement !== undefined
            ? dto.majorRequirement.trim() || null
            : (job.majorRequirement as string | null),
        skillTags: dto.skillTags ?? (job.skillTags as string[]),
        employmentType: dto.employmentType ?? job.employmentType,
        headcount: dto.headcount ?? job.headcount,
        deadline: dto.deadline ? new Date(dto.deadline) : (job.deadline as Date | null),
        status: nextStatus,
        rejectionReason: dto.action === 'SUBMIT' ? null : (job.rejectionReason as string | null),
      },
    });

    await this.writeAudit({
      actorId: userId,
      actorRole: 'ENTERPRISE',
      actorName: enterprise.contactName,
      action: 'job.update',
      targetId: job.id,
      reason: dto.action === 'SUBMIT' ? '企业修改岗位并提交审核' : '企业修改岗位草稿',
      detail: { title: updated.title, action: dto.action, fromStatus: job.status },
    });

    // T13 触发钩子：岗位内容变更（编辑仅限草稿/驳回状态，处理器按参与条件处理）
    this.matchQueue.enqueueJobChanged(job.id, 'job.update');

    return {
      id: updated.id,
      status: nextStatus,
      message:
        dto.action === 'SUBMIT'
          ? '岗位已提交，等待就业办审核'
          : nextStatus === 'REJECTED'
            ? '修改已保存；岗位当前为驳回状态，完善后可重新提交审核'
            : '修改已保存',
    };
  }

  /**
   * 提交审核（P23「提交审核/重新提交审核」按钮）：草稿、驳回、已下架 → 待审核。
   * 已下架岗位重新上架须重新审核（保证上架内容经过就业办确认）。
   */
  async submit(
    userId: string,
    jobId: string,
  ): Promise<{ id: string; status: string; message: string }> {
    const enterprise = await this.requireEnterprise(userId);
    const job = await this.requireOwnedJob(jobId, enterprise.id);

    if (job.status !== 'DRAFT' && job.status !== 'REJECTED' && job.status !== 'OFFLINE') {
      throw new BadRequestException(
        job.status === 'PENDING_REVIEW'
          ? '该岗位已在待审核状态，请等待就业办审核'
          : '该岗位当前状态不可提交审核',
      );
    }

    this.assertSubmittable({
      title: job.title,
      description: job.description,
      salaryMin: job.salaryMin ?? undefined,
      salaryMax: job.salaryMax ?? undefined,
      location: job.location,
      deadline: job.deadline ? job.deadline.toISOString() : undefined,
    });
    const updated = await this.prisma.job.update({
      where: { id: job.id },
      data: { status: 'PENDING_REVIEW', rejectionReason: null },
    });

    await this.writeAudit({
      actorId: userId,
      actorRole: 'ENTERPRISE',
      actorName: enterprise.contactName,
      action: 'job.submit',
      targetId: job.id,
      reason: `企业提交岗位审核（原状态 ${job.status}）`,
      detail: { title: job.title, fromStatus: job.status },
    });

    // T13 触发钩子：状态变更（重新上架路径经由审核，处理器按参与条件处理）
    this.matchQueue.enqueueJobChanged(job.id, 'job.submit');

    return {
      id: updated.id,
      status: updated.status,
      message: '岗位已提交，等待就业办审核',
    };
  }

  /**
   * 下架（F3-04：下架后退出匹配与展示，保留历史投递）：仅已发布岗位可下架。
   */
  async offline(
    userId: string,
    jobId: string,
  ): Promise<{ id: string; status: string; message: string }> {
    const enterprise = await this.requireEnterprise(userId);
    const job = await this.requireOwnedJob(jobId, enterprise.id);

    if (job.status !== 'PUBLISHED') {
      throw new BadRequestException('仅已发布（在招）岗位可以下架');
    }

    const updated = await this.prisma.job.update({
      where: { id: job.id },
      data: { status: 'OFFLINE' },
    });

    await this.writeAudit({
      actorId: userId,
      actorRole: 'ENTERPRISE',
      actorName: enterprise.contactName,
      action: 'job.offline',
      targetId: job.id,
      reason: '企业主动下架岗位，退出匹配与展示',
      detail: { title: job.title },
    });

    // T13 触发钩子：下架退出匹配（F3-04）——处理器清理该岗位的全部匹配结果
    this.matchQueue.enqueueJobChanged(job.id, 'job.offline');

    return { id: updated.id, status: updated.status, message: '岗位已下架，不再展示与参与匹配' };
  }

  /** 企业端岗位列表（P23：状态/关键字筛选 + 投递数 + 分页） */
  async listMine(
    userId: string,
    query: JobOwnListQueryDto,
  ): Promise<{ total: number; page: number; pageSize: number; items: JobOwnItem[] }> {
    const enterprise = await this.requireEnterprise(userId);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 10;

    await this.expireOverdueJobs();

    const where: Prisma.JobWhereInput = {
      enterpriseId: enterprise.id,
      ...(query.status ? { status: query.status } : {}),
      ...(query.keyword ? { title: { contains: query.keyword } } : {}),
    };

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.job.count({ where }),
      this.prisma.job.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { _count: { select: { applications: true } } },
      }),
    ]);

    return {
      total,
      page,
      pageSize,
      items: rows.map((row) => this.toOwnItem(row)),
    };
  }

  /** 企业端岗位详情（编辑回填 / 查看驳回理由） */
  async getMine(userId: string, jobId: string): Promise<JobAdminItem> {
    const enterprise = await this.requireEnterprise(userId);
    const job = await this.prisma.job.findUnique({
      where: { id: jobId },
      include: {
        _count: { select: { applications: true } },
        crawlSource: { select: { name: true } },
      },
    });
    if (!job || job.enterpriseId !== enterprise.id) {
      throw new NotFoundException('岗位不存在');
    }
    return this.toAdminItem(job);
  }

  // -------------------------------------------------------------------------
  // 就业办：审核列表 / 详情 / 通过驳回（P43，F8-04）
  // -------------------------------------------------------------------------

  /** 岗位审核列表（P43：状态/来源/关键字筛选 + 分页） */
  async listForAdmin(
    query: JobAdminListQueryDto,
  ): Promise<{ total: number; page: number; pageSize: number; items: JobAdminItem[] }> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 10;

    await this.expireOverdueJobs();

    const where: Prisma.JobWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.sourceType ? { sourceType: query.sourceType } : {}),
      ...(query.keyword
        ? {
            OR: [
              { title: { contains: query.keyword } },
              { companyName: { contains: query.keyword } },
            ],
          }
        : {}),
    };

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.job.count({ where }),
      this.prisma.job.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          _count: { select: { applications: true } },
          crawlSource: { select: { name: true } },
        },
      }),
    ]);

    return { total, page, pageSize, items: rows.map((row) => this.toAdminItem(row)) };
  }

  /** 就业办岗位详情（审核前核对完整字段） */
  async getDetailForAdmin(jobId: string): Promise<JobAdminItem & { description: string }> {
    const job = await this.prisma.job.findUnique({
      where: { id: jobId },
      include: {
        _count: { select: { applications: true } },
        crawlSource: { select: { name: true } },
      },
    });
    if (!job) {
      throw new NotFoundException('岗位不存在');
    }
    return { ...this.toAdminItem(job), description: job.description };
  }

  /**
   * 岗位审核（F8-04）：仅待审核岗位可审核；通过后入库（PUBLISHED）并参与匹配；
   * 驳回理由必填、落库展示给企业，企业修改后可重新提交。动作写入审计留痕。
   */
  async review(
    jobId: string,
    result: 'APPROVE' | 'REJECT',
    reason: string | undefined,
    admin: { id: string; role: string; name: string },
  ): Promise<{ id: string; status: string; message: string }> {
    if (result === 'REJECT' && (!reason || !reason.trim())) {
      throw new BadRequestException('驳回时必须填写理由');
    }

    const job = await this.prisma.job.findUnique({
      where: { id: jobId },
      include: { enterprise: { select: { userId: true, name: true } } },
    });
    if (!job) {
      throw new NotFoundException('岗位不存在');
    }
    if (job.status !== 'PENDING_REVIEW') {
      throw new BadRequestException('该岗位不在待审核状态，无法重复审核');
    }

    const trimmedReason = reason?.trim() ?? null;
    const nextStatus = result === 'APPROVE' ? 'PUBLISHED' : 'REJECTED';
    const updated = await this.prisma.job.update({
      where: { id: job.id },
      data: {
        status: nextStatus,
        rejectionReason: result === 'REJECT' ? trimmedReason : null,
        ...(result === 'APPROVE' ? { publishedAt: new Date() } : {}),
      },
    });

    await this.writeAudit({
      actorId: admin.id,
      actorRole: 'EMPLOYMENT_ADMIN',
      actorName: admin.name,
      action:
        result === 'APPROVE' ? `${AUDIT_ACTION_REVIEW}.approve` : `${AUDIT_ACTION_REVIEW}.reject`,
      targetId: job.id,
      reason: trimmedReason ?? '审核通过，岗位入库并参与匹配',
      detail: { title: job.title, companyName: job.companyName, result },
    });

    // T13 触发钩子：审核通过（→ PUBLISHED，重算该岗位 × 全部可参与学生）
    // 或驳回（退出匹配，清理该岗位的匹配结果）
    this.matchQueue.enqueueJobChanged(
      job.id,
      result === 'APPROVE' ? 'job.review.approve' : 'job.review.reject',
    );

    // 关键事件通知（F9-02/03）：审核结果叠加邮件 + 短信（按接收方偏好分发，通知发布企业）
    if (job.enterprise?.userId) {
      await this.notificationDispatch.dispatch({
        userId: job.enterprise.userId,
        type: 'AUDIT',
        title: result === 'APPROVE' ? '岗位审核通过' : '岗位审核未通过',
        content:
          result === 'APPROVE'
            ? `你发布的岗位「${job.title}」已通过就业办审核，现已发布至岗位库并参与匹配。`
            : `你发布的岗位「${job.title}」审核未通过：${trimmedReason}。请修改后重新提交审核。`,
        link: '/company/jobs',
        metadata: {
          event: result === 'APPROVE' ? 'JOB_REVIEW_APPROVED' : 'JOB_REVIEW_REJECTED',
          jobId: job.id,
          ...(trimmedReason ? { reason: trimmedReason } : {}),
        },
      });
    }

    return {
      id: updated.id,
      status: nextStatus,
      message:
        result === 'APPROVE'
          ? '岗位已通过审核并入库，进入岗位库参与匹配与展示'
          : `审核未通过：${trimmedReason}。企业可修改后重新提交`,
    };
  }

  // -------------------------------------------------------------------------
  // 岗位库（P30，F4-01~F4-04）：手工 + 抓取统一列表（公开）
  // -------------------------------------------------------------------------

  /**
   * 岗位库统一列表：仅返回已发布且未过期的岗位（含手工与抓取，F4-01）。
   * 支持 关键字/城市/来源/工作性质/学历/薪资区间 组合筛选（F4-02）与排序。
   */
  async library(
    query: JobLibraryQueryDto,
  ): Promise<{ total: number; page: number; pageSize: number; items: JobLibraryItem[] }> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 10;

    await this.expireOverdueJobs();

    // 薪资筛选：岗位区间与期望区间重叠（salaryMax >= 期望下限 && salaryMin <= 期望上限）
    const salaryFilter: Prisma.JobWhereInput['AND'] = [];
    if (query.salaryMin != null) {
      salaryFilter.push({ salaryMax: { gte: query.salaryMin } });
    }
    if (query.salaryMax != null) {
      salaryFilter.push({ salaryMin: { lte: query.salaryMax } });
    }

    const where: Prisma.JobWhereInput = {
      status: 'PUBLISHED',
      ...(query.city ? { city: query.city } : {}),
      ...(query.sourceType ? { sourceType: query.sourceType } : {}),
      ...(query.employmentType ? { employmentType: query.employmentType } : {}),
      ...(query.educationRequirement ? { educationRequirement: query.educationRequirement } : {}),
      ...(salaryFilter.length > 0 ? { AND: salaryFilter } : {}),
      ...(query.keyword
        ? {
            OR: [
              { title: { contains: query.keyword } },
              { companyName: { contains: query.keyword } },
            ],
          }
        : {}),
    };

    const orderBy: Prisma.JobOrderByWithRelationInput =
      query.sort === 'SALARY' ? { salaryMax: 'desc' } : { publishedAt: 'desc' };

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.job.count({ where }),
      this.prisma.job.findMany({
        where,
        orderBy: [orderBy, { createdAt: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { crawlSource: { select: { name: true } } },
      }),
    ]);

    return {
      total,
      page,
      pageSize,
      items: rows.map((row) => this.toLibraryItem(row)),
    };
  }

  /**
   * 岗位搜索（T10，P13/P14；F4-02）：
   * - PostgreSQL tsvector 全文检索（GIN 索引，触发器维护：标题 A / 城市+技能标签 B / 职责要求 C）
   *   叠加 ILIKE 子串兜底，兼顾分词精度与中文子串召回；
   * - 筛选：方向/关键字/城市/薪资区间（重叠）/学历/专业（不限或含该专业）/来源/工作性质/发布时间；
   * - 排序：MATCH=匹配度（登录学生联查 match_results，无记录排后；匿名按全文相关度回退）、
   *   TIME=发布时间（默认）、SALARY=薪资上限；
   * - 仅「已发布且未过期」岗位，与岗位库口径一致（先懒惰过期再查询）。
   *
   * 注：tsvector 过滤与 ts_rank 排序 Prisma 查询构建器不支持，使用参数化原生 SQL
   * （Prisma.sql / Prisma.join，全部条件走绑定参数）。
   */
  async search(query: JobSearchQueryDto, studentId: string | null): Promise<JobSearchResult> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 10;

    await this.expireOverdueJobs();

    // ---- 全文检索：关键字（标题/企业/技能/职责）与岗位方向（标题/技能/职责）----
    const keywordTsq = query.keyword ? buildTsQuery(query.keyword) : null;
    const keywordLike = query.keyword?.trim() ? likePattern(query.keyword.trim()) : null;
    const directionTsq = query.direction ? buildTsQuery(query.direction) : null;
    const directionLike = query.direction?.trim() ? likePattern(query.direction.trim()) : null;

    const conditions: Prisma.Sql[] = [Prisma.sql`j.status = 'PUBLISHED'`];

    if (keywordTsq || keywordLike) {
      const kwParts: Prisma.Sql[] = [];
      if (keywordTsq) {
        kwParts.push(Prisma.sql`j.search_vector @@ ${keywordTsq}::tsquery`);
      }
      if (keywordLike) {
        kwParts.push(Prisma.sql`j.title ILIKE ${`%${keywordLike}%`}`);
        kwParts.push(Prisma.sql`j.company_name ILIKE ${`%${keywordLike}%`}`);
      }
      conditions.push(Prisma.sql`(${Prisma.join(kwParts, ' OR ')})`);
    }

    if (directionTsq || directionLike) {
      const dirParts: Prisma.Sql[] = [];
      if (directionTsq) {
        dirParts.push(Prisma.sql`j.search_vector @@ ${directionTsq}::tsquery`);
      }
      if (directionLike) {
        dirParts.push(Prisma.sql`j.title ILIKE ${`%${directionLike}%`}`);
        dirParts.push(Prisma.sql`array_to_string(j.skill_tags, ' ') ILIKE ${`%${directionLike}%`}`);
        dirParts.push(Prisma.sql`j.description ILIKE ${`%${directionLike}%`}`);
      }
      conditions.push(Prisma.sql`(${Prisma.join(dirParts, ' OR ')})`);
    }

    // ---- 结构化筛选 ----
    if (query.city) {
      conditions.push(Prisma.sql`j.city = ${query.city}`);
    }
    if (query.major?.trim()) {
      // 专业：要求不限（未填写）或要求文本包含所填专业
      conditions.push(
        Prisma.sql`(j.major_requirement IS NULL OR j.major_requirement = '' OR j.major_requirement ILIKE ${`%${likePattern(query.major.trim())}%`})`,
      );
    }
    if (query.educationRequirement) {
      conditions.push(Prisma.sql`j.education_requirement::text = ${query.educationRequirement}`);
    }
    if (query.employmentType) {
      conditions.push(Prisma.sql`j.employment_type::text = ${query.employmentType}`);
    }
    if (query.sourceType) {
      conditions.push(Prisma.sql`j.source_type::text = ${query.sourceType}`);
    }
    // 薪资：岗位区间与期望区间重叠（salaryMax >= 期望下限 && salaryMin <= 期望上限）
    if (query.salaryMin != null) {
      conditions.push(Prisma.sql`j.salary_max >= ${query.salaryMin}`);
    }
    if (query.salaryMax != null) {
      conditions.push(Prisma.sql`j.salary_min <= ${query.salaryMax}`);
    }
    const publishedFrom = parsePublishedFrom(query.publishedFrom);
    const publishedTo = parsePublishedTo(query.publishedTo);
    if (publishedFrom) {
      conditions.push(Prisma.sql`j.published_at >= ${publishedFrom}`);
    }
    if (publishedTo) {
      conditions.push(Prisma.sql`j.published_at <= ${publishedTo}`);
    }

    const whereSql = Prisma.join(conditions, ' AND ');

    // ---- 匹配度（登录学生）：联查 match_results（(student_id, job_id) 唯一，不会扩散行数）----
    // 注意：match_results.student_id 为 students.id（学生档案 ID），JWT sub 为 users.id，
    // 二者不同：经 students.user_id（唯一索引）子查询映射（T14 修复，原实现误用 users.id 导致
    // 学生端永远联查不到匹配结果）。
    const matchJoin = studentId
      ? Prisma.sql`LEFT JOIN "match_results" mr ON mr."job_id" = j."id" AND mr."student_id" = (SELECT s."id" FROM "students" s WHERE s."user_id" = ${studentId}::uuid LIMIT 1)`
      : Prisma.empty;

    // ---- 相关度（仅有关键字/方向时生成，供匿名 MATCH 排序回退）----
    const relevanceTsq = keywordTsq ?? directionTsq;
    const extraSelects: Prisma.Sql[] = [];
    if (studentId) {
      extraSelects.push(Prisma.sql`mr."match_score" AS "matchScore"`);
      extraSelects.push(Prisma.sql`mr."reason" AS "matchReason"`);
    }
    if (relevanceTsq) {
      extraSelects.push(
        Prisma.sql`ts_rank(j.search_vector, ${relevanceTsq}::tsquery) AS "relevance"`,
      );
    }
    const extraSelect = extraSelects.length
      ? Prisma.sql`, ${Prisma.join(extraSelects, ', ')}`
      : Prisma.empty;

    // ---- 排序 ----
    const sort = query.sort ?? (studentId ? 'MATCH' : 'TIME');
    let orderBy: Prisma.Sql;
    if (sort === 'SALARY') {
      orderBy = Prisma.sql`j.salary_max DESC NULLS LAST, j.salary_min DESC NULLS LAST, j.published_at DESC NULLS LAST`;
    } else if (sort === 'MATCH' && studentId) {
      orderBy = Prisma.sql`"matchScore" DESC NULLS LAST, j.published_at DESC NULLS LAST, j.created_at DESC`;
    } else if (sort === 'MATCH' && relevanceTsq) {
      // 匿名请求 MATCH：按全文相关度降序（无关键字时回退发布时间）
      orderBy = Prisma.sql`"relevance" DESC, j.published_at DESC NULLS LAST`;
    } else {
      orderBy = Prisma.sql`j.published_at DESC NULLS LAST, j.created_at DESC`;
    }

    const fromWhere = Prisma.sql`FROM "jobs" j
      LEFT JOIN "crawl_sources" cs ON cs."id" = j."crawl_source_id"
      ${matchJoin}
      WHERE ${whereSql}`;

    const [countRows, rows] = await this.prisma.$transaction([
      this.prisma.$queryRaw<Array<{ count: number }>>(
        Prisma.sql`SELECT count(*)::int AS count ${fromWhere}`,
      ),
      this.prisma.$queryRaw<JobSearchRawRow[]>(
        Prisma.sql`SELECT j.id, j.title, j.company_name, j.salary_min, j.salary_max, j.location, j.city,
            j.education_requirement::text, j.major_requirement, j.skill_tags, j.employment_type::text,
            j.deadline, j.published_at, j.source_type::text, cs."name" AS "sourceName"${extraSelect}
          ${fromWhere}
          ORDER BY ${orderBy}
          LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      ),
    ]);

    return {
      total: countRows[0]?.count ?? 0,
      page,
      pageSize,
      items: rows.map((row) => this.toSearchItem(row)),
    };
  }

  /**
   * 岗位详情（公开，供岗位库/详情页调用）：仅已发布岗位可见；
   * 过期/下架/草稿/驳回岗位对公开访问返回 404（退出展示，保留历史投递）。
   */
  async getPublicDetail(jobId: string): Promise<JobDetail> {
    await this.expireOverdueJobs();

    const job = await this.prisma.job.findUnique({
      where: { id: jobId },
      include: { crawlSource: { select: { name: true } } },
    });
    if (!job || job.status !== 'PUBLISHED') {
      throw new NotFoundException('岗位不存在或已下架');
    }

    return {
      id: job.id,
      title: job.title,
      companyName: job.companyName,
      description: job.description,
      salaryMin: job.salaryMin,
      salaryMax: job.salaryMax,
      location: job.location,
      city: job.city,
      educationRequirement: job.educationRequirement,
      majorRequirement: job.majorRequirement,
      skillTags: job.skillTags as string[],
      employmentType: job.employmentType,
      headcount: job.headcount,
      deadline: job.deadline,
      publishedAt: job.publishedAt,
      status: job.status,
      rejectionReason: null,
      sourceType: job.sourceType,
      sourceName: job.crawlSource?.name ?? null,
      sourceUrl: job.sourceUrl,
    };
  }

  // -------------------------------------------------------------------------
  // 内部工具
  // -------------------------------------------------------------------------

  /** 当前登录用户的企业资料；无企业资料返回 403 */
  private async requireEnterprise(userId: string) {
    const enterprise = await this.prisma.enterprise.findUnique({ where: { userId } });
    if (!enterprise) {
      throw new ForbiddenException('当前账号没有企业资料');
    }
    return enterprise;
  }

  /** 发布岗位要求企业认证已通过（ACTIVE）；否则禁止发布 */
  private async requireActiveEnterprise(userId: string) {
    const enterprise = await this.requireEnterprise(userId);
    if (enterprise.status !== 'ACTIVE') {
      throw new ForbiddenException('企业账号尚未通过认证或已被禁用，暂不能发布岗位');
    }
    return enterprise;
  }

  /** 取本企业岗位；不存在或不属于本企业统一返回 404（不泄露他人岗位） */
  private async requireOwnedJob(jobId: string, enterpriseId: string) {
    const job = await this.prisma.job.findUnique({ where: { id: jobId } });
    if (!job || job.enterpriseId !== enterpriseId) {
      throw new NotFoundException('岗位不存在');
    }
    return job;
  }

  /**
   * 提交审核前的必填与业务校验（F3-02：截止时间须晚于当前）：
   * - 合并编辑增量后校验（编辑场景传入库中旧值兜底）；
   * - 必填：岗位名称、职责要求、薪资范围、工作地点、截止时间；
   * - 薪资上限不得低于下限；截止时间必须晚于当前时间。
   */
  private assertSubmittable(
    dto: Pick<
      JobUpsertDto,
      'title' | 'description' | 'salaryMin' | 'salaryMax' | 'location' | 'deadline'
    >,
    base?: {
      title: string;
      description: string;
      salaryMin: number | null;
      salaryMax: number | null;
      location: string;
      deadline: Date | null;
    },
  ): void {
    const title = dto.title ?? base?.title ?? '';
    const description = dto.description ?? base?.description ?? '';
    const location = dto.location ?? base?.location ?? '';
    const salaryMin = dto.salaryMin ?? base?.salaryMin ?? null;
    const salaryMax = dto.salaryMax ?? base?.salaryMax ?? null;
    const deadline = dto.deadline ? new Date(dto.deadline) : (base?.deadline ?? null);

    if (!title.trim()) {
      throw new BadRequestException('请填写岗位名称');
    }
    if (title.trim().length > JOB_TITLE_MAX) {
      throw new BadRequestException('岗位名称不能超过 200 字');
    }
    if (!description.trim()) {
      throw new BadRequestException('请填写职责要求');
    }
    if (description.length > JOB_DESCRIPTION_MAX) {
      throw new BadRequestException(`职责要求不能超过 ${JOB_DESCRIPTION_MAX} 字`);
    }
    if (!location.trim()) {
      throw new BadRequestException('请填写工作地点');
    }
    if (location.trim().length > JOB_LOCATION_MAX) {
      throw new BadRequestException('工作地点不能超过 120 字');
    }
    if (salaryMin == null || salaryMax == null) {
      throw new BadRequestException('请填写薪资范围（元/月）');
    }
    if (salaryMax < salaryMin) {
      throw new BadRequestException('薪资上限不能低于薪资下限');
    }
    if (!deadline) {
      throw new BadRequestException('请填写投递截止时间');
    }
    if (deadline.getTime() <= Date.now()) {
      throw new BadRequestException('截止时间必须晚于当前时间');
    }
  }

  /** 按状态给出不可编辑原因（F3-03） */
  private editForbiddenMessage(status: string): string {
    switch (status) {
      case 'PENDING_REVIEW':
        return '该岗位正在等待就业办审核，暂不可编辑';
      case 'PUBLISHED':
        return '已发布岗位不可直接编辑，请先下架';
      case 'OFFLINE':
        return '已下架岗位不可编辑，可直接重新提交审核';
      case 'EXPIRED':
        return '已过期岗位不可编辑，请重新创建岗位';
      default:
        return '该岗位当前状态不可编辑';
    }
  }

  /**
   * 懒惰过期下架：把「已发布但截止时间已过」的岗位批量置为 EXPIRED。
   * 在所有列表/详情读取前执行，保证「过期下架」对用户即时生效（无需定时任务）；
   * 过期岗位退出匹配与展示，保留历史投递。
   */
  private async expireOverdueJobs(): Promise<void> {
    const expired = await this.prisma.job.updateMany({
      where: { status: 'PUBLISHED', deadline: { lt: new Date() } },
      data: { status: 'EXPIRED' },
    });
    // T13 触发钩子：本批过期岗位退出匹配（F3-4）——发 match.cleanup 清理失配结果
    if (expired.count > 0) {
      this.matchQueue.enqueueCleanup(`懒惰过期下架 ${expired.count} 个岗位`, 'job.expire');
    }
  }

  private toOwnItem(row: JobRowWithCount): JobOwnItem {
    return {
      id: row.id,
      title: row.title,
      companyName: row.companyName,
      status: row.status,
      rejectionReason: row.rejectionReason,
      salaryMin: row.salaryMin,
      salaryMax: row.salaryMax,
      location: row.location,
      city: row.city,
      educationRequirement: row.educationRequirement,
      majorRequirement: row.majorRequirement,
      skillTags: row.skillTags as string[],
      employmentType: row.employmentType,
      headcount: row.headcount,
      deadline: row.deadline,
      publishedAt: row.publishedAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      applicationCount: row._count.applications,
    };
  }

  private toAdminItem(
    row: JobRowWithCount & { crawlSource: { name: string } | null },
  ): JobAdminItem {
    return {
      ...this.toOwnItem(row),
      description: row.description,
      sourceType: row.sourceType,
      sourceName: row.crawlSource?.name ?? null,
    };
  }

  private toLibraryItem(
    row: Prisma.JobGetPayload<{ include: { crawlSource: { select: { name: true } } } }>,
  ): JobLibraryItem {
    const sourceName = row.crawlSource?.name ?? null;
    return {
      id: row.id,
      title: row.title,
      companyName: row.companyName,
      salaryMin: row.salaryMin,
      salaryMax: row.salaryMax,
      location: row.location,
      city: row.city,
      educationRequirement: row.educationRequirement,
      majorRequirement: row.majorRequirement,
      skillTags: row.skillTags as string[],
      employmentType: row.employmentType,
      deadline: row.deadline,
      publishedAt: row.publishedAt,
      source: {
        type: row.sourceType,
        label: row.sourceType === 'MANUAL' ? '手工发布' : `抓取 · ${sourceName ?? '互联网抓取'}`,
        sourceName,
      },
    };
  }

  /** 搜索原生行 → 岗位搜索条目（来源标签口径与岗位库一致；匹配度统一转数值） */
  private toSearchItem(row: JobSearchRawRow): JobSearchItem {
    const sourceName = row.source_name ?? null;
    return {
      id: row.id,
      title: row.title,
      companyName: row.company_name,
      salaryMin: row.salary_min,
      salaryMax: row.salary_max,
      location: row.location,
      city: row.city,
      educationRequirement: row.education_requirement as JobLibraryItem['educationRequirement'],
      majorRequirement: row.major_requirement,
      skillTags: row.skill_tags ?? [],
      employmentType: row.employment_type as JobLibraryItem['employmentType'],
      deadline: row.deadline,
      publishedAt: row.published_at,
      source: {
        type: row.source_type as JobSourceInfo['type'],
        label: row.source_type === 'MANUAL' ? '手工发布' : `抓取 · ${sourceName ?? '互联网抓取'}`,
        sourceName,
      },
      matchScore: row.matchScore == null ? null : Number(row.matchScore),
      matchReason: row.matchReason ?? null,
    };
  }

  private writeAudit(entry: {
    actorId: string;
    actorRole: 'ENTERPRISE' | 'EMPLOYMENT_ADMIN';
    actorName: string;
    action: string;
    targetId: string | null;
    reason?: string | null;
    detail?: Record<string, unknown>;
  }): Promise<unknown> {
    return this.prisma.auditLog.create({
      data: {
        actorId: entry.actorId,
        actorRole: entry.actorRole,
        actorName: entry.actorName,
        action: entry.action,
        targetType: 'job',
        targetId: entry.targetId,
        result: entry.action.endsWith('reject') ? 'REJECTED' : 'SUCCESS',
        reason: entry.reason ?? null,
        detail: (entry.detail as Prisma.InputJsonValue | undefined) ?? Prisma.JsonNull,
      },
    });
  }
}
