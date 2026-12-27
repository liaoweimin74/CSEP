# fix-student-course-categories 实现说明

## 问题

学生身份打开课程中心（P18，`frontend/src/pages/student-courses/StudentCoursesPage.tsx`）报
「无权访问：需要角色 EMPLOYMENT_ADMIN」。根因：该页 `loadMeta` 调用
`fetchCourseCategories()`（`frontend/src/api/course.ts`），请求的是管理端接口
`GET /admin/courses/categories/list`（`backend/src/course/course-admin.controller.ts`，
类级 `@Roles('EMPLOYMENT_ADMIN')`），学生被 `JwtRolesGuard` 拦截。

## 修复方案

### ① 后端：学生端新增只读分类接口

`backend/src/course/course-student.controller.ts` 新增
`GET /courses/categories`（`CourseStudentController`，`/api/courses` 前缀）：

- 方法级 `@Roles('STUDENT', 'ENTERPRISE', 'EMPLOYMENT_ADMIN', 'SYSTEM_ADMIN')` 覆盖类级
  `@Roles('STUDENT')`（`JwtRolesGuard` 用 `getAllAndOverride`，handler 优先），所有已登录角色可用；
- 直接复用 `CourseService.listCategories()`，与 `/admin/courses/categories/list` 完全同一数据口径
  （含 `courseCount`、`enabled`、按创建时间排序）；
- 路由声明在 `@Get(':id')` 之前，避免被 `:id` 动态路由吞掉；
- 控制器新增注入 `CourseService`（已在 `CourseModule` providers 中，无需改模块）。

### ② 前端：学生页改用学生端接口

- `frontend/src/api/course.ts` 新增 `fetchStudentCategories()` → `GET /courses/categories`；
  管理端 `fetchCourseCategories()` 及管理页（AdminCoursesPage）不动；
- `StudentCoursesPage.tsx` 的 `loadMeta` 改为调用 `fetchStudentCategories()`。

### ③ 其他学生页排查

逐一检查了 `StudentCareerCenterPage`（`/students/me/career-center*`）、`StudentEarlyPage`
（`/trend-reports/published*`）、`StudentJobsPage`（`/match/me/jobs`、`/jobs/search`）、
`StudentTrendReportsPage`（`/trend-reports/published*`）等，均使用学生端/公开已发布接口，
未发现同类误用管理端接口的情况，无需改动。

## 测试

- 后端：新增 `backend/src/course/course-student.controller.spec.ts`
  （分类接口委托 `CourseService.listCategories` + 方法级 `@Roles` 覆盖校验）；
  `npm test -- src/course`：5 个套件 50 个用例全部通过；`npm run build`（nest build）通过。
- 前端：新增 `frontend/src/api/course.test.ts`（mock axios：学生端走 `/courses/categories`、
  管理端仍走 `/admin/courses/categories/list`）；`npm test`（vitest）：6 个套件 38 个用例全部通过；
  `npm run lint`、`npm run build` 通过（构建仅有既存的 chunk 体积提示）。

## 备注

- 分支 `liaoweimin74/fix-student-course-categories`，基于本地 main 最新 `ffedb6c`；
  仅本地提交，未推送远程、未开 PR。
- 本机环境为全新还原，前后端均重新执行了 `npm install`，后端补跑 `prisma generate` 后测试通过。
