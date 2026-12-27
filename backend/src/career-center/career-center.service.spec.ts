import { ForbiddenException } from '@nestjs/common';
import { CareerCenterService } from './career-center.service';
import { RECOMMEND_SCORE_RULES } from './career-center.util';

// PrismaService 用宽松对象 mock（与 course spec 同一手法）
type AnyDb = Record<string, any>;

const student = {
  id: 'student-1',
  major: '计算机科学与技术',
  gradeStage: 'BACHELOR_3',
  expectedJobDirection: '后端开发',
};

const publishedCourses = [
  {
    id: 'course-tag',
    title: '数据分析实战',
    categoryId: 'cat-1',
    summary: '数据分析工具与实战案例',
    instructor: '王老师',
    form: 'ONLINE_RESOURCE',
    resourceType: 'EXTERNAL_LINK',
    resourceLink: 'https://example.com/a',
    targetAll: true,
    targetColleges: [],
    targetMajors: [],
    targetGrades: [],
    status: 'PUBLISHED',
    publishedAt: new Date('2026-12-20'),
    category: { id: 'cat-1', name: '数据分析', enabled: true },
  },
  {
    id: 'course-major',
    title: '大三面试实战（定向计算机专业）',
    categoryId: 'cat-2',
    summary: '线下面试实战',
    instructor: '李老师',
    form: 'OFFLINE',
    resourceType: 'EXTERNAL_LINK',
    resourceLink: 'https://example.com/b',
    targetAll: false,
    targetColleges: [],
    targetMajors: ['计算机科学与技术'],
    targetGrades: [],
    status: 'PUBLISHED',
    publishedAt: new Date('2026-12-01'),
    category: { id: 'cat-2', name: '求职技巧', enabled: true },
  },
  {
    id: 'course-other',
    title: '文科写作课（不命中定向）',
    categoryId: 'cat-3',
    summary: '面向文科专业的写作课',
    instructor: null,
    form: 'ONLINE_RESOURCE',
    resourceType: 'EXTERNAL_LINK',
    resourceLink: 'https://example.com/c',
    targetAll: false,
    targetColleges: [],
    targetMajors: ['汉语言文学'],
    targetGrades: [],
    status: 'PUBLISHED',
    publishedAt: new Date('2026-12-15'),
    category: { id: 'cat-3', name: '写作', enabled: true },
  },
  {
    id: 'course-draft',
    title: '草稿课程',
    categoryId: 'cat-1',
    summary: '未发布',
    instructor: null,
    form: 'ONLINE_RESOURCE',
    resourceType: 'EXTERNAL_LINK',
    resourceLink: null,
    targetAll: true,
    targetColleges: [],
    targetMajors: [],
    targetGrades: [],
    status: 'DRAFT',
    publishedAt: null,
    category: { id: 'cat-1', name: '数据分析', enabled: true },
  },
];

const publishedReports = [
  {
    id: 'report-1',
    title: '2025-2026 学年就业趋势报告',
    graduationYear: 2026,
    version: 2,
    publishedAt: new Date('2026-12-10'),
    status: 'PUBLISHED',
  },
];

function makePrisma(
  opts: {
    studentRecord?: Record<string, unknown> | null;
    courses?: Array<Record<string, unknown>>;
    interestTags?: Array<{ studentId: string; tags: string[] }>;
    interactions?: Array<{ courseId: string; type: string; _count: { _all: number } }>;
    reports?: Array<Record<string, unknown>>;
  } = {},
) {
  const tags = opts.interestTags ?? [];
  return {
    user: {
      findUnique: jest.fn().mockResolvedValue(
        opts.studentRecord === undefined
          ? { status: 'ACTIVE', student }
          : opts.studentRecord,
      ),
    },
    majorCollegeMap: {
      findUnique: jest.fn().mockResolvedValue({ major: student.major, college: '计算机学院' }),
    },
    studentInterestTag: {
      findUnique: jest
        .fn()
        .mockImplementation(({ where }) =>
          Promise.resolve(tags.find((row) => row.studentId === where?.studentId) ?? null),
        ),
    },
    course: {
      findMany: jest.fn().mockImplementation(({ where } = {}) =>
        Promise.resolve(
          (opts.courses ?? publishedCourses).filter(
            (course) => course.status === (where?.status ?? course.status),
          ),
        ),
      ),
    },
    courseInteraction: {
      groupBy: jest.fn().mockResolvedValue(opts.interactions ?? []),
    },
    trendReport: {
      findMany: jest.fn().mockResolvedValue(opts.reports ?? publishedReports),
    },
  } as unknown as AnyDb;
}

describe('CareerCenterService', () => {
  let service: CareerCenterService;

  const makeService = (prisma: AnyDb) =>
    new CareerCenterService(prisma as never);

  // ------------------------------------------------------------------
  // 学生上下文
  // ------------------------------------------------------------------

  describe('requireStudent', () => {
    it('账号 ACTIVE 且学生档案存在：返回带学院回填的上下文', async () => {
      const prisma = makePrisma();
      service = makeService(prisma);
      const context = await service.requireStudent('user-1');
      expect(context).toMatchObject({
        id: 'student-1',
        major: '计算机科学与技术',
        gradeStage: 'BACHELOR_3',
        college: '计算机学院',
        expectedJobDirection: '后端开发',
      });
    });

    it('账号不存在/非学生/未激活：抛 ForbiddenException', async () => {
      service = makeService(makePrisma({ studentRecord: null }));
      await expect(service.requireStudent('user-1')).rejects.toThrow(ForbiddenException);

      service = makeService(makePrisma({ studentRecord: { status: 'ACTIVE', student: null } }));
      await expect(service.requireStudent('user-1')).rejects.toThrow(ForbiddenException);

      service = makeService(makePrisma({ studentRecord: { status: 'SUSPENDED', student } }));
      await expect(service.requireStudent('user-1')).rejects.toThrow(ForbiddenException);
    });
  });

  // ------------------------------------------------------------------
  // F12-01 聚合
  // ------------------------------------------------------------------

  describe('getOverview', () => {
    it('大三学生返回准备期指导 + 可见课程推荐 + 已发布报告入口', async () => {
      const prisma = makePrisma({
        interestTags: [{ studentId: 'student-1', tags: ['数据分析'] }],
        interactions: [
          { courseId: 'course-tag', type: 'FAVORITE', _count: { _all: 3 } },
          { courseId: 'course-tag', type: 'ENROLL', _count: { _all: 2 } },
        ],
      });
      service = makeService(prisma);

      const overview = await service.getOverview('user-1');

      expect(overview.stage.key).toBe('PREPARE');
      expect(overview.stage.label).toBe('准备期');
      expect(overview.student.college).toBe('计算机学院');
      expect(overview.guidance.articles.length).toBeGreaterThan(0);
      expect(overview.guidance.resources.length).toBeGreaterThan(0);

      // 趋势报告入口（仅已发布）
      expect(overview.trendReports).toHaveLength(1);
      expect(overview.trendReports[0]).toMatchObject({ id: 'report-1', version: 2 });

      // 推荐：定向不命中的课程被过滤；标签命中课程按规则计分
      const ids = overview.recommendedCourses.map((item) => item.id);
      expect(ids).toEqual(['course-tag', 'course-major']);
      // course-tag：兴趣标签 30 + 热度 min(5,10)=5（「近 30 天发布」加分与时钟相关，不精确断言）
      expect(overview.recommendedCourses[0].score).toBeGreaterThanOrEqual(
        RECOMMEND_SCORE_RULES.TAG + 5,
      );
      expect(overview.recommendedCourses[0].reasons).toContain(
        '兴趣标签「数据分析」命中课程类型',
      );
      expect(overview.recommendedCourses[0].reasons.some((r) => r.includes('收藏/报名'))).toBe(
        true,
      );
      // course-major：专业定向命中
      expect(overview.recommendedCourses[1].reasons).toContain(
        '定向范围包含你的专业「计算机科学与技术」',
      );
    });

    it('低年级（研一）返回认知期指导', async () => {
      const prisma = makePrisma({
        studentRecord: { status: 'ACTIVE', student: { ...student, gradeStage: 'MASTER_1' } },
        courses: [],
        reports: [],
      });
      service = makeService(prisma);

      const overview = await service.getOverview('user-1');
      expect(overview.stage.key).toBe('COGNITION');
      expect(overview.recommendedCourses).toHaveLength(0);
      expect(overview.trendReports).toHaveLength(0);
    });
  });

  // ------------------------------------------------------------------
  // F12-02 推荐接口
  // ------------------------------------------------------------------

  describe('getRecommendations', () => {
    it('按规则排序并支持 limit 截断', async () => {
      const prisma = makePrisma({
        interestTags: [{ studentId: 'student-1', tags: ['数据分析'] }],
      });
      service = makeService(prisma);

      const result = await service.getRecommendations('user-1', 1);
      expect(result.total).toBe(1);
      expect(result.items[0].id).toBe('course-tag');
    });

    it('limit 越界时收敛到 1~20', async () => {
      const prisma = makePrisma();
      service = makeService(prisma);

      const zero = await service.getRecommendations('user-1', 0);
      expect(zero.total).toBeLessThanOrEqual(1);
      const big = await service.getRecommendations('user-1', 999);
      expect(big.total).toBe(2);
    });

    it('无兴趣标签时仍按定向/热度给出推荐', async () => {
      const prisma = makePrisma();
      service = makeService(prisma);

      const result = await service.getRecommendations('user-1');
      expect(result.items.map((item) => item.id)).toEqual(['course-major', 'course-tag']);
      expect(result.items[0].reasons).toContain('定向范围包含你的专业「计算机科学与技术」');
    });
  });
});
