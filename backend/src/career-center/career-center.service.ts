import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import type { TrainingStage } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { matchesTargeting } from '../course/course-interest.util';
import {
  CAREER_STAGE_DESCRIPTIONS,
  CAREER_STAGE_LABELS,
  STAGE_GUIDANCE,
  rankRecommendations,
  resolveCareerStage,
} from './career-center.util';
import type {
  CareerStage,
  RecommendationCourseInput,
  RecommendationContext,
  StageGuidance,
} from './career-center.util';

/**
 * F12-01 就业指导中心（P17）+ F12-02 课程/资料推荐：
 * - 聚合接口：培养阶段感知头部 + 阶段化指导文章/资料清单 + 已发布趋势报告入口（F11/F12-03）
 *   + 推荐课程（复用 F13 课程定向口径）；
 * - 推荐接口：按专业/学院/培养阶段/兴趣标签 + 平台热度规则打分排序（无 AI 依赖，结果可复算）。
 */

const RECOMMEND_DEFAULT_LIMIT = 6;
const RECOMMEND_MAX_LIMIT = 20;
const OVERVIEW_REPORT_COUNT = 5;

/** 学生定位上下文（学院由「专业→学院」字典回填；兴趣标签按需加载，不随上下文返回） */
export interface CareerStudentContext {
  id: string;
  major: string;
  gradeStage: TrainingStage;
  college: string | null;
  expectedJobDirection: string | null;
}

/** 推荐课程卡片（轻量展示字段，收藏/报名等完整交互在课程中心 P18 完成） */
export interface CareerCourseCard {
  id: string;
  title: string;
  categoryName: string;
  instructor: string | null;
  summary: string;
  form: string;
  resourceType: string;
  resourceLink: string | null;
  publishedAt: Date | null;
  /** 定向命中本人（与 F13-03「为你推荐」同口径） */
  recommended: boolean;
  score: number;
  /** 推荐理由（打分命中维度，按权重顺序） */
  reasons: string[];
}

export interface CareerCenterOverview {
  generatedAt: string;
  student: {
    major: string;
    college: string | null;
    gradeStage: TrainingStage;
    expectedJobDirection: string | null;
  };
  stage: { key: CareerStage; label: string; description: string };
  guidance: StageGuidance;
  /** 已发布趋势报告（最新若干条，详情入口在 P17b /student/trend-reports） */
  trendReports: Array<{
    id: string;
    title: string;
    graduationYear: number;
    version: number;
    publishedAt: Date | null;
  }>;
  recommendedCourses: CareerCourseCard[];
}

export interface CareerRecommendationList {
  generatedAt: string;
  total: number;
  items: CareerCourseCard[];
}

@Injectable()
export class CareerCenterService {
  constructor(private readonly prisma: PrismaService) {}

  /** 当前学生上下文（账号 ACTIVE + 学生档案存在；与 F13 课程中心同口径） */
  async requireStudent(userId: string): Promise<CareerStudentContext> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        status: true,
        student: { select: { id: true, major: true, gradeStage: true, expectedJobDirection: true } },
      },
    });
    if (!user || user.status !== 'ACTIVE' || !user.student) {
      throw new ForbiddenException('当前账号不能使用就业指导中心');
    }
    const college = await this.prisma.majorCollegeMap.findUnique({
      where: { major: user.student.major },
      select: { college: true },
    });
    return {
      id: user.student.id,
      major: user.student.major,
      gradeStage: user.student.gradeStage,
      expectedJobDirection: user.student.expectedJobDirection,
      college: college?.college ?? null,
    };
  }

  // ---------------------------------------------------------------------------
  // F12-01 就业指导中心聚合
  // ---------------------------------------------------------------------------

  async getOverview(userId: string): Promise<CareerCenterOverview> {
    const student = await this.requireStudent(userId);
    const stage = resolveCareerStage(student.gradeStage);

    const [interestTags, courses, reports] = await Promise.all([
      this.loadInterestTags(student.id),
      this.loadVisibleCourses(student),
      this.loadPublishedReports(),
    ]);
    const context: RecommendationContext = {
      major: student.major,
      college: student.college,
      gradeStage: student.gradeStage,
      interestTags,
    };

    return {
      generatedAt: new Date().toISOString(),
      student: {
        major: student.major,
        college: student.college,
        gradeStage: student.gradeStage,
        expectedJobDirection: student.expectedJobDirection,
      },
      stage: {
        key: stage,
        label: CAREER_STAGE_LABELS[stage],
        description: CAREER_STAGE_DESCRIPTIONS[stage],
      },
      guidance: STAGE_GUIDANCE[stage],
      trendReports: reports,
      recommendedCourses: this.toCards(
        rankRecommendations(courses, context).slice(0, RECOMMEND_DEFAULT_LIMIT),
        student,
      ),
    };
  }

  // ---------------------------------------------------------------------------
  // F12-02 课程/资料推荐（规则排序，无 AI）
  // ---------------------------------------------------------------------------

  async getRecommendations(userId: string, limit?: number): Promise<CareerRecommendationList> {
    const student = await this.requireStudent(userId);
    const take = Math.min(Math.max(limit ?? RECOMMEND_DEFAULT_LIMIT, 1), RECOMMEND_MAX_LIMIT);

    const [interestTags, courses] = await Promise.all([
      this.loadInterestTags(student.id),
      this.loadVisibleCourses(student),
    ]);
    const context: RecommendationContext = {
      major: student.major,
      college: student.college,
      gradeStage: student.gradeStage,
      interestTags,
    };

    const ranked = rankRecommendations(courses, context).slice(0, take);
    return {
      generatedAt: new Date().toISOString(),
      total: ranked.length,
      items: this.toCards(ranked, student),
    };
  }

  // ---------------------------------------------------------------------------
  // 内部工具
  // ---------------------------------------------------------------------------

  private async loadInterestTags(studentId: string): Promise<string[]> {
    const row = await this.prisma.studentInterestTag.findUnique({
      where: { studentId },
      select: { tags: true },
    });
    return row?.tags ?? [];
  }

  /** 已发布且定向命中本人的课程 + 收藏/报名热度计数（复用 F13 定向可见性口径） */
  private async loadVisibleCourses(
    student: CareerStudentContext,
  ): Promise<Array<RecommendationCourseInput & CareerCourseFields>> {
    const courses = await this.prisma.course.findMany({
      where: { status: 'PUBLISHED' },
      include: { category: { select: { id: true, name: true, enabled: true } } },
    });
    const visible = courses.filter((course) => matchesTargeting(course, student));
    if (!visible.length) return [];

    const interactions = await this.prisma.courseInteraction.groupBy({
      by: ['courseId', 'type'],
      where: {
        courseId: { in: visible.map((course) => course.id) },
        type: { in: ['FAVORITE', 'ENROLL'] },
      },
      _count: { _all: true },
    });
    const counts = new Map<string, { favorite: number; enroll: number }>();
    for (const row of interactions) {
      const item = counts.get(row.courseId) ?? { favorite: 0, enroll: 0 };
      if (row.type === 'FAVORITE') item.favorite += row._count._all;
      else item.enroll += row._count._all;
      counts.set(row.courseId, item);
    }

    return visible.map((course) => ({
      id: course.id,
      title: course.title,
      categoryName: course.category.name,
      instructor: course.instructor,
      summary: course.summary,
      form: course.form,
      resourceType: course.resourceType,
      resourceLink: course.resourceLink,
      publishedAt: course.publishedAt,
      targetAll: course.targetAll,
      targetColleges: course.targetColleges,
      targetMajors: course.targetMajors,
      targetGrades: course.targetGrades,
      favoriteCount: counts.get(course.id)?.favorite ?? 0,
      enrollCount: counts.get(course.id)?.enroll ?? 0,
    }));
  }

  /** 已发布趋势报告入口（仅聚合内容，与 F12-03 学生端列表口径一致） */
  private async loadPublishedReports() {
    return this.prisma.trendReport.findMany({
      where: { status: 'PUBLISHED' },
      orderBy: { publishedAt: 'desc' },
      take: OVERVIEW_REPORT_COUNT,
      select: {
        id: true,
        title: true,
        graduationYear: true,
        version: true,
        publishedAt: true,
      },
    });
  }

  private toCards(
    ranked: Array<{ course: RecommendationCourseInput & CareerCourseFields; score: number; reasons: string[] }>,
    student: CareerStudentContext,
  ): CareerCourseCard[] {
    return ranked.map(({ course, score, reasons }) => ({
      id: course.id,
      title: course.title,
      categoryName: course.categoryName,
      instructor: course.instructor,
      summary: course.summary,
      form: course.form,
      resourceType: course.resourceType,
      resourceLink: course.resourceLink,
      publishedAt: course.publishedAt,
      recommended: !course.targetAll && matchesTargeting(course, student),
      score,
      reasons,
    }));
  }
}

/** 推荐卡片需要透传的课程展示字段 */
interface CareerCourseFields {
  instructor: string | null;
  summary: string;
  form: string;
  resourceType: string;
  resourceLink: string | null;
}
