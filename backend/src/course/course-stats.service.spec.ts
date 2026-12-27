import { CourseStatsService } from './course-stats.service';
import type { TrainingStage } from '@prisma/client';

// PrismaService 用宽松对象 mock（与 analytics spec 同一手法）
type AnyDb = Record<string, any>;

function makeStudent(id: string, major: string, gradeStage: TrainingStage) {
  return { id, major, gradeStage };
}

function makePrisma(
  opts: {
    students?: Array<ReturnType<typeof makeStudent>>;
    courses?: Array<Record<string, unknown>>;
    interactions?: Array<{ studentId: string; courseId: string; type: string; createdAt: Date }>;
    tags?: Array<{ studentId: string; tags: string[] }>;
  } = {},
) {
  const students = opts.students ?? [
    makeStudent('s1', '计算机科学与技术', 'BACHELOR_3'),
    makeStudent('s2', '计算机科学与技术', 'BACHELOR_4'),
    makeStudent('s3', '英语', 'BACHELOR_1'),
  ];
  const courses = opts.courses ?? [
    {
      id: 'c-all',
      title: '公开课',
      categoryId: 'cat-1',
      targetAll: true,
      targetColleges: [],
      targetMajors: [],
      targetGrades: [],
      category: { id: 'cat-1', name: '行业认知' },
    },
    {
      id: 'c-targeted',
      title: '定向直播课',
      categoryId: 'cat-2',
      targetAll: false,
      targetColleges: ['计算机学院'],
      targetMajors: [],
      targetGrades: [],
      category: { id: 'cat-2', name: '求职技巧' },
    },
  ];
  return {
    student: { findMany: jest.fn().mockResolvedValue(students) },
    majorCollegeMap: {
      findMany: jest.fn().mockResolvedValue([
        { major: '计算机科学与技术', college: '计算机学院' },
        { major: '英语', college: '外国语学院' },
      ]),
    },
    course: { findMany: jest.fn().mockResolvedValue(courses) },
    courseInteraction: {
      findMany: jest
        .fn()
        .mockImplementation(({ where }) =>
          Promise.resolve(
            (opts.interactions ?? []).filter(
              (row) => !where?.studentId?.in || where.studentId.in.includes(row.studentId),
            ),
          ),
        ),
    },
    studentInterestTag: {
      findMany: jest.fn().mockResolvedValue(opts.tags ?? []),
    },
    $transaction: jest.fn().mockImplementation((args) => Promise.all(args)),
  } as unknown as AnyDb;
}

describe('F13-04 兴趣统计（CourseStatsService）', () => {
  const behaviors = [
    { studentId: 's1', courseId: 'c-all', type: 'VIEW', createdAt: new Date('2026-12-05') },
    { studentId: 's1', courseId: 'c-all', type: 'FAVORITE', createdAt: new Date('2026-12-06') },
    { studentId: 's2', courseId: 'c-targeted', type: 'VIEW', createdAt: new Date('2026-12-07') },
    { studentId: 's2', courseId: 'c-targeted', type: 'ENROLL', createdAt: new Date('2026-12-07') },
    { studentId: 's3', courseId: 'c-all', type: 'VIEW', createdAt: new Date('2026-11-20') },
  ];

  it('课程类型热度：行为埋点与显式标签双口径分别标注', async () => {
    const service = new CourseStatsService(
      makePrisma({
        interactions: behaviors,
        tags: [{ studentId: 's1', tags: ['求职技巧'] }],
      }) as never,
    );
    const stats = (await service.getInterestStats({})) as {
      studentCount: number;
      categoryHeat: Array<{
        categoryName: string;
        view: number;
        favorite: number;
        enroll: number;
        behaviorTotal: number;
        tagCount: number;
      }>;
      reachRates: Array<{ title: string; targetSize: number; viewers: number; rate: number }>;
    };

    expect(stats.studentCount).toBe(3);
    // 行为合计排序：行业认知 3 > 求职技巧 2
    expect(stats.categoryHeat[0].categoryName).toBe('行业认知');
    expect(stats.categoryHeat[0].behaviorTotal).toBe(3);
    expect(stats.categoryHeat[1].categoryName).toBe('求职技巧');
    expect(stats.categoryHeat[1].enroll).toBe(1);
    expect(stats.categoryHeat[1].view).toBe(1);
    // 显式标签单独计数
    expect(stats.categoryHeat[1].tagCount).toBe(1);
    expect(stats.categoryHeat[0].tagCount).toBe(0);
  });

  it('定向课程触达率：目标人群浏览占比（学院由专业字典回填）', async () => {
    const service = new CourseStatsService(makePrisma({ interactions: behaviors }) as never);
    const stats = (await service.getInterestStats({})) as {
      reachRates: Array<{ title: string; targetSize: number; viewers: number; rate: number }>;
    };
    const reach = stats.reachRates.find((item) => item.title === '定向直播课')!;
    expect(reach.targetSize).toBe(2); // s1/s2 计算机学院；s3 英语不命中
    expect(reach.viewers).toBe(1); // s2 浏览过
    expect(reach.rate).toBe(0.5);
  });

  it('筛选：学院维度过滤后仅统计命中学院的学生', async () => {
    const service = new CourseStatsService(makePrisma({ interactions: behaviors }) as never);
    const stats = (await service.getInterestStats({ college: '外国语学院' })) as {
      studentCount: number;
      categoryHeat: Array<{ behaviorTotal: number }>;
    };
    expect(stats.studentCount).toBe(1);
    // 英语学生 s3 仅浏览过全体课程
    expect(stats.categoryHeat.reduce((sum, item) => sum + item.behaviorTotal, 0)).toBe(1);
  });

  it('年级筛选传参生效', async () => {
    const service = new CourseStatsService(makePrisma({ interactions: behaviors }) as never);
    const stats = (await service.getInterestStats({ grade: 'BACHELOR_4' })) as {
      studentCount: number;
    };
    expect(stats.studentCount).toBe(1);
  });

  it('Excel 导出：生成 4 个工作表且数值与统计一致', async () => {
    const service = new CourseStatsService(
      makePrisma({
        interactions: behaviors,
        tags: [{ studentId: 's1', tags: ['求职技巧'] }],
      }) as never,
    );
    const file = await service.buildInterestStatsExport({});
    expect(file.filename).toContain('课程兴趣统计');
    const xml = file.buffer.toString('utf8');
    expect(xml).toContain('课程类型热度');
    expect(xml).toContain('年级×类型交叉');
    expect(xml).toContain('月度趋势');
    expect(xml).toContain('定向课程触达率');
    // 行业认知行为合计 3
    expect(xml).toContain('>3</Data>');
  });
});
