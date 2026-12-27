# fix-review-list-params 实现说明

## 问题现象

就业管理员（EMPLOYMENT_ADMIN）访问「学生审核」页面（P41，`GET /api/students/review/list`）时，
后端返回 5 条校验错误：

- `page must not be less than 1`
- `page must be an integer number`
- `pageSize must not be greater than 100`
- `pageSize must not be less than 1`
- `pageSize must be an integer number`

## 根因

1. HTTP query 参数恒以**字符串**到达后端（`?page=1&pageSize=10` 实际是 `"1"`/`"10"`）。
2. M1 全局 ValidationPipe 虽开启了 `enableImplicitConversion: true`（main.ts:16，既有配置禁改），
   但对 `StudentReviewQueryDto`（backend/src/student/dto/student.dto.ts）实测**隐式转换不生效**，
   字符串值原样透传（已用与 main.ts 逐项一致的 pipe 配置复现）。
3. 该 DTO 的 `page`/`pageSize` 是全仓库**唯一**没有 `@Type(() => Number)` 的分页 DTO
   （match-query / notification / application / system 的分页 DTO 均有），
   字符串 `"1"`/`"10"` 直接进 `@IsInt/@Min/@Max` 被 400 拒绝——即页面看到的 5 条报错。
4. 前端 `AdminStudentsPage.tsx` 的 page/pageSize 状态本身初值正确（useState(1)/useState(10)，
   antd Pagination onChange 传回 number），不是主要问题源；但 axios 序列化后到后端仍是字符串，
   仅靠前端无法解决。

## 修复口径（后端校验保持合理、前端传参显式 Number 化）

- **backend/src/student/dto/student.dto.ts**：`StudentReviewQueryDto.page`/`pageSize`
  增加 `@Type(() => Number)`（与其他分页 DTO 同口径），保留原有 `@IsInt/@Min(1)/@Max(100)` 校验不变。
- **frontend/src/pages/admin-students/AdminStudentsPage.tsx**：请求参数显式
  `page: Number(page)`、`pageSize: Number(pageSize)`（防御性 Number 化）。

## 行为锁测试

**backend/src/student/dto/student.dto.spec.ts** 新增 `StudentReviewQueryDto · 分页参数字符串转换行为锁`：

- 正例：字符串 `"1"`/`"10"` 通过校验并转为数字；缺失 page/pageSize 时用默认值 1/10。
- 负例：`page="0"`、`page="abc"`、`pageSize="0"`、`pageSize="101"`、`pageSize="NaN"` 均 400。

## 验证结果

- 后端：`npx jest "student/"` 11 套件 114 用例全部通过（含新增行为锁 8 例）；`npx nest build` 成功。
- 前端：`npm run lint` 通过；`npm run build` 成功（既有 chunk 体积警告与本次改动无关）。

## 涉及文件

- backend/src/student/dto/student.dto.ts
- backend/src/student/dto/student.dto.spec.ts
- frontend/src/pages/admin-students/AdminStudentsPage.tsx
