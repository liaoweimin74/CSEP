import { Injectable } from '@nestjs/common';
import type { TrainingStage } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  aggregateCategoryHeat,
  aggregateGradeCross,
  aggregateMonthlyTrend,
  computeReachRate,
} from './course-interest.util';
import type { BehaviorRow } from './course-interest.util';

/**
 * F13-04 兴趣统计看板（P49 兴趣统计页签，仅就业办管理员）：
 * - 口径：行为埋点（浏览/收藏/报名/资源点击）+ 显式兴趣标签，分别标注；
 * - 维度：学院 × 专业 × 年级 × 课程类型聚合；
 * - 输出：课程类型热度排名、月度趋势、年级×类型交叉表、定向课程触达率；
 * - 导出：Excel（SpreadsheetML，复用 F11 的 buildSpreadsheetXml）。
 */

export interface InterestStatsFilters {
  college?: string;
  major?: string;
  grade?: string;
}

const GRADE_ORDER: TrainingStage[] = [
  'BACHELOR_1',
  'BACHELOR_2',
  'BACHELOR_3',
  'BACHELOR_4',
  'MASTER_1',
  'MASTER_2',
  'MASTER_3',
  'DOCTORATE',
];

@Injectable()
export class CourseStatsService {
  constructor(private readonly prisma: PrismaService) {}

  /** 完整统计视图（可复算：所有数字来自行为行/标签行的独立计数） */
  async getInterestStats(filters: InterestStatsFilters): Promise<unknown> {
    const { students, collegeOf } = await this.loadStudents(filters);
    const studentIds = students.map((student) => student.id);

    const courses = await this.prisma.course.findMany({
      select: {
        id: true,
        title: true,
        categoryId: true,
        targetAll: true,
        targetColleges: true,
        targetMajors: true,
        targetGrades: true,
        category: { select: { id: true, name: true } },
      },
    });

    // 行为埋点（限定在筛选后的学生范围，保证「数值可复算」口径一致）
    const interactions = await this.prisma.courseInteraction.findMany({
      where: { studentId: { in: studentIds } },
      select: { courseId: true, studentId: true, type: true, createdAt: true },
    });
    const behaviors: BehaviorRow[] = interactions.map((row) => ({
      courseId: row.courseId,
      studentId: row.studentId,
      type: row.type,
      createdAt: row.createdAt,
    }));

    // 显式兴趣标签（筛选后的学生）
    const tagRows = await this.prisma.studentInterestTag.findMany({
      where: { studentId: { in: studentIds } },
      select: { tags: true },
    });

    // 课程类型热度（双口径分别计数）
    const heat = aggregateCategoryHeat(
      courses.map((course) => ({ id: course.id, categoryName: course.category.name })),
      (courseId) => {
        const course = courses.find((item) => item.id === courseId);
        return course ? { id: course.category.id, name: course.category.name } : null;
      },
      behaviors,
      tagRows,
    );

    // 年级 × 类型交叉表（行为埋点）
    const courseCategoryOf = (courseId: string) => {
      const course = courses.find((item) => item.id === courseId);
      return course ? course.category.id : null;
    };
    const gradeCross = aggregateGradeCross(
      behaviors,
      courseCategoryOf,
      (studentId) => {
        const student = students.find((item) => item.id === studentId);
        return student?.gradeStage ?? null;
      },
      GRADE_ORDER,
    );

    // 月度趋势（近 6 个月行为埋点）
    const monthlyTrend = aggregateMonthlyTrend(behaviors, 6);

    // 定向课程触达率：目标人群浏览占比（以筛选后的学生为基数）
    const viewersByCourse = new Map<string, Set<string>>();
    for (const row of behaviors) {
      if (row.type !== 'VIEW') continue;
      let viewers = viewersByCourse.get(row.courseId);
      if (!viewers) {
        viewers = new Set();
        viewersByCourse.set(row.courseId, viewers);
      }
      viewers.add(row.studentId);
    }
    const reachRates = courses
      .filter((course) => !course.targetAll)
      .map((course) =>
        computeReachRate(
          {
            id: course.id,
            title: course.title,
            targetAll: course.targetAll,
            targetColleges: course.targetColleges,
            targetMajors: course.targetMajors,
            targetGrades: course.targetGrades,
          },
          viewersByCourse.get(course.id) ?? new Set(),
          students.map((student) => ({
            id: student.id,
            major: student.major,
            gradeStage: student.gradeStage,
            college: collegeOf(student.major),
          })),
        ),
      )
      .sort((a, b) => b.rate - a.rate);

    return {
      filters,
      studentCount: students.length,
      categoryHeat: heat,
      gradeCross,
      monthlyTrend,
      reachRates,
      generatedAt: new Date().toISOString(),
    };
  }

  /** Excel 导出（SpreadsheetML .xls；数值与 getInterestStats 同一计算路径，保证导出一致） */
  async buildInterestStatsExport(
    filters: InterestStatsFilters,
  ): Promise<{ filename: string; contentType: string; buffer: Buffer }> {
    const stats = (await this.getInterestStats(filters)) as {
      studentCount: number;
      categoryHeat: Array<{
        categoryName: string;
        view: number;
        favorite: number;
        enroll: number;
        resourceClick: number;
        behaviorTotal: number;
        tagCount: number;
      }>;
      gradeCross: Array<{
        grade: TrainingStage;
        byCategory: Record<string, number>;
        total: number;
      }>;
      monthlyTrend: Array<{
        month: string;
        view: number;
        favorite: number;
        enroll: number;
        resourceClick: number;
      }>;
      reachRates: Array<{ title: string; targetSize: number; viewers: number; rate: number }>;
    };

    const GRADE_LABELS: Record<string, string> = {
      BACHELOR_1: '本科大一',
      BACHELOR_2: '本科大二',
      BACHELOR_3: '本科大三',
      BACHELOR_4: '本科大四',
      MASTER_1: '硕士研一',
      MASTER_2: '硕士研二',
      MASTER_3: '硕士研三',
      DOCTORATE: '博士',
    };
    const categoryNames = stats.categoryHeat.map((item) => item.categoryName);

    const { buildSpreadsheetXml } = await import('../analytics/analytics-spreadsheet.util');
    const xml = buildSpreadsheetXml([
      {
        name: '课程类型热度',
        headers: ['课程类型', '浏览', '收藏', '报名', '资源点击', '行为合计', '显式标签人数'],
        rows: stats.categoryHeat.map((item) => [
          item.categoryName,
          item.view,
          item.favorite,
          item.enroll,
          item.resourceClick,
          item.behaviorTotal,
          item.tagCount,
        ]),
      },
      {
        name: '年级×类型交叉',
        headers: ['年级', ...categoryNames, '合计'],
        rows: stats.gradeCross.map((row) => [
          GRADE_LABELS[row.grade] ?? row.grade,
          ...categoryNames.map((name) => row.byCategory[name] ?? 0),
          row.total,
        ]),
      },
      {
        name: '月度趋势',
        headers: ['月份', '浏览', '收藏', '报名', '资源点击'],
        rows: stats.monthlyTrend.map((row) => [
          row.month,
          row.view,
          row.favorite,
          row.enroll,
          row.resourceClick,
        ]),
      },
      {
        name: '定向课程触达率',
        headers: ['课程', '目标人群数', '浏览人数', '触达率'],
        rows: stats.reachRates.map((row) => [
          row.title,
          row.targetSize,
          row.viewers,
          row.targetSize ? `${Math.round(row.rate * 100)}%` : '-',
        ]),
      },
    ]);

    const date = new Date();
    const stamp = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`;
    return {
      filename: `课程兴趣统计_${stamp}.xls`,
      contentType: 'application/vnd.ms-excel',
      buffer: Buffer.from(xml, 'utf8'),
    };
  }

  /** 学生范围（学院/专业/年级筛选）+ 专业→学院映射 */
  private async loadStudents(filters: InterestStatsFilters) {
    const where = { user: { status: 'ACTIVE' as const } };
    const [students, collegeMaps] = await this.prisma.$transaction([
      this.prisma.student.findMany({
        where,
        select: { id: true, major: true, gradeStage: true },
      }),
      this.prisma.majorCollegeMap.findMany({ select: { major: true, college: true } }),
    ]);
    const collegeMap = new Map(collegeMaps.map((row) => [row.major, row.college]));
    const collegeOf = (major: string) => collegeMap.get(major) ?? null;

    const filtered = students.filter((student) => {
      if (filters.college && collegeOf(student.major) !== filters.college) return false;
      if (filters.major && student.major !== filters.major) return false;
      if (filters.grade && student.gradeStage !== filters.grade) return false;
      return true;
    });
    return { students: filtered, collegeOf };
  }
}
