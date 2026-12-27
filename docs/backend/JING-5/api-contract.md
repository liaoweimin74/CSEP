# API 契约 — JING-5 T17 学生年级字段与匹配开关

| 字段 | 值 |
| --- | --- |
| **创建者** | BackendDev-liaoweimin |
| **创建时间** | 2026-12-27 12:40 |
| **修订时间** | 2026-12-27 16:05 |
| **版本** | v1.2 |
| **状态** | 评审中（G3 缺陷退回修复轮：D-02/D-03 实现修复 + D-04 契约补记） |
| **JIRA** | JING-5（T17，父 JING-4） |
| **上游 PRD** | 《学生就业平台-需求规格说明书-v1.5》（§2.3/§3/§6 F1-01、F2-01、F2-08、F12-04/§6A P02、P11、P12、P17/§7 Student/§8/§9）；G0 定稿见 JING-5 评论 `01a2b54a-d05e-7575-b070-1e07186ff437` |
| **架构设计** | [JING-5 技术设计 — T17 学生年级字段与匹配开关（v0.3，revision 3）](mention://doc/f7965863-3d64-47e5-85dd-8761bc2df24e)（G1 已 PASS，本文契约不得偏离其 §3/§4/§5/§7 定稿口径） |
| **OpenAPI** | `docs/backend/JING-5/openapi.json`（工作区未接入 Apifox/Confluence platform skill，随本文同目录落盘供 T3/S3c 消费） |
| **deploy branch** | `release/JING-5-t17-grade-match-switch`（逻辑声明；OP-6：无 git/CI，G2.5 N/A） |

## 概述

本契约覆盖 T17 在 M1 基线上的 8 条 `/api` 路由变更（2 条新增、6 条改造/复用），对应技术设计 v0.3「接口与契约边界」表与 §7 未开启态 DTO 定稿：

1. `POST /students/register` 增必填 `gradeStage`（8 值枚举）；
2. `GET /students/me/resume/basic-info`（**新增只读端点**）与 `PUT /students/me/resume/basic-info` 增可选 `gradeStage`（学号/邮箱不可改；PUT 响应保持 M1 完整 `ResumeView` 结构）；
3. `GET /students/me/match-status`（**新增**）开关状态与提示口径（兼作惰性兜底入口）；
4. `PUT /students/me/match-enabled`（**新增**）手动开启/关闭开关（毕业学年内关闭写 opt-out 标记）；
5. `GET /match/me/jobs` 开启/未开启双态 DTO（未开启态 `matchScore:null` 等 4 字段放宽 + 顶层 `matchEnabled`/`hint`）；
6. `GET /match/me/jobs/:jobId` 未开启态 404（不查 `match_results`）；
7. `GET /match/jobs/:jobId/students` 企业推荐列表增 `matchEnabled=true` 资格过滤；
8. `GET /match/jobs/:jobId/students/:studentId` 企业明细不合规一律 404 不泄露存在性。

**M1 既有端点的响应增量（显式登记）**：`GET /students/me/resume`（M1 既有，T1 用例与 P11 主数据源）响应的 `basicInfo` 块同步新增 `gradeStage` 字段（`toResumeView()` 共用视图），**其余结构（七组字段 + `profileCompleteness`）不变**——属响应纯增量，无 Breaking change。P11 数据源口径：P11 基本信息维护**仍以 `GET /students/me/resume` 为主数据源**；新增 `GET basic-info`（API-2）供基本信息块的轻量读取 / 编辑回显，两者 `basicInfo` 结构一致。

隐私档位/授权接口（`/students/me/privacy` 等）**契约不变**，与开关独立（OP-2），本契约不展开。实现提示（来自设计 v0.3 非阻断观察，属实现阶段口径、不影响契约）：OBS-1 deferred 补偿逐个入队成功后再移除 id；OBS-2 `student_match_scan_failed` 纳入日检。

## 通用约定

- **Base URL**：全局前缀 `/api`（`main.ts` setGlobalPrefix）；下文路径均已含前缀。
- **鉴权**：JWT Bearer（`Authorization: Bearer <token>`），全局 `JwtRolesGuard` + `@Roles()` 收窄；`POST /students/register`、`POST /students/register/code` 为 `@Public()`。未登录 401 `{statusCode:401,message:"Unauthorized"}`；角色不符 403。
- **错误响应格式**（M1 无自定义 Filter，Nest 默认）：`{ "statusCode": number, "message": string | string[], "error"?: string }`；DTO 校验失败时 `message` 为字符串数组（class-validator）。业务错误 `message` 为中文可读文案。
- **全局校验管道**：`main.ts` ValidationPipe 为 `whitelist: true, forbidNonWhitelisted: true`——**DTO 白名单之外的属性随请求提交将直接返回 400**（`message` 含 `property xxx should not exist`），不会被静默剥离。
- **时间格式**：ISO-8601 UTC 字符串（`Date.toISOString()`，如 `2026-12-27T04:27:42.000Z`）；`matchEnabledAt` 为可空时间戳。
- **分页**：`page`（≥1，默认 1）、`pageSize`（1~50，默认 10）同 M1；响应含 `total/page/pageSize`。
- **幂等**：`PUT match-enabled` 幂等（重复关闭/开启不产生重复通知与标记）；自动开启由后端 `eventKey + CAS` 保证（对学生透明，不暴露额外错误码）。
- **学年口径（OP-1 人类定稿）**：学年 Y = 9/1~次年 8/31，`Y = month >= 9 ? year : year - 1`；自动开启条件 `graduationYear == Y + 1`；`gradeStage` 仅作 F12 展示、不作开关判据。契约中的 `academicYear`/`targetGraduationYear` 字段即该口径的服务端计算结果（时区 `Asia/Shanghai`，`academicYearStartMonth` 可配置但生产固定 9）。

## 端点清单

| API-ID | 方法 | 路径 | 变更类型 | 对应验收/规则 |
| --- | --- | --- | --- | --- |
| API-1 | POST | `/api/students/register` | 改造（增必填字段） | AC-1 / FR-1 / BR-1（P02） |
| API-2 | GET | `/api/students/me/resume/basic-info` | **新增** | AC-4 / FR-2（P11 轻量回显） |
| API-3 | PUT | `/api/students/me/resume/basic-info` | 改造（增可选字段） | AC-4 / FR-2 / BR-1（学号邮箱不可改） |
| API-4 | GET | `/api/students/me/match-status` | **新增** | AC-5 / FR-3 / FR-5（P12/P17 状态源 + 惰性兜底） |
| API-5 | PUT | `/api/students/me/match-enabled` | **新增** | AC-3 / FR-3 / BR-3（OP-2 可撤回 + privacyHint） |
| API-6 | GET | `/api/match/me/jobs` | 改造（双态 DTO） | AC-5 / FR-5 / BR-3（REV-3 定稿） |
| API-7 | GET | `/api/match/me/jobs/:jobId` | 改造（未开启 404） | AC-5（REV-3 / TC-F-T17-019/020） |
| API-8 | GET | `/api/match/jobs/:jobId/students` | 改造（资格过滤） | AC-2 / BR-2 / RISK-2 |
| API-9 | GET | `/api/match/jobs/:jobId/students/:studentId` | 改造（资格过滤） | AC-2 / BR-2 / RISK-2 |
| M1-R1 | GET | `/api/students/me/resume` | **M1 既有，响应增量**（`basicInfo` 增 `gradeStage`，其余结构不变） | AC-4 / FR-2（P11 主数据源） |

> N/A 显式标注：`GET/PUT /api/students/me/privacy` 及档位/授权接口契约不变（与开关独立）；XMind / 导入 JIRA 维持 N/A（无 Jira/Apifox 连接）。

## 端点详情

### API-1 · POST `/api/students/register`

- **鉴权**：Public（`@Public()`），成功 `201`。
- **行为**：新增必填 `gradeStage` 落 `students.grade_stage`；其余字段与响应结构同 M1（注册成功后账号 `PENDING_REVIEW`；`matchEnabled=false, matchAutoEnabled=false, matchEnabledAt=null` 默认值随注册写入，不产生通知）。
- **请求 Schema**（仅列新增/变更字段，其余 9 字段同 M1：`studentNo/name/email/code/major/degree/enrollmentYear/graduationYear/password`）：

```json
{
  "studentNo": "2023123456",
  "name": "张明",
  "email": "zhangming@university.edu.cn",
  "code": "123456",
  "major": "计算机科学与技术",
  "degree": "BACHELOR",
  "gradeStage": "BACHELOR_2",
  "enrollmentYear": 2023,
  "graduationYear": 2027,
  "password": "Abcdef12"
}
```

| 字段 | 类型 | 必填 | 校验 |
| --- | --- | --- | --- |
| `gradeStage` | enum | **是** | 8 值：`BACHELOR_1/2/3/4, MASTER_1/2/3, DOCTORATE`；非法/缺失 400「培养阶段取值不正确/请选择培养阶段」 |

- **响应 Schema**（同 M1 不变）：

```json
{ "status": "PENDING_REVIEW", "message": "注册成功，请等待就业办审核", "studentNo": "2023123456" }
```

- **错误码**：`400`（验证码过期/不匹配/超限、毕业年份不晚于入学、学号/邮箱已占用、`gradeStage` 非法或缺失、其余字段校验失败）。

### API-2 · GET `/api/students/me/resume/basic-info`（新增）

- **鉴权**：`STUDENT`（JWT + `@Roles('STUDENT')`），成功 `200`。
- **行为**：返回 `ResumeView.basicInfo` 视图（P11 基本信息块数据源），T17 起新增 `gradeStage` 字段；学号/邮箱为只读展示。**数据源口径**：P11 基本信息维护以既有 `GET /students/me/resume` 为主数据源（M1-R1），本端点供基本信息块轻量读取 / 编辑回显，两者 `basicInfo` 结构一致。
- **响应 Schema**：

```json
{
  "name": "张明",
  "gender": "UNDISCLOSED",
  "studentNo": "2023123456",
  "email": "zhangming@university.edu.cn",
  "phone": "13800006688",
  "major": "计算机科学与技术",
  "degree": "BACHELOR",
  "gradeStage": "BACHELOR_3",
  "enrollmentYear": 2023,
  "graduationYear": 2027,
  "summary": "……"
}
```

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `gender` | enum | `MALE/FEMALE/OTHER/UNDISCLOSED`（M1 不变） |
| `gradeStage` | enum | **T17 新增**，8 值同 API-1；存量 M1 数据经回填脚本保证非空 |
| `studentNo` / `email` | string | 只读，不提供修改通道 |

- **错误码**：`403`（登录态无学生档案，沿用 M1 `getOwnedStudent()` 的 `ForbiddenException` 文案「当前账号没有学生简历」）、`401`（未登录）、`403`（非 STUDENT 角色）。

### API-3 · PUT `/api/students/me/resume/basic-info`

- **鉴权**：`STUDENT`，成功 `200`。
- **行为**：在 M1 可编辑字段（`gender/phone/summary`）基础上增可选 `gradeStage`；**`studentNo`/`email` 不在 DTO 白名单内，随请求提交将直接返回 400**（全局 `forbidNonWhitelisted:true`，`message` 含 `property studentNo should not exist`），学号/邮箱不可改；保存即时生效。
- **请求 Schema**：

```json
{ "gender": "MALE", "phone": "13800006688", "summary": "……", "gradeStage": "BACHELOR_4" }
```

| 字段 | 类型 | 必填 | 校验 |
| --- | --- | --- | --- |
| `gender/phone/summary` | — | 否 | 同 M1 |
| `gradeStage` | enum | 否（省略=不修改） | 8 值同 API-1；非法 400 |

- **响应 Schema**：**同 M1 行为不变——返回完整 `ResumeView`**（`basicInfo` 含新增 `gradeStage`，另含教育经历/技能/项目/求职意向/作品链接/附件 + `profileCompleteness` 完整度，结构见 `openapi.json` `ResumeView`）；前端 P11 保存后无需额外刷新完整度。

```json
{
  "basicInfo": {
    "name": "张明",
    "gender": "MALE",
    "studentNo": "2023123456",
    "email": "zhangming@university.edu.cn",
    "phone": "13800006688",
    "major": "计算机科学与技术",
    "degree": "BACHELOR",
    "gradeStage": "BACHELOR_4",
    "enrollmentYear": 2023,
    "graduationYear": 2027,
    "summary": "……"
  },
  "educationExperiences": [],
  "skills": [],
  "projects": [],
  "intention": { "expectedJobDirection": null, "expectedCities": [], "expectedSalaryMin": null, "expectedSalaryMax": null, "employmentType": "FULL_TIME" },
  "portfolioLinks": [],
  "resumeAttachment": null,
  "profileCompleteness": 0
}
```

- **错误码**：`400`（字段校验失败，含 `gradeStage` 非法；**含 `studentNo`/`email` 等非白名单属性提交**）、`403`（登录态无学生档案，同 API-2）、`401/403`。

### API-4 · GET `/api/students/me/match-status`（新增）

- **鉴权**：`STUDENT`，成功 `200`。
- **行为**：返回当前学生匹配开关状态与提示口径；**调用即触发惰性兜底**（`ensureAutoEnabledForUser`：学生为 `ACTIVE + VISIBLE_TO_ENTERPRISE + graduationYear == targetGraduationYear` 且未决时自动开启，幂等），因此首次进入学生中心/岗位页调用本接口即可完成毕业学年兜底。
- **响应 Schema**：

```json
{
  "gradeStage": "BACHELOR_4",
  "graduationYear": 2027,
  "privacyLevel": "VISIBLE_TO_ENTERPRISE",
  "matchEnabled": true,
  "matchAutoEnabled": true,
  "matchEnabledAt": "2026-12-27T01:00:03.000Z",
  "academicYear": 2026,
  "targetGraduationYear": 2027,
  "hint": null
}
```

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `gradeStage` | enum | 8 值 |
| `graduationYear` | number | 学生档案毕业年份 |
| `privacyLevel` | enum | `VISIBLE_TO_ENTERPRISE / ADMIN_ONLY / PRIVATE` |
| `matchEnabled` | boolean | 开关当前值 |
| `matchAutoEnabled` | boolean | 是否由系统自动开启（区别于手动提前开启） |
| `matchEnabledAt` | string \| null | 最近一次开启时间；从未开启为 `null` |
| `academicYear` | number | 服务端按 OP-1 计算的当前学年起始年 Y（`Asia/Shanghai`） |
| `targetGraduationYear` | number | 毕业学年目标毕业年份 `Y + 1` |
| `hint` | string \| null | **取值规则收敛（v1.1）**：仅 `matchEnabled=false` 时为提示文案「进入毕业学年自动开启，可手动提前开启」（与设计 §7 / T1 断言原文一致）；`matchEnabled=true` 时一律 `null`（含自动开启后），无「或引导文案」二选一 |

- **错误码**：`404`（非学生 / 无学生档案，沿用 M1 文案「学生档案不存在，请先完善学生认证资料」）、`401/403`。

### API-5 · PUT `/api/students/me/match-enabled`（新增）

- **鉴权**：`STUDENT`，成功 `200`。
- **行为**：手动开启/关闭企业双向匹配开关。
  - `matchEnabled=true`：写入 `matchEnabled=true, matchAutoEnabled=false, matchEnabledAt=now`；**不改动隐私档位**；`privacyLevel !== 'VISIBLE_TO_ENTERPRISE'` 时响应附 `privacyHint` 引导切换隐私；写 `auditLog(student.match.manual_enable, result='SUCCESS')`；入队匹配重算（稳定 jobId）。
  - `matchEnabled=false`：写 `matchEnabled=false, matchAutoEnabled=false`；**当前处于毕业学年**（`graduationYear == targetGraduationYear`）时写同 `eventKey`（`t17.graduation_auto_enable:<targetGraduationYear>`）、`trigger='MANUAL_DISABLE_OPT_OUT'` 的站内 opt-out 标记通知（写入前查重，每学年至多 1 条），保证本学年不自动重开；非毕业学年关闭不留标记；写 `auditLog(student.match.manual_disable)`；旧 `match_results` 经队列清理。
- **请求 Schema**：

```json
{ "matchEnabled": true }
```

| 字段 | 类型 | 必填 | 校验 |
| --- | --- | --- | --- |
| `matchEnabled` | boolean | 是 | 缺失/非布尔 400 |

- **响应 Schema**：

```json
{
  "matchEnabled": true,
  "matchAutoEnabled": false,
  "matchEnabledAt": "2026-12-27T04:50:00.000Z",
  "privacyHint": "当前隐私档位为「仅自己可见」，参与企业双向匹配需切换为「对企业可见」"
}
```

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `privacyHint` | string | **仅当** `matchEnabled=true && privacyLevel !== 'VISIBLE_TO_ENTERPRISE'` 时返回，否则字段缺省；切换隐私档位仍走既有隐私接口，本接口不代改 |

- **幂等语义**：重复开启/关闭仅更新时间戳与审计，不产生重复通知或 opt-out 标记；毕业学年内「关闭后再次关闭」不新增标记。
- **错误码**：`400`（body 非法）、`401/403`、`404`（无学生档案）。

### API-6 · GET `/api/match/me/jobs`（双态 DTO）

- **鉴权**：`STUDENT`，两态均成功 `200`。
- **Query 参数**：同 M1 不变（`sort: MATCH|TIME|SALARY`（默认 MATCH）、`page`、`pageSize≤50`、`direction/city/salaryMin/salaryMax/educationRequirement/employmentType/sourceType`）。
- **行为（REV-3 定稿，唯一契约依据）**：
  - **开启态**（`matchEnabled=true`）：返回结构同 M1（6 维匹配结果、`matchScore:number`），**新增顶层** `matchEnabled:true, hint:null`。
  - **未开启态**：**不读、不计 `match_results`**；相近岗位复用 `publishedJobWhere`（仅 `PUBLISHED` 且未过 `deadline`，含全部筛选参数）；每个 item 的 `matchId/matchScore/reason/computedAt` 均为 `null`；顶层 `matchEnabled:false, hint:<提示文案>`。排序：`MATCH`（默认）降级为 `publishedAt desc, createdAt desc`；`TIME`、`SALARY` 口径不变。
- **响应 Schema**（类型定义与 M1 的差异仅标注 T17 新增/放宽）：

```ts
interface MatchedJobItem {
  matchId: string | null;      // 未开启态 null（开启态 string）
  matchScore: number | null;   // 未开启态 null（开启态 0-100）
  reason: string | null;       // 未开启态 null
  computedAt: string | null;   // 未开启态 null
  job: MatchedJobBrief;        // 结构不变（P13 卡片字段，见 openapi.json）
}
interface MatchedJobList {
  total: number; page: number; pageSize: number;
  matchEnabled: boolean;       // T17 新增：当前开关状态
  hint: string | null;         // T17 新增：未开启态提示文案；开启态 null
  items: MatchedJobItem[];
}
```

- **示例 JSON（未开启态，与设计 §7 定稿一致）**：

```json
{
  "total": 42, "page": 1, "pageSize": 10,
  "matchEnabled": false,
  "hint": "进入毕业学年自动开启，可手动提前开启",
  "items": [
    {
      "matchId": null, "matchScore": null, "reason": null, "computedAt": null,
      "job": { "id": "…", "title": "…", "companyName": "…", "salaryMin": 15000, "salaryMax": 25000, "location": "…", "city": "北京", "educationRequirement": "BACHELOR", "majorRequirement": null, "skillTags": ["Java"], "employmentType": "FULL_TIME", "headcount": 2, "deadline": "2027-03-01T00:00:00.000Z", "publishedAt": "2026-12-01T00:00:00.000Z", "source": { "type": "MANUAL", "label": "手工发布", "sourceName": null } }
    }
  ]
}
```

- **错误码**：`200`（两态均 200，未开启不报错）、`401/403`、`404`（无学生档案）。

### API-7 · GET `/api/match/me/jobs/:jobId`

- **鉴权**：`STUDENT`。
- **行为**：开启态返回原 M1 P14 单对匹配明细（`MatchDetailResponse`：`matchId/matchScore/reason/computedAt/algorithmVersion/dimensions(6 维)/weights/semantic/job/student`——学生视角 `student` 为 `null`，结构不变）；**未开启态（`matchEnabled=false`）直接 404**，不查 `match_results`（`TC-F-T17-019/020`）。
- **响应 Schema**：开启态同 M1（见 `openapi.json` `MatchDetailResponse`）；未开启态：

```json
{ "statusCode": 404, "message": "匹配未开启，暂不提供匹配分析", "error": "Not Found" }
```

- **错误码**：`200`（开启态）、`400`（**路径参数 `jobId` 非法 UUID**——M1 既有 `MatchJobIdParamDto` `@IsUUID('all')` 校验口径，T3 `TC-I-T17-026` 后显式化补记，D-04；`message` 含『岗位 ID 格式不正确』）、`404`（未开启 / 无匹配结果 / 岗位不在招）、`401/403`。

### API-8 · GET `/api/match/jobs/:jobId/students`

- **鉴权**：`ENTERPRISE`（须为该岗位所属企业，否则 404）。
- **Query 参数**：同 M1（`sort: MATCH|TIME`、`page/pageSize`、`major/degree/city`）。
- **行为（资格单一事实源）**：学生侧过滤由 M1 的 `ACTIVE + VISIBLE_TO_ENTERPRISE` **扩展为 `ACTIVE + VISIBLE_TO_ENTERPRISE + matchEnabled=true`**（BR-2 三条件）；低年级/已关闭开关学生不出现在列表与 `total` 中。
- **响应 Schema**：结构同 M1 不变（`MatchedStudentList`：`items[].matchId/matchScore/reason/computedAt/student{studentId,name,major,degree,graduationYear,school,skills,summary,expectedJobDirection,updatedAt}`）。
- **错误码**：`200`、`400`（岗位未发布/已过期）、`404`（岗位不存在/非本企业）、`401/403`。

### API-9 · GET `/api/match/jobs/:jobId/students/:studentId`

- **鉴权**：`ENTERPRISE`。
- **行为**：明细复核同一三条件资格过滤；**不合规（`matchEnabled=false`、非对企业可见、非 ACTIVE）一律 404，不泄露存在性**（RISK-2）。
- **补记（v1.2 / D-02，仅口径明确化）**：路径参数 `jobId`/`studentId` **非法 UUID 同样一律 404**「未找到该学生的匹配结果」——API-9 错误码无 400，非法串在 service 入口守卫即拦截（不进 Prisma，杜绝 `Inconsistent column data` 500），与「不存在 / 不合规」同口径不泄露存在性。与 API-7（400）口径刻意不同：API-7 是 M1 既有 DTO 校验路径，API-9 走 404 兜底。
- **响应 Schema**：开启态同 M1 `MatchDetailResponse`（含 `student` 简要信息）；不合规/不存在：

```json
{ "statusCode": 404, "message": "未找到该学生的匹配结果", "error": "Not Found" }
```

- **错误码**：`200`、`404`、`401/403`。

## 数据模型（涉及变更）

| 项 | 变更 | 契约可见性 |
| --- | --- | --- |
| `students.grade_stage` | 新增列 `training_stage NOT NULL DEFAULT 'BACHELOR_1'`（枚举 8 值 `@@map("training_stage")`） | API-1 请求 / API-2、3、4 响应 |
| `students.match_enabled` / `match_auto_enabled` | 新增列 `BOOLEAN NOT NULL DEFAULT false`（含 `students_match_enabled_idx` 索引） | API-4/5/6 响应 |
| `students.match_enabled_at` | 新增列 `TIMESTAMPTZ(3)?` | API-4/5 响应 |
| `notifications.metadata.eventKey` | 幂等账本 `t17.graduation_auto_enable:<targetGraduationYear>`（零 schema 变更；站内/邮件/opt-out 共用） | 不直接暴露给 API |
| M1 `GET /students/me/resume` | 响应 `basicInfo` 块同步增 `gradeStage`（`toResumeView()` 共用视图），其余结构不变 | M1-R1（P11 主数据源，响应纯增量） |
| 隐私/授权表 | 无变更（开关与隐私独立） | — |

## TDD / 测试映射

| API-ID | 后端单测落点（实现阶段） | T1/T2 用例 |
| --- | --- | --- |
| API-1 | `student.service.spec.ts`：8 枚举、必填/非法 400、落库默认值（`matchEnabled=false` 等） | `TC-F-T17-001/002/003` |
| API-2/3 | `resume.service.spec.ts`：`basicInfo.gradeStage`、可选更新、学号邮箱不可改 | `TC-F-T17-021/022` |
| API-4 | `graduation-match.service.spec.ts`：惰性兜底幂等、hint 口径、404 | `TC-F-T17-010/012/014/019` |
| API-5 | `graduation-match.service.spec.ts`（开/关 CAS、opt-out 标记查重）+ `student.service.spec.ts`（DTO 校验与审计）：`privacyHint` 条件返回、审计字段 | `TC-F-T17-013/015/023/024/027` |
| API-6 | `match-query.service.spec.ts`：未开启态 4 字段 null + 顶层双字段、MATCH 降级排序、分页 | `TC-F-T17-019/020` |
| API-7 | 未开启 404、开启态明细回归、非法 UUID → 400（`MatchJobIdParamDto @IsUUID` 既有口径） | `TC-F-T17-019/020`、`TC-I-T17-026` |
| API-8/9 | 资格三条件过滤、不合规 404、非法 UUID → 404（`match-query.service.spec.ts` D-02 守卫用例）、回归 M1 可见性 | `TC-F-T17-009/012/016/017/018`、`TC-I-T17-033` |
| API-5 | `student.dto.spec.ts`（D-03：非布尔四态负例 `"true"/"false"/1/0` → 400，以 main.ts 同配置全局 pipe 实测） | `TC-I-T17-019` |

## 修订记录

| 日期 | 版本 | 作者 | 变更摘要 |
| --- | --- | --- | --- |
| 2026-12-27 | v1.0 | BackendDev-liaoweimin | 依据技术设计 v0.3（G1 PASS）与 G0 定稿产出首版：8 条 `/api` 路由请求/响应 Schema、错误码、鉴权与示例 JSON；未开启态 DTO 按 REV-3 定稿；opt-out 标记语义按 SUG-6；隐私接口契约不变标注 N/A |
| 2026-12-27 | v1.1 | BackendDev-liaoweimin | 按 BackendReviewer 第 1/3 轮 B-1~B-5 + 建议项原地升版：B-1 API-3 非 DTO 白名单属性提交改 400（`forbidNonWhitelisted:true`，实测 `main.ts` 配置）；B-2 PUT basic-info 200 恢复完整 `ResumeView`（保住无 Breaking change）；B-3 API-2 无学生档案改 403（`getOwnedStudent()` ForbiddenException）；B-4 API-4 示例按 OP-1 公式修正（`graduationYear=2027, academicYear=2026, targetGraduationYear=2027`）；B-5 显式登记 M1 既有 `GET /students/me/resume` 响应增量（`basicInfo.gradeStage`）与 P11 数据源口径（GET resume 为主，API-2 轻量回显）。建议项：API-4/API-6 `hint` 开启态统一 `null`、提示文案统一为设计 §7 原文；openapi `privacyHint` 移除 `nullable`（契约「字段缺省」为准）；TDD 映射 API-5 补 spec 落点；API-7 正文补 `student` 字段。openapi.json 同步（版本 1.1.0，PUT 引用 `ResumeView`、GET basic-info 403、示例修正） |
| 2026-12-27 | v1.2 | BackendDev-liaoweimin | G3 缺陷退回修复轮（T3 门禁 FAIL → D-02/D-03/D-04），**无行为性契约变更**：D-04 API-7 错误码补记「路径参数非法 UUID → 400」（M1 既有 `MatchJobIdParamDto` `@IsUUID` 口径的显式化，`TC-I-T17-026` 缺口关闭，Tester 同步修订该用例预期）；API-9 补记「非法 UUID 一律 404」（D-02 实现修复的口径明确化：service 入口守卫、不进 Prisma，与既有 404 不泄露口径一致）；TDD 映射补 API-5（`student.dto.spec.ts` D-03 非布尔四态负例）与 API-9（D-02 守卫用例）落点。openapi.json 同步（版本 1.2.0，API-7 增 400 响应） |
