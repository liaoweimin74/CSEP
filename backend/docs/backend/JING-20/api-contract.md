# JING-20 API 契约

## 文档头部

| 项 | 值 |
| --- | --- |
| 创建者 | BackendDev (Multica) |
| 时间 | 2026-12-27 |
| 版本 | v1.0 |
| 状态 | 已实现 / 待评审 |
| 关联 Issue | JING-20（M1 补齐：密码找回 F1-07 + P15 求职指导接入 F2-11） |
| 上游需求 | 学生就业平台-需求规格说明书-v1.5 §6 F1-07 / F2-11 / F7、§6A P01 / P15 |
| 说明 | T19 AI 服务未接入，F7 当前使用规则模板兜底；输出结构已为后续 AI 接入预留 `source` 字段 |

## 概述

本契约覆盖 M1 补齐的两个能力：

1. **F1-07 密码找回**：P01 登录页忘记密码入口、校内邮箱重置链接（30 分钟）、一次性 token 确认重置、重置后前端清除登录态强制重新登录。
2. **F2-11 / F7 求职指导**：P15 按当前学生推荐岗位选择岗位，读取学生简历、岗位与匹配明细，生成匹配理由、简历优化建议、投递话术、面试要点；当前为规则模板。

## 端点清单

| API-ID | 方法 | 路径 | 鉴权 | 对应需求 |
| --- | --- | --- | --- | --- |
| AUTH-PWD-REQ | POST | `/api/auth/password-reset/request` | Public | F1-07 |
| AUTH-PWD-CONFIRM | POST | `/api/auth/password-reset/confirm` | Public | F1-07 |
| GUID-JOBS | GET | `/api/students/me/guidance/jobs` | Bearer + STUDENT | F2-11 / F7-01 |
| GUID-DETAIL | GET | `/api/students/me/guidance/jobs/{jobId}` | Bearer + STUDENT | F2-11 / F7-01~04 |

## 通用约定

- JSON UTF-8；时间使用 ISO-8601；后端返回 HTTP 业务状态，错误体沿用 Nest `message`。
- 密码策略与注册一致：8–128 位，至少包含字母和数字。
- 密码重置 token 仅在邮件链接中出现；服务端只保存 SHA-256 摘要。
- 请求密码重置接口对不存在/未激活账号统一返回成功，避免账号枚举。
- 求职指导仅允许 `STUDENT`；服务端复核 `user.status=ACTIVE` 且 `student.privacyLevel=VISIBLE_TO_ENTERPRISE`。

## 端点详情

### AUTH-PWD-REQ · 请求重置链接

`POST /api/auth/password-reset/request`

请求：

```json
{ "email": "zhangming@university.edu.cn" }
```

响应 200：

```json
{ "ok": true }
```

错误：

- 400：邮箱格式错误。
- 400：同一激活账号 60 秒内重复请求（`重置链接已发送，请 1 分钟后再试`）。
- 不存在或未激活账号返回 200 + `{ok:true}`，不生成 token、不泄露存在性。

### AUTH-PWD-CONFIRM · 确认重置

`POST /api/auth/password-reset/confirm`

请求：

```json
{ "token": "<邮件链接中的 token>", "password": "NewPass123" }
```

响应 200：

```json
{ "ok": true, "message": "密码已重置，请使用新密码重新登录" }
```

错误：

- 400：token 缺失/格式错误。
- 400：token 无效、已使用、已过期（30 分钟）。
- 403：账号未激活（PENDING_REVIEW / REJECTED / DISABLED）。

前端行为：成功后清空 access/refresh token 与用户信息，并跳转 `/login`。服务端同时写入 `users.password_changed_at`；早于该时间签发的 access/refresh token 在 JWT 校验阶段拒绝，实现全端强制重新登录。

### GUID-JOBS · P15 岗位选择器

`GET /api/students/me/guidance/jobs`

响应 200：

```json
{
  "total": 1,
  "items": [
    {
      "jobId": "uuid",
      "matchId": "uuid",
      "matchScore": 82,
      "reason": "技能与岗位要求契合",
      "computedAt": "2026-12-27T00:00:00.000Z",
      "job": {
        "id": "uuid",
        "title": "Java开发工程师",
        "companyName": "星辰科技",
        "salaryMin": 15000,
        "salaryMax": 25000,
        "location": "北京",
        "city": "北京",
        "educationRequirement": "BACHELOR",
        "majorRequirement": "计算机相关专业",
        "skillTags": ["Java", "Spring Boot", "MySQL", "Redis"],
        "employmentType": "FULL_TIME",
        "headcount": 2,
        "deadline": null,
        "publishedAt": "2026-12-01T00:00:00.000Z",
        "source": { "type": "MANUAL", "label": "手工发布", "sourceName": null }
      }
    }
  ]
}
```

错误：

- 401：未登录 / token 失效。
- 403：非学生、账号非 ACTIVE、学生隐私未对企业可见。
- 岗位数据复用 `/match/me/jobs`：仅已发布且未过截止时间、有匹配结果的岗位；最多 100 条。

### GUID-DETAIL · 生成指定岗位指导

`GET /api/students/me/guidance/jobs/{jobId}`

响应 200：

```json
{
  "source": "RULE_TEMPLATE",
  "generatedAt": "2026-12-27T00:00:00.000Z",
  "job": { "...": "同 GUID-JOBS 中 job" },
  "match": {
    "matchId": "uuid",
    "matchScore": 82,
    "reason": "技能与岗位要求契合",
    "computedAt": "2026-12-27T00:00:00.000Z",
    "dimensions": {
      "skill": { "score": 90, "summary": "技能命中", "matched": ["Java"], "missing": ["Redis"] },
      "educationMajor": { "score": 88, "summary": "专业相关" },
      "location": { "score": 100, "summary": "城市一致" },
      "salary": { "score": 100, "summary": "薪资重合" },
      "directionSemantic": { "score": 86, "summary": "岗位方向语义相关" },
      "experienceSemantic": { "score": 74, "summary": "项目经历相关" }
    }
  },
  "matchReason": ["技能匹配度 90/100，已覆盖：Java。"],
  "resumeSuggestions": ["补充「Redis」相关学习/实践经历。"],
  "applicationPitch": ["您好，我是本校计算机科学与技术专业的本科生。"],
  "interviewPoints": ["准备「Java」的原理、实践场景和踩坑复盘。"],
  "resume": {
    "name": "张明",
    "major": "计算机科学与技术",
    "degree": "本科生",
    "school": "本校",
    "expectedCities": ["北京"],
    "expectedSalaryMin": 15000,
    "expectedSalaryMax": 25000,
    "skillNames": ["Java", "Spring Boot", "MySQL"],
    "projectNames": ["校园招聘平台"],
    "profileCompleteness": 75
  }
}
```

错误：

- 401：未登录 / token 失效。
- 403：非学生、账号非 ACTIVE、学生隐私未对企业可见。
- 404：岗位不存在 / 不在招 / 匹配结果尚未生成。

## 数据模型变更

新增 `password_reset_tokens`：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | UUID PK | 主键 |
| user_id | UUID FK users(id) ON DELETE CASCADE | 归属账号 |
| token_hash | VARCHAR(64) UNIQUE | 重置 token SHA-256 摘要，原文不落库 |
| expires_at | TIMESTAMPTZ | 请求时间 + 30 分钟 |
| used_at | TIMESTAMPTZ NULL | 使用时间；请求新 token 时旧未用 token 同步标记使用 |
| — | `users.password_changed_at` | 密码重置时间；JWT 校验用它拒绝旧 token |
| created_at | TIMESTAMPTZ | 创建时间 |

迁移：`backend/prisma/migrations/20260103000000_password_reset_tokens/migration.sql`。

## TDD / 测试映射

| API-ID / 行为 | 单元测试 |
| --- | --- |
| AUTH-PWD-REQ 激活账号生成 30 分钟 token / 失效旧 token / 发邮件 | `src/auth/password-reset.service.spec.ts` |
| AUTH-PWD-REQ 未激活/不存在账号不泄露、限频 | 同上 |
| AUTH-PWD-CONFIRM 有效 token、过期/重复使用/未激活拒绝 | 同上 |
| 重置后旧 JWT 失效 | `src/auth/jwt.strategy.spec.ts` |
| GUID-JOBS 可用性复核与推荐岗位映射 | `src/guidance/guidance.service.spec.ts` |
| GUID-DETAIL 四块内容随简历/匹配明细/岗位变化 | 同上 |

## 修订记录

| 版本 | 日期 | 变更 |
| --- | --- | --- |
| v1.0 | 2026-12-27 | 初版：密码找回两个接口、求职指导两个接口、数据模型与测试映射 |
