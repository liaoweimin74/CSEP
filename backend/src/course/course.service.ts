import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { CourseForm, CourseStatus, TrainingStage, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CourseAuditService } from './course-audit.service';
import type { CreateCourseDto, UpdateCourseDto } from './dto/course.dto';

/**
 * F13-01 / F13-02 课程发布管理与分类字典（P49，仅就业办管理员）。
 * - 课程：新增/编辑/上下架/删除，操作留痕（AuditLog + courses 最后操作字段）；
 * - 分类字典：增删改、启停；删除仅限无关联课程（课程中心筛选与统计共用）。
 */

export interface ActorContext {
  id: string;
  name: string;
  role: string;
}

/** 培养阶段枚举值（定向年级校验用） */
const TRAINING_STAGES: TrainingStage[] = [
  'BACHELOR_1',
  'BACHELOR_2',
  'BACHELOR_3',
  'BACHELOR_4',
  'MASTER_1',
  'MASTER_2',
  'MASTER_3',
  'DOCTORATE',
];

export interface CoursePayloadInput {
  title?: string | null;
  categoryId?: string | null;
  coverUrl?: string | null;
  instructor?: string | null;
  summary?: string | null;
  form?: CourseForm | null;
  resourceType?: string | null;
  resourceLink?: string | null;
  resourceName?: string | null;
  targetAll?: boolean | null;
  targetColleges?: string[] | null;
  targetMajors?: string[] | null;
  targetGrades?: string[] | null;
  capacity?: number | null;
  deadline?: string | null;
}

/** 课程单条计数字段（浏览/收藏/报名/资源点击） */
export interface CourseCounters {
  view: number;
  favorite: number;
  enroll: number;
  resourceClick: number;
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

@Injectable()
export class CourseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: CourseAuditService,
  ) {}

  // ---------------------------------------------------------------------------
  // F13-01 课程列表（含互动计数）
  // ---------------------------------------------------------------------------

  async listCourses(params: {
    status?: string;
    categoryId?: string;
    form?: string;
    keyword?: string;
    page?: number;
    pageSize?: number;
  }): Promise<unknown> {
    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 20));

    const where: Prisma.CourseWhereInput = {};
    if (params.status && ['DRAFT', 'PUBLISHED', 'OFFLINE'].includes(params.status)) {
      where.status = params.status as CourseStatus;
    }
    if (params.form && ['ONLINE_RESOURCE', 'OFFLINE', 'LIVE'].includes(params.form)) {
      where.form = params.form as CourseForm;
    }
    if (params.categoryId) {
      where.categoryId = params.categoryId;
    }
    const keyword = str(params.keyword);
    if (keyword) {
      where.OR = [
        { title: { contains: keyword } },
        { instructor: { contains: keyword } },
        { summary: { contains: keyword } },
      ];
    }

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.course.count({ where }),
      this.prisma.course.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { category: { select: { id: true, name: true, enabled: true } } },
      }),
    ]);

    const counters = await this.countByCourse(rows.map((row) => row.id));
    return {
      total,
      page,
      pageSize,
      items: rows.map((row) => this.toAdminItem(row, counters[row.id] ?? this.emptyCounters())),
    };
  }

  async getCourse(id: string): Promise<unknown> {
    const course = await this.prisma.course.findUnique({
      where: { id },
      include: { category: { select: { id: true, name: true, enabled: true } } },
    });
    if (!course) {
      throw new NotFoundException('课程不存在');
    }
    const counters = await this.countByCourse([id]);
    return this.toAdminItem(course, counters[id] ?? this.emptyCounters());
  }

  async createCourse(dto: CreateCourseDto, actor: ActorContext): Promise<unknown> {
    await this.requireCategory(dto.categoryId);
    const data = this.buildCourseData(dto);

    const course = await this.prisma.course.create({
      data: {
        ...data,
        status: 'DRAFT',
        createdById: actor.id,
        createdByName: actor.name,
      } as Prisma.CourseUncheckedCreateInput,
      include: { category: { select: { id: true, name: true, enabled: true } } },
    });

    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'course.create',
      targetType: 'course',
      targetId: course.id,
      detail: { title: course.title, form: course.form },
    });
    return this.toAdminItem(course, this.emptyCounters());
  }

  async updateCourse(id: string, dto: UpdateCourseDto, actor: ActorContext): Promise<unknown> {
    const existing = await this.prisma.course.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('课程不存在');
    }
    if (dto.categoryId) {
      await this.requireCategory(dto.categoryId);
    }
    // PATCH 合并：以现有值为底，校验合并后的完整载荷
    const merged: CoursePayloadInput = {
      title: dto.title ?? existing.title,
      categoryId: dto.categoryId ?? existing.categoryId,
      coverUrl: dto.coverUrl !== undefined ? dto.coverUrl : existing.coverUrl,
      instructor: dto.instructor !== undefined ? dto.instructor : existing.instructor,
      summary: dto.summary ?? existing.summary,
      form: dto.form ?? existing.form,
      resourceType: dto.resourceType ?? existing.resourceType,
      resourceLink: dto.resourceLink !== undefined ? dto.resourceLink : existing.resourceLink,
      resourceName: dto.resourceName !== undefined ? dto.resourceName : existing.resourceName,
      targetAll: dto.targetAll ?? existing.targetAll,
      targetColleges: dto.targetColleges ?? existing.targetColleges,
      targetMajors: dto.targetMajors ?? existing.targetMajors,
      targetGrades: dto.targetGrades ?? existing.targetGrades,
      capacity: dto.capacity !== undefined ? dto.capacity : existing.capacity,
      deadline:
        dto.deadline !== undefined
          ? dto.deadline
          : existing.deadline
            ? existing.deadline.toISOString()
            : null,
    };
    const data = this.buildCourseData(merged);

    const course = await this.prisma.course.update({
      where: { id },
      data: {
        ...data,
        lastOperatedById: actor.id,
        lastOperatedByName: actor.name,
        lastOperatedAt: new Date(),
      },
      include: { category: { select: { id: true, name: true, enabled: true } } },
    });

    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'course.update',
      targetType: 'course',
      targetId: id,
      detail: { title: course.title },
    });
    return this.toAdminItem(course, this.emptyCounters());
  }

  /** 上下架（留痕）：发布 → PUBLISHED；下架 → OFFLINE（理由可选） */
  async changeStatus(
    id: string,
    action: 'PUBLISH' | 'OFFLINE',
    reason: string | null,
    actor: ActorContext,
  ): Promise<unknown> {
    const existing = await this.prisma.course.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('课程不存在');
    }
    const now = new Date();
    const course = await this.prisma.course.update({
      where: { id },
      data: {
        status: action === 'PUBLISH' ? 'PUBLISHED' : 'OFFLINE',
        publishedAt: action === 'PUBLISH' ? now : existing.publishedAt,
        offlineAt: action === 'OFFLINE' ? now : null,
        lastOperatedById: actor.id,
        lastOperatedByName: actor.name,
        lastOperatedAt: now,
      },
      include: { category: { select: { id: true, name: true, enabled: true } } },
    });

    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: action === 'PUBLISH' ? 'course.publish' : 'course.offline',
      targetType: 'course',
      targetId: id,
      reason: reason ?? undefined,
      detail: { title: course.title },
    });
    return this.toAdminItem(course, this.emptyCounters());
  }

  async deleteCourse(id: string, actor: ActorContext): Promise<void> {
    const existing = await this.prisma.course.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('课程不存在');
    }
    await this.prisma.course.delete({ where: { id } });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'course.delete',
      targetType: 'course',
      targetId: id,
      detail: { title: existing.title },
    });
  }

  // ---------------------------------------------------------------------------
  // F13-02 分类字典
  // ---------------------------------------------------------------------------

  async listCategories(): Promise<unknown> {
    const rows = await this.prisma.courseCategory.findMany({
      orderBy: { createdAt: 'asc' },
      include: { _count: { select: { courses: true } } },
    });
    return {
      items: rows.map((row) => ({
        id: row.id,
        name: row.name,
        description: row.description,
        enabled: row.enabled,
        courseCount: row._count.courses,
        createdAt: row.createdAt,
      })),
    };
  }

  async createCategory(
    dto: { name: string; description?: string | null; enabled?: boolean },
    actor: ActorContext,
  ): Promise<unknown> {
    const name = str(dto.name);
    if (!name) {
      throw new BadRequestException('分类名称不能为空');
    }
    const duplicated = await this.prisma.courseCategory.findUnique({ where: { name } });
    if (duplicated) {
      throw new BadRequestException(`分类「${name}」已存在`);
    }
    const category = await this.prisma.courseCategory.create({
      data: {
        name,
        description: str(dto.description),
        enabled: dto.enabled ?? true,
        createdById: actor.id,
        createdByName: actor.name,
      },
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'course.category.create',
      targetType: 'course_category',
      targetId: category.id,
      detail: { name },
    });
    return category;
  }

  async updateCategory(
    id: string,
    dto: { name?: string; description?: string | null; enabled?: boolean },
    actor: ActorContext,
  ): Promise<unknown> {
    const existing = await this.prisma.courseCategory.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('分类不存在');
    }
    const data: Prisma.CourseCategoryUpdateInput = {};
    if (dto.name !== undefined) {
      const name = str(dto.name);
      if (!name) {
        throw new BadRequestException('分类名称不能为空');
      }
      const duplicated = await this.prisma.courseCategory.findUnique({ where: { name } });
      if (duplicated && duplicated.id !== id) {
        throw new BadRequestException(`分类「${name}」已存在`);
      }
      data.name = name;
    }
    if (dto.description !== undefined) {
      data.description = str(dto.description);
    }
    if (dto.enabled !== undefined) {
      data.enabled = dto.enabled;
    }
    const category = await this.prisma.courseCategory.update({ where: { id }, data });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'course.category.update',
      targetType: 'course_category',
      targetId: id,
      detail: { name: category.name, enabled: category.enabled },
    });
    return category;
  }

  async deleteCategory(id: string, actor: ActorContext): Promise<void> {
    const existing = await this.prisma.courseCategory.findUnique({
      where: { id },
      include: { _count: { select: { courses: true } } },
    });
    if (!existing) {
      throw new NotFoundException('分类不存在');
    }
    if (existing._count.courses > 0) {
      throw new BadRequestException(
        `分类「${existing.name}」仍关联 ${existing._count.courses} 门课程，请先调整课程分类或停用该分类`,
      );
    }
    await this.prisma.courseCategory.delete({ where: { id } });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'course.category.delete',
      targetType: 'course_category',
      targetId: id,
      detail: { name: existing.name },
    });
  }

  // ---------------------------------------------------------------------------
  // 内部工具
  // ---------------------------------------------------------------------------

  /** 课程载荷校验（定向范围 / 资源 / 报名配置）并产出 Prisma 数据 */
  private buildCourseData(input: CoursePayloadInput): Prisma.CourseUncheckedUpdateInput {
    const form = input.form ?? 'ONLINE_RESOURCE';
    const resourceType = input.resourceType === 'ATTACHMENT' ? 'ATTACHMENT' : 'EXTERNAL_LINK';
    const resourceLink = str(input.resourceLink);
    if (!resourceLink) {
      throw new BadRequestException('课程资源（外链或附件）不能为空');
    }
    if (form === 'ONLINE_RESOURCE' && (input.capacity != null || input.deadline)) {
      throw new BadRequestException('线上资源类课程不配置报名（名额/截止时间）');
    }

    const targetAll = input.targetAll ?? true;
    const targetColleges = (input.targetColleges ?? []).map((c) => c.trim()).filter(Boolean);
    const targetMajors = (input.targetMajors ?? []).map((m) => m.trim()).filter(Boolean);
    const grades = (input.targetGrades ?? []).filter((g): g is TrainingStage =>
      TRAINING_STAGES.includes(g as TrainingStage),
    );
    if (!targetAll && !targetColleges.length && !targetMajors.length && !grades.length) {
      throw new BadRequestException('定向课程至少选择一个学院/专业/年级范围');
    }
    if (grades.length !== (input.targetGrades ?? []).length) {
      throw new BadRequestException('定向年级包含无效的培养阶段');
    }
    if (input.capacity != null && (!Number.isInteger(input.capacity) || input.capacity < 1)) {
      throw new BadRequestException('报名名额必须为正整数');
    }

    return {
      title: str(input.title) ?? '',
      categoryId: input.categoryId ?? '',
      coverUrl: str(input.coverUrl),
      instructor: str(input.instructor),
      summary: str(input.summary) ?? '',
      form,
      resourceType,
      resourceLink,
      resourceName: str(input.resourceName),
      targetAll,
      targetColleges,
      targetMajors,
      targetGrades: grades,
      capacity: form === 'ONLINE_RESOURCE' ? null : (input.capacity ?? null),
      deadline: input.deadline ? new Date(input.deadline) : null,
    };
  }

  private async requireCategory(categoryId: string): Promise<void> {
    const category = await this.prisma.courseCategory.findUnique({ where: { id: categoryId } });
    if (!category) {
      throw new BadRequestException('课程分类不存在');
    }
  }

  private emptyCounters(): CourseCounters {
    return { view: 0, favorite: 0, enroll: 0, resourceClick: 0 };
  }

  /** 按课程聚合互动计数（groupBy courseId×type） */
  private async countByCourse(courseIds: string[]): Promise<Record<string, CourseCounters>> {
    const result: Record<string, CourseCounters> = {};
    if (!courseIds.length) return result;

    const grouped = await this.prisma.courseInteraction.groupBy({
      by: ['courseId', 'type'],
      where: { courseId: { in: courseIds } },
      _count: { _all: true },
    });
    for (const row of grouped) {
      const counters = (result[row.courseId] ??= this.emptyCounters());
      const count = row._count._all;
      if (row.type === 'VIEW') counters.view = count;
      else if (row.type === 'FAVORITE') counters.favorite = count;
      else if (row.type === 'ENROLL') counters.enroll = count;
      else counters.resourceClick = count;
    }
    return result;
  }

  private toAdminItem(
    course: Prisma.CourseGetPayload<{
      include: { category: { select: { id: true; name: true; enabled: true } } };
    }>,
    counters: CourseCounters,
  ) {
    return {
      id: course.id,
      title: course.title,
      categoryId: course.categoryId,
      categoryName: course.category.name,
      categoryEnabled: course.category.enabled,
      coverUrl: course.coverUrl,
      instructor: course.instructor,
      summary: course.summary,
      form: course.form,
      resourceType: course.resourceType,
      resourceLink: course.resourceLink,
      resourceName: course.resourceName,
      targetAll: course.targetAll,
      targetColleges: course.targetColleges,
      targetMajors: course.targetMajors,
      targetGrades: course.targetGrades,
      capacity: course.capacity,
      deadline: course.deadline,
      status: course.status,
      publishedAt: course.publishedAt,
      offlineAt: course.offlineAt,
      lastOperatedByName: course.lastOperatedByName,
      lastOperatedAt: course.lastOperatedAt,
      createdByName: course.createdByName,
      createdAt: course.createdAt,
      counters,
    };
  }
}
