import type { CourseForm, CourseInteractionType, TrainingStage } from '@prisma/client';

/**
 * F13 课程可见性 / 报名状态 / 兴趣统计聚合（纯函数，供服务层与单元测试共用）。
 */

/** 学生定位上下文：学院由「专业→学院」字典回填（MajorCollegeMap），可空 */
export interface StudentProfileContext {
  major: string;
  gradeStage: TrainingStage;
  college: string | null;
}

/** 课程定向范围（courses 表定向字段子集） */
export interface CourseTargeting {
  targetAll: boolean;
  targetColleges: string[];
  targetMajors: string[];
  targetGrades: TrainingStage[];
}

/** 定向课程是否命中学生（学院/专业/年级任一命中即可见） */
export function matchesTargeting(course: CourseTargeting, student: StudentProfileContext): boolean {
  if (course.targetAll) return true;
  if (student.college && course.targetColleges.includes(student.college)) return true;
  if (course.targetMajors.includes(student.major)) return true;
  return course.targetGrades.includes(student.gradeStage);
}

/**
 * P18 推荐置顶口径：定向课程且学生命中定向范围（全体课程不算「为你推荐」）。
 */
export function isRecommendedFor(course: CourseTargeting, student: StudentProfileContext): boolean {
  return !course.targetAll && matchesTargeting(course, student);
}

export interface EnrollmentConfig {
  form: CourseForm;
  capacity: number | null;
  deadline: Date | null;
}

export interface EnrollmentState {
  /** 报名类课程（线下/直播） */
  isEnrollableCourse: boolean;
  /** 当前是否可报名 */
  canEnroll: boolean;
  /** 不可报名原因（用于前端置灰提示） */
  reason: string | null;
}

/**
 * F13-03 报名状态：线下/直播类课程校验名额与截止时间；资源类课程直接学习。
 * 报满/截止后不可报（前端置灰 + 服务端二次校验），已报名可取消释放名额。
 */
export function computeEnrollmentState(
  course: EnrollmentConfig,
  enrolledCount: number,
  now: Date = new Date(),
): EnrollmentState {
  const isEnrollableCourse = course.form !== 'ONLINE_RESOURCE';
  if (!isEnrollableCourse) {
    return { isEnrollableCourse, canEnroll: false, reason: '资源类课程无需报名，直接去学习' };
  }
  if (course.capacity !== null && enrolledCount >= course.capacity) {
    return { isEnrollableCourse, canEnroll: false, reason: '名额已报满' };
  }
  if (course.deadline && course.deadline.getTime() < now.getTime()) {
    return { isEnrollableCourse, canEnroll: false, reason: '已过报名截止时间' };
  }
  return { isEnrollableCourse, canEnroll: true, reason: null };
}

// ---------------------------------------------------------------------------
// F13-04 兴趣统计聚合（双口径：行为埋点 + 显式标签，分别标注）
// ---------------------------------------------------------------------------

export interface BehaviorRow {
  courseId: string;
  studentId: string;
  type: CourseInteractionType;
  createdAt: Date;
}

export interface CategoryBucket {
  categoryId: string;
  categoryName: string;
  view: number;
  favorite: number;
  enroll: number;
  resourceClick: number;
  /** 行为埋点合计（浏览+收藏+报名+资源点击，热度排名口径） */
  behaviorTotal: number;
  /** 显式兴趣标签选择人数（与行为埋点分别标注） */
  tagCount: number;
}

export function emptyBucket(categoryId: string, categoryName: string): CategoryBucket {
  return {
    categoryId,
    categoryName,
    view: 0,
    favorite: 0,
    enroll: 0,
    resourceClick: 0,
    behaviorTotal: 0,
    tagCount: 0,
  };
}

/**
 * 课程类型热度聚合：行为埋点按课程归类计数，显式标签按学生标签计数（两个口径独立累加）。
 */
export function aggregateCategoryHeat(
  courses: Array<{ id: string; categoryName: string }>,
  categoryIdOf: (courseId: string) => { id: string; name: string } | null,
  behaviors: BehaviorRow[],
  explicitTags: Array<{ tags: string[] }>,
): CategoryBucket[] {
  const buckets = new Map<string, CategoryBucket>();
  const ensure = (categoryId: string, categoryName: string): CategoryBucket => {
    let bucket = buckets.get(categoryId);
    if (!bucket) {
      bucket = emptyBucket(categoryId, categoryName);
      buckets.set(categoryId, bucket);
    }
    return bucket;
  };

  // 行为埋点口径：按课程所属分类归类
  const courseIdToCategory = new Map<string, { id: string; name: string }>();
  for (const course of courses) {
    const category = categoryIdOf(course.id) ?? { id: 'unknown', name: '未分类' };
    courseIdToCategory.set(course.id, category);
    ensure(category.id, category.name); // 预建全部分类桶（无行为也有 0 值行）
  }
  for (const row of behaviors) {
    const category = courseIdToCategory.get(row.courseId);
    if (!category) continue;
    const bucket = ensure(category.id, category.name);
    if (row.type === 'VIEW') bucket.view += 1;
    else if (row.type === 'FAVORITE') bucket.favorite += 1;
    else if (row.type === 'ENROLL') bucket.enroll += 1;
    else bucket.resourceClick += 1;
    bucket.behaviorTotal += 1;
  }

  // 显式标签口径：按分类名称匹配计数
  for (const item of explicitTags) {
    for (const tag of item.tags) {
      const bucket = [...buckets.values()].find((b) => b.categoryName === tag);
      if (bucket) {
        bucket.tagCount += 1;
      }
    }
  }

  return [...buckets.values()].sort((a, b) => b.behaviorTotal - a.behaviorTotal);
}

/**
 * 月度趋势（按月聚合行为埋点，近 N 个月，含 0 填充）。
 */
export function aggregateMonthlyTrend(
  behaviors: BehaviorRow[],
  months: number,
  now: Date = new Date(),
): Array<{ month: string; view: number; favorite: number; enroll: number; resourceClick: number }> {
  const keys: string[] = [];
  for (let i = months - 1; i >= 0; i -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    keys.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }
  const result = new Map(
    keys.map((key) => [key, { month: key, view: 0, favorite: 0, enroll: 0, resourceClick: 0 }]),
  );
  for (const row of behaviors) {
    const key = `${row.createdAt.getFullYear()}-${String(row.createdAt.getMonth() + 1).padStart(2, '0')}`;
    const item = result.get(key);
    if (!item) continue;
    if (row.type === 'VIEW') item.view += 1;
    else if (row.type === 'FAVORITE') item.favorite += 1;
    else if (row.type === 'ENROLL') item.enroll += 1;
    else item.resourceClick += 1;
  }
  return keys.map((key) => result.get(key)!);
}

/**
 * 年级 × 课程类型交叉表（行为埋点计数）。
 */
export function aggregateGradeCross(
  behaviors: BehaviorRow[],
  courseCategoryOf: (courseId: string) => string | null,
  studentGradeOf: (studentId: string) => TrainingStage | null,
  gradeOrder: TrainingStage[],
): Array<{ grade: TrainingStage; byCategory: Record<string, number>; total: number }> {
  const gradeIndex = new Map(gradeOrder.map((g, i) => [g, i]));
  const rows = gradeOrder.map((grade) => ({
    grade,
    byCategory: {} as Record<string, number>,
    total: 0,
  }));
  for (const row of behaviors) {
    const rowIndex = gradeIndex.get(studentGradeOf(row.studentId) ?? ('' as TrainingStage));
    if (rowIndex === undefined) continue;
    const category = courseCategoryOf(row.courseId);
    if (!category) continue;
    const item = rows[rowIndex];
    item.byCategory[category] = (item.byCategory[category] ?? 0) + 1;
    item.total += 1;
  }
  return rows;
}

/**
 * 定向课程触达率：目标人群浏览占比 = 命中定向的学生中浏览过该课程的人数 / 命中定向的学生总数。
 */
export function computeReachRate(
  course: CourseTargeting & { id: string; title: string },
  viewerIds: Set<string>,
  candidates: Array<StudentProfileContext & { id: string }>,
): { courseId: string; title: string; targetSize: number; viewers: number; rate: number } {
  const matched = candidates.filter((student) => matchesTargeting(course, student));
  const viewers = matched.filter((student) => viewerIds.has(student.id)).length;
  return {
    courseId: course.id,
    title: course.title,
    targetSize: matched.length,
    viewers,
    rate: matched.length ? Number((viewers / matched.length).toFixed(4)) : 0,
  };
}
