import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { CourseStudentService } from './course-student.service';

// PrismaService 用宽松对象 mock（与 analytics spec 同一手法）
type AnyDb = Record<string, any>;

const student = { id: 'student-1', major: '计算机科学与技术', gradeStage: 'BACHELOR_3' };

const allCourse = {
  id: 'course-all',
  title: '行业认知公开课',
  categoryId: 'cat-1',
  summary: '面向全体的行业认知课程',
  form: 'ONLINE_RESOURCE',
  resourceType: 'EXTERNAL_LINK',
  resourceLink: 'https://example.com/a',
  resourceName: null,
  targetAll: true,
  targetColleges: [],
  targetMajors: [],
  targetGrades: [],
  capacity: null,
  deadline: null,
  status: 'PUBLISHED',
  publishedAt: new Date('2026-12-01'),
  category: { id: 'cat-1', name: '行业认知', enabled: true },
};

const targetedCourse = {
  id: 'course-targeted',
  title: '大三面试实战（定向计算机学院）',
  categoryId: 'cat-2',
  summary: '线下面试实战',
  form: 'OFFLINE',
  resourceType: 'EXTERNAL_LINK',
  resourceLink: 'https://example.com/b',
  resourceName: null,
  targetAll: false,
  targetColleges: ['计算机学院'],
  targetMajors: [],
  targetGrades: [],
  capacity: 2,
  deadline: new Date('2027-06-30'),
  status: 'PUBLISHED',
  publishedAt: new Date('2026-12-02'),
  category: { id: 'cat-2', name: '求职技巧', enabled: true },
};

const fullCourse = {
  ...targetedCourse,
  id: 'course-full',
  title: '直播简历门诊（已满）',
  form: 'LIVE',
  capacity: 1,
  status: 'PUBLISHED',
};

const draftCourse = { ...allCourse, id: 'course-draft', status: 'DRAFT' };

function makePrisma(
  opts: {
    courses?: Array<Record<string, unknown>>;
    interactions?: Array<{ studentId: string; courseId: string; type: string }>;
    interestTags?: Array<{ studentId: string; tags: string[] }>;
  } = {},
) {
  const courses = opts.courses ?? [allCourse, targetedCourse, fullCourse, draftCourse];
  const interactions = [...(opts.interactions ?? [])];
  const tags = opts.interestTags ?? [];
  return {
    user: {
      findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE', student }),
    },
    majorCollegeMap: {
      findUnique: jest.fn().mockResolvedValue({ major: student.major, college: '计算机学院' }),
    },
    course: {
      findUnique: jest
        .fn()
        .mockImplementation(({ where }) =>
          Promise.resolve(courses.find((course) => course.id === where?.id) ?? null),
        ),
      findMany: jest
        .fn()
        .mockResolvedValue(courses.filter((course) => course.status === 'PUBLISHED')),
    },
    courseInteraction: {
      findUnique: jest.fn().mockImplementation(({ where }) => {
        const key = where?.studentId_courseId_type;
        return Promise.resolve(
          interactions.find(
            (row) =>
              row.studentId === key?.studentId &&
              row.courseId === key?.courseId &&
              row.type === key?.type,
          ) ?? null,
        );
      }),
      findMany: jest
        .fn()
        .mockImplementation(({ where }) =>
          Promise.resolve(interactions.filter((row) => row.studentId === where?.studentId)),
        ),
      upsert: jest.fn().mockImplementation(({ where, create }) => {
        const key = where.studentId_courseId_type;
        const found = interactions.find(
          (row) =>
            row.studentId === key.studentId &&
            row.courseId === key.courseId &&
            row.type === key.type,
        );
        if (found) return Promise.resolve(found);
        interactions.push({ ...create, createdAt: new Date() });
        return Promise.resolve(interactions[interactions.length - 1]);
      }),
      deleteMany: jest.fn().mockImplementation(({ where }) => {
        let removed = 0;
        for (let i = interactions.length - 1; i >= 0; i -= 1) {
          const row = interactions[i];
          if (
            row.studentId === where?.studentId &&
            row.courseId === where?.courseId &&
            row.type === where?.type
          ) {
            interactions.splice(i, 1);
            removed += 1;
          }
        }
        return Promise.resolve({ count: removed });
      }),
      groupBy: jest.fn().mockImplementation(({ where }) => {
        const rows = interactions.filter(
          (row) =>
            row.courseId &&
            (!where?.courseId?.in || where.courseId.in.includes(row.courseId)) &&
            row.type === where?.type,
        );
        const counts = new Map<string, number>();
        for (const row of rows) counts.set(row.courseId, (counts.get(row.courseId) ?? 0) + 1);
        return Promise.resolve(
          [...counts.entries()].map(([courseId, n]) => ({ courseId, _count: { _all: n } })),
        );
      }),
    },
    studentInterestTag: {
      findUnique: jest.fn().mockResolvedValue(tags[0] ?? null),
      upsert: jest.fn().mockImplementation(({ where, create, update }) => {
        const found = tags.find((row) => row.studentId === where?.studentId);
        if (found) {
          Object.assign(found, update);
          return Promise.resolve(found);
        }
        const row = { ...create };
        tags.push(row);
        return Promise.resolve(row);
      }),
    },
    _interactions: interactions,
    _tags: tags,
  } as unknown as AnyDb;
}

function makeService(prisma: AnyDb) {
  return new CourseStudentService(prisma as never);
}

describe('F13-03 学生课程中心（CourseStudentService）', () => {
  it('requireStudent：非 ACTIVE 账号拒绝', async () => {
    const prisma = makePrisma();
    (prisma.user.findUnique as jest.Mock).mockResolvedValue({ status: 'LOCKED', student });
    const service = makeService(prisma);
    await expect(service.requireStudent('user-1')).rejects.toThrow(ForbiddenException);
  });

  it('listCourses：定向可见性过滤（学生只见全体 + 定向给自己的课程）', async () => {
    const service = makeService(makePrisma());
    const result = (await service.listCourses('user-1', {})) as {
      items: Array<{ id: string; recommended: boolean }>;
    };
    const ids = result.items.map((item) => item.id);
    expect(ids).toContain('course-all');
    expect(ids).toContain('course-targeted');
    expect(ids).not.toContain('course-draft');
    // 定向命中本人的课程排在前面（推荐置顶）
    expect(ids.indexOf('course-targeted')).toBeLessThan(ids.indexOf('course-all'));
    expect(result.items.find((item) => item.id === 'course-targeted')?.recommended).toBe(true);
    expect(result.items.find((item) => item.id === 'course-all')?.recommended).toBe(false);
  });

  it('listCourses：未命中定向范围的学生看不到定向课程', async () => {
    const prisma = makePrisma();
    (prisma.majorCollegeMap.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.user.findUnique as jest.Mock).mockResolvedValue({
      status: 'ACTIVE',
      student: { ...student, major: '英语', gradeStage: 'MASTER_1' },
    });
    const service = makeService(prisma);
    const result = (await service.listCourses('user-1', {})) as {
      items: Array<{ id: string }>;
    };
    expect(result.items.map((item) => item.id)).toEqual(['course-all']);
  });

  it('listCourses：报名类课程展示剩余名额', async () => {
    const service = makeService(
      makePrisma({
        interactions: [{ studentId: 'student-1', courseId: 'course-full', type: 'ENROLL' }],
      }),
    );
    const result = (await service.listCourses('user-1', {})) as {
      items: Array<{ id: string; remainingSeats?: number; enrollment?: Record<string, unknown> }>;
    };
    const full = result.items.find((item) => item.id === 'course-full')!;
    expect(full.remainingSeats).toBe(0);
    expect(full.enrollment!.canEnroll).toBe(false);
    const targeted = result.items.find((item) => item.id === 'course-targeted')!;
    expect(targeted.remainingSeats).toBe(2);
  });

  it('getCourseDetail：记录浏览埋点且详情含收藏/报名状态', async () => {
    const prisma = makePrisma();
    const service = makeService(prisma);
    const detail = (await service.getCourseDetail('user-1', 'course-targeted')) as Record<
      string,
      unknown
    >;
    expect(detail.id).toBe('course-targeted');
    expect(detail.favorited).toBe(false);
    expect(detail.enrolled).toBe(false);
    expect(prisma._interactions).toContainEqual(
      expect.objectContaining({
        studentId: 'student-1',
        courseId: 'course-targeted',
        type: 'VIEW',
      }),
    );
  });

  it('getCourseDetail：定向范围外的课程返回 404（不泄露课程信息）', async () => {
    const prisma = makePrisma();
    (prisma.majorCollegeMap.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.user.findUnique as jest.Mock).mockResolvedValue({
      status: 'ACTIVE',
      student: { ...student, major: '英语', gradeStage: 'MASTER_1' },
    });
    const service = makeService(prisma);
    await expect(service.getCourseDetail('user-1', 'course-targeted')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('favorite / unfavorite：收藏埋点唯一，取消即删除', async () => {
    const prisma = makePrisma();
    const service = makeService(prisma);
    await service.favorite('user-1', 'course-all');
    await service.favorite('user-1', 'course-all');
    const favoriteRows = prisma._interactions.filter(
      (row: { type: string }) => row.type === 'FAVORITE',
    );
    expect(favoriteRows).toHaveLength(1);

    await service.unfavorite('user-1', 'course-all');
    expect(
      prisma._interactions.filter((row: { type: string }) => row.type === 'FAVORITE'),
    ).toHaveLength(0);
  });

  it('enroll：报名埋点落库（限额/截止校验通过）', async () => {
    const prisma = makePrisma();
    const service = makeService(prisma);
    await service.enroll('user-1', 'course-targeted');
    expect(prisma._interactions).toContainEqual(
      expect.objectContaining({ courseId: 'course-targeted', type: 'ENROLL' }),
    );
  });

  it('enroll：重复报名拒绝', async () => {
    const service = makeService(
      makePrisma({
        interactions: [{ studentId: 'student-1', courseId: 'course-targeted', type: 'ENROLL' }],
      }),
    );
    await expect(service.enroll('user-1', 'course-targeted')).rejects.toThrow('已报名该课程');
  });

  it('enroll：报满后拒绝并提示释放名额口径（可取消报名释放名额）', async () => {
    const service = makeService(
      makePrisma({
        interactions: [{ studentId: 'student-2', courseId: 'course-full', type: 'ENROLL' }],
      }),
    );
    await expect(service.enroll('user-1', 'course-full')).rejects.toThrow('名额已报满');
  });

  it('enroll：资源类课程拒绝报名', async () => {
    const service = makeService(makePrisma());
    await expect(service.enroll('user-1', 'course-all')).rejects.toThrow('无需报名');
  });

  it('cancelEnroll：删除报名埋点释放名额', async () => {
    const prisma = makePrisma({
      interactions: [{ studentId: 'student-1', courseId: 'course-targeted', type: 'ENROLL' }],
    });
    const service = makeService(prisma);
    await service.cancelEnroll('user-1', 'course-targeted');
    expect(
      prisma._interactions.filter((row: { type: string }) => row.type === 'ENROLL'),
    ).toHaveLength(0);
    // 释放后可再次报名
    await service.enroll('user-1', 'course-targeted');
    expect(
      prisma._interactions.filter((row: { type: string }) => row.type === 'ENROLL'),
    ).toHaveLength(1);
  });

  it('recordResourceClick：资源点击埋点落库', async () => {
    const prisma = makePrisma();
    const service = makeService(prisma);
    await service.recordResourceClick('user-1', 'course-all');
    expect(prisma._interactions).toContainEqual(
      expect.objectContaining({ courseId: 'course-all', type: 'RESOURCE_CLICK' }),
    );
  });

  it('兴趣标签：读取默认空 + 调整覆盖保存（多选、去重、上限 10）', async () => {
    const prisma = makePrisma();
    const service = makeService(prisma);
    const before = (await service.getInterestTags('user-1')) as { tags: string[] };
    expect(before.tags).toEqual([]);

    const after = (await service.updateInterestTags('user-1', [
      '求职技巧',
      '技能提升',
      '求职技巧',
      '  ',
    ])) as { tags: string[] };
    expect(after.tags).toEqual(['求职技巧', '技能提升']);
    expect(prisma._tags).toHaveLength(1);
  });
});
