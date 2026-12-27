import { ROLES_KEY } from '../auth/constants';
import { CourseService } from './course.service';
import { CourseStudentController } from './course-student.controller';
import { CourseStudentService } from './course-student.service';

/**
 * F13-03 学生课程中心控制器测试：
 * 重点覆盖 P18 课程中心分类权限修复——新增 GET /courses/categories
 * （全部登录角色可用，复用 CourseService.listCategories 与后台同一数据口径）。
 */

function makeController(courseService: Partial<CourseService>) {
  const courseStudentService = { getInterestTags: jest.fn() } as unknown as CourseStudentService;
  return new CourseStudentController(
    courseStudentService,
    courseService as CourseService,
  );
}

describe('F13-03 学生课程中心（CourseStudentController）', () => {
  it('listCategories：复用 CourseService.listCategories（与 /admin/courses/categories/list 同一数据口径）', async () => {
    const listCategories = jest.fn().mockResolvedValue({
      items: [
        { id: 'cat-1', name: '求职技能', description: null, enabled: true, courseCount: 3 },
        { id: 'cat-2', name: '行业认知', description: '了解行业', enabled: false, courseCount: 1 },
      ],
    });
    const controller = makeController({ listCategories });

    const result = (await controller.listCategories()) as {
      items: Array<{ id: string; courseCount: number }>;
    };

    expect(listCategories).toHaveBeenCalledTimes(1);
    expect(result.items).toHaveLength(2);
    expect(result.items[0]).toMatchObject({ id: 'cat-1', courseCount: 3 });
    expect(result.items[1]).toMatchObject({ id: 'cat-2', enabled: false });
  });

  it('listCategories：方法级 @Roles 覆盖类级 STUDENT，全部登录角色可访问', () => {
    const controller = makeController({});
    const requiredRoles = Reflect.getMetadata(
      ROLES_KEY,
      CourseStudentController.prototype.listCategories,
    ) as string[];
    expect(requiredRoles).toEqual(
      expect.arrayContaining(['STUDENT', 'ENTERPRISE', 'EMPLOYMENT_ADMIN', 'SYSTEM_ADMIN']),
    );
    expect(controller).toBeDefined();
  });
});
