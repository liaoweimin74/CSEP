import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { CourseForm, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { computeEnrollmentState, isRecommendedFor, matchesTargeting } from './course-interest.util';
import type { StudentProfileContext } from './course-interest.util';

/**
 * F13-03 学生课程中心（P18）：
 * - 浏览：定向可见性过滤（全体 + 定向命中），按年级/专业/学院推荐置顶；
 * - 互动：收藏（可取消）、报名（限额/截止校验，可取消释放名额）、资源点击埋点；
 * - 兴趣标签：显式多选/调整，用于推荐与兴趣统计。
 * 所有互动按「学生×课程×类型」唯一落库（course_interactions）。
 */

/** 学生定位上下文（学院由专业→学院字典回填） */
export interface StudentContext extends StudentProfileContext {
  id: string;
}

const INTERACTION_TYPES = ['VIEW', 'FAVORITE', 'ENROLL', 'RESOURCE_CLICK'] as const;
type InteractionType = (typeof INTERACTION_TYPES)[number];

@Injectable()
export class CourseStudentService {
  constructor(private readonly prisma: PrismaService) {}

  /** 当前学生上下文（账号 ACTIVE + 学生档案存在） */
  async requireStudent(userId: string): Promise<StudentContext> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { status: true, student: { select: { id: true, major: true, gradeStage: true } } },
    });
    if (!user || user.status !== 'ACTIVE' || !user.student) {
      throw new ForbiddenException('当前账号不能访问课程中心');
    }
    const college = await this.prisma.majorCollegeMap.findUnique({
      where: { major: user.student.major },
      select: { college: true },
    });
    return {
      id: user.student.id,
      major: user.student.major,
      gradeStage: user.student.gradeStage,
      college: college?.college ?? null,
    };
  }

  // ---------------------------------------------------------------------------
  // 课程浏览
  // ---------------------------------------------------------------------------

  async listCourses(
    userId: string,
    filters: { categoryId?: string; form?: string; keyword?: string; tab?: string },
  ): Promise<unknown> {
    const student = await this.requireStudent(userId);

    const courses = await this.prisma.course.findMany({
      where: { status: 'PUBLISHED' },
      orderBy: { publishedAt: 'desc' },
      include: { category: { select: { id: true, name: true, enabled: true } } },
    });

    // 我的课程页签：已收藏 / 已报名
    if (filters.tab === 'FAVORITED' || filters.tab === 'ENROLLED') {
      const type: InteractionType = filters.tab === 'FAVORITED' ? 'FAVORITE' : 'ENROLL';
      const interactions = await this.prisma.courseInteraction.findMany({
        where: { studentId: student.id, type },
        select: { courseId: true },
      });
      const ids = new Set(interactions.map((row) => row.courseId));
      const items = courses
        .filter((course) => ids.has(course.id))
        .map((course) => this.toCardItem(course, student, null));
      return { items: await this.withStates(items, student.id), total: items.length };
    }

    // 定向可见性 + 筛选条件（课程数量有限，内存过滤保持口径一致）
    let visible = courses.filter((course) => matchesTargeting(course, student));
    if (filters.categoryId) {
      visible = visible.filter((course) => course.categoryId === filters.categoryId);
    }
    if (filters.form && ['ONLINE_RESOURCE', 'OFFLINE', 'LIVE'].includes(filters.form)) {
      visible = visible.filter((course) => course.form === (filters.form as CourseForm));
    }
    const keyword = filters.keyword?.trim();
    if (keyword) {
      visible = visible.filter(
        (course) =>
          course.title.includes(keyword) ||
          (course.instructor ?? '').includes(keyword) ||
          course.summary.includes(keyword),
      );
    }

    // 推荐置顶：定向命中本人的课程排前（「为你推荐」），其余按发布时间倒序
    const recommended = visible.filter((course) => isRecommendedFor(course, student));
    const others = visible.filter((course) => !isRecommendedFor(course, student));
    const ordered = [...recommended, ...others];

    // 报名计数（剩余名额展示）
    const enrollCounts = await this.countByType(
      ordered.map((course) => course.id),
      'ENROLL',
    );
    const items = ordered.map((course) =>
      this.toCardItem(course, student, enrollCounts.get(course.id) ?? 0),
    );
    return { items: await this.withStates(items, student.id), total: items.length };
  }

  /** 课程详情：记录浏览埋点（学生×课程唯一去重） */
  async getCourseDetail(userId: string, courseId: string): Promise<unknown> {
    const student = await this.requireStudent(userId);
    const course = await this.prisma.course.findUnique({
      where: { id: courseId },
      include: { category: { select: { id: true, name: true, enabled: true } } },
    });
    if (!course || course.status !== 'PUBLISHED' || !matchesTargeting(course, student)) {
      // 定向课程不在范围 → 与不存在同口径，不泄露课程信息
      throw new NotFoundException('课程不存在或未开放');
    }

    await this.recordInteraction(student.id, courseId, 'VIEW');

    const enrollCount = (await this.countByType([courseId], 'ENROLL')).get(courseId) ?? 0;
    const enrollment = computeEnrollmentState(course, enrollCount);
    const types = await this.prisma.courseInteraction.findMany({
      where: { studentId: student.id, courseId, type: { in: ['FAVORITE', 'ENROLL'] } },
      select: { type: true },
    });

    return {
      ...this.toCardItem(course, student, enrollCount),
      enrollment,
      favorited: types.some((row) => row.type === 'FAVORITE'),
      enrolled: types.some((row) => row.type === 'ENROLL'),
    };
  }

  // ---------------------------------------------------------------------------
  // 互动：收藏 / 报名 / 资源点击
  // ---------------------------------------------------------------------------

  /** 收藏（幂等：重复收藏不重复计数） */
  async favorite(userId: string, courseId: string): Promise<void> {
    const student = await this.requireStudent(userId);
    const course = await this.requireVisibleCourse(courseId, student);
    await this.recordInteraction(student.id, course.id, 'FAVORITE');
  }

  /** 取消收藏（删除埋点行） */
  async unfavorite(userId: string, courseId: string): Promise<void> {
    const student = await this.requireStudent(userId);
    await this.prisma.courseInteraction.deleteMany({
      where: { studentId: student.id, courseId, type: 'FAVORITE' },
    });
  }

  /** 报名：限额/截止校验；资源类课程不可报名 */
  async enroll(userId: string, courseId: string): Promise<void> {
    const student = await this.requireStudent(userId);
    const course = await this.requireVisibleCourse(courseId, student);

    const existing = await this.prisma.courseInteraction.findUnique({
      where: {
        studentId_courseId_type: {
          studentId: student.id,
          courseId: course.id,
          type: 'ENROLL',
        },
      },
    });
    if (existing) {
      throw new BadRequestException('已报名该课程');
    }

    const enrollCount = (await this.countByType([course.id], 'ENROLL')).get(course.id) ?? 0;
    const state = computeEnrollmentState(course, enrollCount);
    if (!state.isEnrollableCourse) {
      throw new BadRequestException('该课程为线上资源课程，无需报名，直接去学习');
    }
    if (!state.canEnroll) {
      throw new BadRequestException(state.reason ?? '当前不可报名');
    }

    await this.recordInteraction(student.id, course.id, 'ENROLL');
  }

  /** 取消报名（删除报名埋点，释放名额） */
  async cancelEnroll(userId: string, courseId: string): Promise<void> {
    const student = await this.requireStudent(userId);
    await this.prisma.courseInteraction.deleteMany({
      where: { studentId: student.id, courseId, type: 'ENROLL' },
    });
  }

  /** 资源点击埋点（外链跳转 / 附件下载） */
  async recordResourceClick(userId: string, courseId: string): Promise<void> {
    const student = await this.requireStudent(userId);
    const course = await this.requireVisibleCourse(courseId, student);
    await this.recordInteraction(student.id, course.id, 'RESOURCE_CLICK');
  }

  // ---------------------------------------------------------------------------
  // 兴趣标签
  // ---------------------------------------------------------------------------

  async getInterestTags(userId: string): Promise<unknown> {
    const student = await this.requireStudent(userId);
    const row = await this.prisma.studentInterestTag.findUnique({
      where: { studentId: student.id },
    });
    return { tags: row?.tags ?? [], updatedAt: row?.updatedAt ?? null };
  }

  /** 兴趣标签调整（多选，覆盖保存） */
  async updateInterestTags(userId: string, tags: string[]): Promise<unknown> {
    const student = await this.requireStudent(userId);
    const cleaned = [...new Set(tags.map((tag) => tag.trim()).filter(Boolean))].slice(0, 10);
    const row = await this.prisma.studentInterestTag.upsert({
      where: { studentId: student.id },
      create: { studentId: student.id, tags: cleaned },
      update: { tags: cleaned },
    });
    return { tags: row.tags, updatedAt: row.updatedAt };
  }

  // ---------------------------------------------------------------------------
  // 内部工具
  // ---------------------------------------------------------------------------

  private async requireVisibleCourse(courseId: string, student: StudentContext) {
    const course = await this.prisma.course.findUnique({ where: { id: courseId } });
    if (!course || course.status !== 'PUBLISHED' || !matchesTargeting(course, student)) {
      throw new NotFoundException('课程不存在或未开放');
    }
    return course;
  }

  /** 互动埋点落库（upsert：重复浏览/收藏不重复计数） */
  private async recordInteraction(
    studentId: string,
    courseId: string,
    type: InteractionType,
  ): Promise<void> {
    await this.prisma.courseInteraction.upsert({
      where: { studentId_courseId_type: { studentId, courseId, type } },
      create: { studentId, courseId, type },
      update: {},
    });
  }

  private async countByType(
    courseIds: string[],
    type: InteractionType,
  ): Promise<Map<string, number>> {
    if (!courseIds.length) return new Map();
    const grouped = await this.prisma.courseInteraction.groupBy({
      by: ['courseId'],
      where: { courseId: { in: courseIds }, type },
      _count: { _all: true },
    });
    return new Map(grouped.map((row) => [row.courseId, row._count._all]));
  }

  /** 为卡片附加本人收藏/报名状态 */
  private async withStates<T extends { id: string }>(items: T[], studentId: string) {
    if (!items.length) return items;
    const mine = await this.prisma.courseInteraction.findMany({
      where: {
        studentId,
        courseId: { in: items.map((item) => item.id) },
        type: { in: ['FAVORITE', 'ENROLL'] },
      },
      select: { courseId: true, type: true },
    });
    const favorited = new Set(mine.filter((row) => row.type === 'FAVORITE').map((r) => r.courseId));
    const enrolled = new Set(mine.filter((row) => row.type === 'ENROLL').map((r) => r.courseId));
    return items.map((item) => ({
      ...item,
      favorited: favorited.has(item.id),
      enrolled: enrolled.has(item.id),
    }));
  }

  private toCardItem(
    course: Prisma.CourseGetPayload<{
      include: { category: { select: { id: true; name: true; enabled: true } } };
    }>,
    student: StudentContext,
    enrollCount: number | null,
  ) {
    const enrollment = enrollCount === null ? null : computeEnrollmentState(course, enrollCount);
    return {
      id: course.id,
      title: course.title,
      categoryId: course.categoryId,
      categoryName: course.category.name,
      coverUrl: course.coverUrl,
      instructor: course.instructor,
      summary: course.summary,
      form: course.form,
      resourceType: course.resourceType,
      resourceLink: course.resourceLink,
      resourceName: course.resourceName,
      capacity: course.capacity,
      deadline: course.deadline,
      publishedAt: course.publishedAt,
      recommended: isRecommendedFor(course, student),
      enrollCount: enrollCount ?? undefined,
      remainingSeats:
        course.capacity !== null && enrollCount !== null
          ? Math.max(0, course.capacity - enrollCount)
          : undefined,
      enrollment,
    };
  }
}
