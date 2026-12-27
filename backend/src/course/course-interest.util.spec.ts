import type { TrainingStage } from '@prisma/client';
import {
  aggregateCategoryHeat,
  aggregateGradeCross,
  aggregateMonthlyTrend,
  computeEnrollmentState,
  computeReachRate,
  emptyBucket,
  isRecommendedFor,
  matchesTargeting,
} from './course-interest.util';
import type { BehaviorRow } from './course-interest.util';

const student = {
  major: '计算机科学与技术',
  gradeStage: 'BACHELOR_3' as TrainingStage,
  college: '计算机学院',
};

const targetedCourse = {
  targetAll: false,
  targetColleges: ['计算机学院'],
  targetMajors: ['软件工程'],
  targetGrades: ['BACHELOR_4'] as TrainingStage[],
};

describe('F13 课程定向可见性（matchesTargeting / isRecommendedFor）', () => {
  it('全体课程对所有学生可见且不构成推荐', () => {
    const course = { targetAll: true, targetColleges: [], targetMajors: [], targetGrades: [] };
    expect(matchesTargeting(course, student)).toBe(true);
    expect(isRecommendedFor(course, student)).toBe(false);
  });

  it('定向课程按学院/专业/年级任一命中即可见', () => {
    // 学院命中
    expect(matchesTargeting(targetedCourse, student)).toBe(true);
    // 专业命中
    expect(
      matchesTargeting(
        { ...targetedCourse, targetColleges: ['外国语学院'] },
        {
          ...student,
          major: '软件工程',
          college: null,
        },
      ),
    ).toBe(true);
    // 年级命中
    expect(
      matchesTargeting(
        { ...targetedCourse, targetColleges: [], targetMajors: [] },
        {
          ...student,
          gradeStage: 'BACHELOR_4',
        },
      ),
    ).toBe(true);
  });

  it('定向课程未命中任何范围则不可见（异常边界：定向课程不可见）', () => {
    const other = {
      ...student,
      major: '英语',
      college: '外国语学院',
      gradeStage: 'MASTER_1' as TrainingStage,
    };
    expect(matchesTargeting(targetedCourse, other)).toBe(false);
    expect(isRecommendedFor(targetedCourse, other)).toBe(false);
  });

  it('定向命中本人的课程构成「为你推荐」置顶', () => {
    expect(isRecommendedFor(targetedCourse, student)).toBe(true);
  });
});

describe('F13 报名状态（computeEnrollmentState）', () => {
  it('资源类课程无需报名，直接去学习', () => {
    const state = computeEnrollmentState(
      { form: 'ONLINE_RESOURCE', capacity: 50, deadline: null },
      10,
    );
    expect(state.isEnrollableCourse).toBe(false);
    expect(state.canEnroll).toBe(false);
    expect(state.reason).toContain('无需报名');
  });

  it('线下/直播课程：未满且未截止可报名', () => {
    const state = computeEnrollmentState(
      { form: 'OFFLINE', capacity: 30, deadline: new Date('2027-01-01') },
      10,
    );
    expect(state.isEnrollableCourse).toBe(true);
    expect(state.canEnroll).toBe(true);
    expect(state.reason).toBeNull();
  });

  it('报满后不可报名', () => {
    const state = computeEnrollmentState({ form: 'LIVE', capacity: 30, deadline: null }, 30);
    expect(state.canEnroll).toBe(false);
    expect(state.reason).toBe('名额已报满');
  });

  it('过截止时间后不可报名（异常边界：课程报满/截止）', () => {
    const state = computeEnrollmentState(
      { form: 'OFFLINE', capacity: 30, deadline: new Date('2020-01-01') },
      1,
      new Date('2026-12-27'),
    );
    expect(state.canEnroll).toBe(false);
    expect(state.reason).toBe('已过报名截止时间');
  });
});

describe('F13 兴趣统计聚合（双口径分别标注）', () => {
  const courses = [
    { id: 'c1', categoryName: '求职技巧' },
    { id: 'c2', categoryName: '技能提升' },
  ];
  const categoryOf = (courseId: string) => {
    const course = courses.find((item) => item.id === courseId);
    return course ? { id: course.categoryName, name: course.categoryName } : null;
  };

  function behavior(courseId: string, type: BehaviorRow['type']): BehaviorRow {
    return { courseId, type, createdAt: new Date('2026-12-01T00:00:00Z'), studentId: 's1' };
  }

  it('行为埋点按课程类型归类计数', () => {
    const buckets = aggregateCategoryHeat(
      courses,
      categoryOf,
      [
        behavior('c1', 'VIEW'),
        behavior('c1', 'FAVORITE'),
        behavior('c2', 'VIEW'),
        behavior('c2', 'ENROLL'),
      ],
      [],
    );
    expect(buckets).toHaveLength(2);
    const skill = buckets.find((bucket) => bucket.categoryName === '技能提升')!;
    expect(skill.view).toBe(1);
    expect(skill.enroll).toBe(1);
    expect(skill.behaviorTotal).toBe(2);
  });

  it('显式标签与行为埋点分别计数，热度排名按行为合计降序', () => {
    const buckets = aggregateCategoryHeat(
      courses,
      categoryOf,
      [behavior('c1', 'VIEW'), behavior('c1', 'VIEW')],
      [{ tags: ['技能提升'] }, { tags: ['求职技巧', '技能提升'] }],
    );
    const top = buckets[0];
    expect(top.categoryName).toBe('求职技巧');
    expect(top.behaviorTotal).toBe(2);
    const skill = buckets.find((bucket) => bucket.categoryName === '技能提升')!;
    expect(skill.tagCount).toBe(2);
    expect(skill.behaviorTotal).toBe(0);
  });

  it('emptyBucket 生成零值桶', () => {
    expect(emptyBucket('cat-1', '简历面试')).toMatchObject({
      categoryId: 'cat-1',
      categoryName: '简历面试',
      behaviorTotal: 0,
      tagCount: 0,
    });
  });
});

describe('F13 月度趋势与年级交叉', () => {
  it('月度趋势近 N 个月含 0 填充并按月归类', () => {
    const now = new Date('2026-12-15T00:00:00Z');
    const trend = aggregateMonthlyTrend(
      [
        {
          courseId: 'c1',
          studentId: 's1',
          type: 'VIEW',
          createdAt: new Date('2026-12-02T00:00:00Z'),
        },
        {
          courseId: 'c1',
          studentId: 's1',
          type: 'ENROLL',
          createdAt: new Date('2026-11-20T00:00:00Z'),
        },
        {
          courseId: 'c1',
          studentId: 's1',
          type: 'VIEW',
          createdAt: new Date('2026-06-01T00:00:00Z'),
        },
      ],
      3,
      now,
    );
    expect(trend.map((item) => item.month)).toEqual(['2026-10', '2026-11', '2026-12']);
    expect(trend[0].view).toBe(0);
    expect(trend[1].enroll).toBe(1);
    expect(trend[2].view).toBe(1);
  });

  it('年级 × 类型交叉表按行为埋点计数', () => {
    const rows = aggregateGradeCross(
      [
        { courseId: 'c1', studentId: 's1', type: 'VIEW', createdAt: new Date() },
        { courseId: 'c2', studentId: 's2', type: 'FAVORITE', createdAt: new Date() },
        { courseId: 'c1', studentId: 's9', type: 'VIEW', createdAt: new Date() },
      ],
      (courseId) => (courseId === 'c1' ? '求职技巧' : '技能提升'),
      (studentId) => (studentId === 's1' ? 'BACHELOR_3' : studentId === 's2' ? 'BACHELOR_4' : null),
      ['BACHELOR_3', 'BACHELOR_4'],
    );
    expect(rows[0].byCategory['求职技巧']).toBe(1);
    expect(rows[0].total).toBe(1);
    expect(rows[1].byCategory['技能提升']).toBe(1);
    expect(rows[1].total).toBe(1);
  });
});

describe('F13 定向课程触达率', () => {
  it('触达率 = 命中定向学生中浏览过的人数 / 命中定向学生总数', () => {
    const course = {
      id: 'c1',
      title: '面试技巧直播',
      targetAll: false,
      targetColleges: ['计算机学院'],
      targetMajors: [],
      targetGrades: [],
    };
    const result = computeReachRate(course, new Set(['s1']), [
      { id: 's1', ...student },
      { id: 's2', ...student },
      { id: 's3', major: '英语', gradeStage: 'BACHELOR_1', college: '外国语学院' },
    ]);
    expect(result.targetSize).toBe(2);
    expect(result.viewers).toBe(1);
    expect(result.rate).toBe(0.5);
  });

  it('目标人群为空时触达率为 0（不产生 NaN）', () => {
    const result = computeReachRate(
      {
        id: 'c1',
        title: 'x',
        targetAll: false,
        targetColleges: ['不存在'],
        targetMajors: [],
        targetGrades: [],
      },
      new Set(['s1']),
      [{ id: 's1', ...student }],
    );
    expect(result.targetSize).toBe(0);
    expect(result.rate).toBe(0);
  });
});
