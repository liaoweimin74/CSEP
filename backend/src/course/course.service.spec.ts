import { BadRequestException, NotFoundException } from '@nestjs/common';
import { CourseService } from './course.service';
import type { CourseAuditService } from './course-audit.service';

// PrismaService 用宽松对象 mock（与 analytics spec 同一手法）
type AnyDb = Record<string, any>;

const actor = { id: 'admin-1', name: '就业办老师', role: 'EMPLOYMENT_ADMIN' };

const category = { id: 'cat-1', name: '求职技巧', enabled: true };

function makeCourse(overrides: Record<string, unknown> = {}) {
  return {
    id: 'course-1',
    title: '简历与面试技巧',
    categoryId: 'cat-1',
    coverUrl: null,
    instructor: '王老师',
    summary: '面向应届生的简历与面试技巧课',
    form: 'ONLINE_RESOURCE',
    resourceType: 'EXTERNAL_LINK',
    resourceLink: 'https://example.com/course',
    resourceName: null,
    targetAll: true,
    targetColleges: [],
    targetMajors: [],
    targetGrades: [],
    capacity: null,
    deadline: null,
    status: 'DRAFT',
    publishedAt: null,
    offlineAt: null,
    lastOperatedById: null,
    lastOperatedByName: null,
    lastOperatedAt: null,
    createdById: 'admin-1',
    createdByName: '就业办老师',
    createdAt: new Date('2026-12-01'),
    updatedAt: new Date('2026-12-01'),
    category,
    ...overrides,
  };
}

function makePrisma(opts: { courses?: Array<Record<string, unknown>> } = {}) {
  const courses = [...(opts.courses ?? [makeCourse()])];
  const categories = [category, { id: 'cat-2', name: '技能提升', enabled: true }];
  const auditLogs: Array<Record<string, unknown>> = [];
  return {
    course: {
      findUnique: jest
        .fn()
        .mockImplementation(({ where }) =>
          Promise.resolve(courses.find((course) => course.id === where?.id) ?? null),
        ),
      findMany: jest.fn().mockResolvedValue(courses),
      create: jest
        .fn()
        .mockImplementation(({ data }) =>
          Promise.resolve(makeCourse({ ...data, id: 'course-new' })),
        ),
      update: jest.fn().mockImplementation(({ where, data }) => {
        const course = courses.find((item) => item.id === where?.id);
        return Promise.resolve(makeCourse({ ...course, ...data }));
      }),
      delete: jest.fn(),
      count: jest.fn().mockResolvedValue(courses.length),
    },
    courseCategory: {
      findUnique: jest.fn().mockImplementation(({ where }) => {
        const found = categories.find((item) => item.id === where?.id || item.name === where?.name);
        return Promise.resolve(
          found ? { ...found, _count: { courses: found.id === 'cat-1' ? 1 : 0 } } : null,
        );
      }),
      findMany: jest
        .fn()
        .mockResolvedValue(
          categories.map((item) => ({ ...item, _count: { courses: item.id === 'cat-1' ? 1 : 0 } })),
        ),
      create: jest
        .fn()
        .mockImplementation(({ data }) =>
          Promise.resolve({ id: 'cat-new', ...data, createdAt: new Date() }),
        ),
      update: jest
        .fn()
        .mockImplementation(({ where, data }) =>
          Promise.resolve({ ...categories.find((item) => item.id === where?.id), ...data }),
        ),
      delete: jest.fn(),
    },
    courseInteraction: {
      groupBy: jest.fn().mockResolvedValue([
        { courseId: 'course-1', type: 'VIEW', _count: { _all: 12 } },
        { courseId: 'course-1', type: 'FAVORITE', _count: { _all: 5 } },
        { courseId: 'course-1', type: 'ENROLL', _count: { _all: 3 } },
        { courseId: 'course-1', type: 'RESOURCE_CLICK', _count: { _all: 7 } },
      ]),
    },
    $transaction: jest.fn().mockImplementation((args) => Promise.all(args)),
    _auditLogs: auditLogs,
  } as unknown as AnyDb;
}

function makeAudit(): CourseAuditService {
  return { record: jest.fn().mockResolvedValue(undefined) } as unknown as CourseAuditService;
}

function makeService(prisma: AnyDb = makePrisma(), audit = makeAudit()) {
  return { service: new CourseService(prisma as never, audit), audit, prisma };
}

describe('F13-01 课程发布管理（CourseService）', () => {
  it('createCourse：线上资源课程不配置报名；默认草稿并留痕', async () => {
    const { service, audit } = makeService();
    const course = (await service.createCourse(
      {
        title: '模拟面试工作坊',
        categoryId: 'cat-1',
        summary: '线下模拟面试实战',
        form: 'OFFLINE',
        resourceType: 'EXTERNAL_LINK',
        resourceLink: 'https://example.com/a',
        targetAll: false,
        targetColleges: ['计算机学院'],
        capacity: 40,
      } as never,
      actor,
    )) as Record<string, unknown>;

    expect(course.status).toBe('DRAFT');
    expect(course.capacity).toBe(40);
    expect(course.targetMajors).toEqual([]);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'course.create', targetType: 'course' }),
    );
  });

  it('createCourse：线上资源课程配置报名直接拒绝', async () => {
    const { service } = makeService();
    await expect(
      service.createCourse(
        {
          title: '简历课',
          categoryId: 'cat-1',
          summary: 'x',
          form: 'ONLINE_RESOURCE',
          resourceType: 'EXTERNAL_LINK',
          resourceLink: 'https://example.com',
          targetAll: true,
          capacity: 10,
        } as never,
        actor,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('createCourse：定向课程未选择任何范围拒绝（定向范围校验）', async () => {
    const { service } = makeService();
    await expect(
      service.createCourse(
        {
          title: '定向课',
          categoryId: 'cat-1',
          summary: 'x',
          form: 'ONLINE_RESOURCE',
          resourceType: 'EXTERNAL_LINK',
          resourceLink: 'https://example.com',
          targetAll: false,
        } as never,
        actor,
      ),
    ).rejects.toThrow('定向课程至少选择一个学院/专业/年级范围');
  });

  it('createCourse：分类不存在拒绝', async () => {
    const { service } = makeService();
    await expect(
      service.createCourse(
        {
          title: '课程',
          categoryId: 'cat-none',
          summary: 'x',
          form: 'ONLINE_RESOURCE',
          resourceType: 'EXTERNAL_LINK',
          resourceLink: 'https://example.com',
          targetAll: true,
        } as never,
        actor,
      ),
    ).rejects.toThrow('课程分类不存在');
  });

  it('changeStatus：发布与下架均留痕（上下架留痕）', async () => {
    const { service, audit } = makeService();
    const published = (await service.changeStatus('course-1', 'PUBLISH', null, actor)) as Record<
      string,
      unknown
    >;
    expect(published.status).toBe('PUBLISHED');
    expect(published.publishedAt).toBeTruthy();
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'course.publish' }),
    );

    const offline = (await service.changeStatus(
      'course-1',
      'OFFLINE',
      '内容过期',
      actor,
    )) as Record<string, unknown>;
    expect(offline.status).toBe('OFFLINE');
    expect(offline.offlineAt).toBeTruthy();
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'course.offline', reason: '内容过期' }),
    );
  });

  it('listCourses：返回互动计数（浏览/收藏/报名/资源点击）', async () => {
    const { service } = makeService();
    const result = (await service.listCourses({})) as {
      items: Array<{ id: string; counters: Record<string, number> }>;
    };
    expect(result.items[0].counters).toEqual({
      view: 12,
      favorite: 5,
      enroll: 3,
      resourceClick: 7,
    });
  });

  it('updateCourse：课程不存在抛 404', async () => {
    const { service } = makeService();
    await expect(service.updateCourse('no-such', { title: 'x' } as never, actor)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('deleteCourse：删除并留痕', async () => {
    const { service, prisma } = makeService();
    await service.deleteCourse('course-1', actor);
    expect(prisma.course.delete).toHaveBeenCalledWith({ where: { id: 'course-1' } });
  });
});

describe('F13-02 分类字典（CourseService）', () => {
  it('createCategory：重名拒绝', async () => {
    const { service } = makeService();
    await expect(service.createCategory({ name: '求职技巧' }, actor)).rejects.toThrow('已存在');
  });

  it('createCategory：成功创建并留痕', async () => {
    const { service, audit } = makeService();
    const category2 = (await service.createCategory(
      { name: '心理调适', enabled: true },
      actor,
    )) as Record<string, unknown>;
    expect(category2.name).toBe('心理调适');
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'course.category.create' }),
    );
  });

  it('deleteCategory：仍关联课程时拒绝（课程中心筛选与统计共用）', async () => {
    const { service } = makeService();
    await expect(service.deleteCategory('cat-1', actor)).rejects.toThrow('仍关联 1 门课程');
  });

  it('deleteCategory：无关联课程可删除并留痕', async () => {
    const { service, prisma } = makeService();
    await service.deleteCategory('cat-2', actor);
    expect(prisma.courseCategory.delete).toHaveBeenCalledWith({ where: { id: 'cat-2' } });
  });

  it('listCategories：返回关联课程数', async () => {
    const { service } = makeService();
    const result = (await service.listCategories()) as {
      items: Array<{ id: string; courseCount: number }>;
    };
    expect(result.items.find((item) => item.id === 'cat-1')?.courseCount).toBe(1);
  });

  it('updateCategory：启停', async () => {
    const { service } = makeService();
    const updated = (await service.updateCategory('cat-2', { enabled: false }, actor)) as Record<
      string,
      unknown
    >;
    expect(updated.enabled).toBe(false);
  });
});
