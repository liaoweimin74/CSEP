# T3 验收测试报告 — JING-5（T17 学生年级字段与匹配开关）

## 整单结论

**FAIL**（本地验证模式，69 条逐条执行：**66 PASS / 3 FAIL / 0 BLOCKED**）

- 2 项 **Major 实现缺陷**（`TC-I-T17-019` 与 `TC-I-T17-033`），均须退回 BackendDev 修复后复测。
- 1 项 **Minor 用例预期错误 + 契约缺口**（`TC-I-T17-026`），不改变 AC 核心行为，建议 Tester 修订用例预期并由契约补记既有 400 口径。
- `TC-F-T17-004` 初跑 FAIL 系脚本断言过窄，已修正并重跑 PASS，不属实现或环境问题。
- 按 `multica-test-orchestration` 门禁：存在未关闭实现缺陷，整单不得判 PASS；交付 Leader 通用门禁复核后按定性分派。

## 执行模式与环境（显式标注）

| 项 | 说明 |
| --- | --- |
| **G2.5** | **N/A**（G0 定稿 OP-6：工作区无 git/CI、无 `@DevOps` 可触发部署、无 deploy branch 实际提交） |
| **执行模式** | **本地验证模式，非部署环境自动化执行**；由 Leader 评论 `01a2b63e-8b24-73c6-acf7-0b9d272d6580` 明确降级授权 |
| 数据库 | 独立 PostgreSQL 16 + pgvector 0.8.0，`127.0.0.1:5433/csep`（`prisma migrate deploy` 4 迁移全应用；`db:seed` + `prisma:t17-backfill` 真实执行） |
| 缓存/队列 | 真实 Redis `127.0.0.1:6379`（`PING → PONG`，`csep.student-match` repeatable job `student.match.auto_enable_daily` `Asia/Shanghai 0 1 * * *` 已注册） |
| 服务 | 后端 `http://127.0.0.1:3001`（PID 20992）、前端 Vite `http://127.0.0.1:5173`（PID 34856）、Chrome headless CDP `http://127.0.0.1:9222`（PID 28292） |
| 时钟口径 | 服务端日期 `2026-12-27`（`Asia/Shanghai`）→ 学年 `Y=2026`、`targetGraduationYear=2027`；跨 9/1 边界用例通过 `StudentMatchScheduler.runDailyScan(now)` + `autoEnableForStudent({...,now})` 注入时钟等价路径执行 |

### 通道摘要

| 通道 | 结论 | 证据 |
| --- | --- | --- |
| 功能用例（CDP 真实浏览器交互 + DB 断言） | **PASS**（29/29） | `t3-run-ui-1.log`、`t3-run-ui-2.log`、`t3-run-clock.log`、`t3-run-engineering.log`、`t3-execution-trace.log` |
| 接口用例（真实 HTTP + DB 断言） | **FAIL**（37 PASS / 3 FAIL / 40） | `t3-run-api-1.log`、`t3-run-api-2.log`、`t3-run-api-3.log`、`t3-execution-trace.log`、`t3-evidence-server.err.log` |
| 计数口径 | 69 = T1 27 + 接口 36 + T2 增量 6 = 功能 29 + 接口 40 | `t3-results.json`（逐条 status/evidence/at） |

### 本地证据命令与关键输出

| 命令 | 关键输出 |
| --- | --- |
| `npx prisma migrate deploy` + `npx prisma migrate status` | 4 migrations applied；`Database schema is up to date!`（`t3-evidence-migrate.log`） |
| `npm run db:seed` + `npm run prisma:t17-backfill`（含重跑） | 首跑回填 `gradeStage` 3 行、毕业学年补开 1 人、已决跳过 76 人、失败 0；重跑 0 行写入、0 人补开、已决跳过 77/78 人，幂等成立（`t3-evidence-backfill.log`、`t3-evidence-backfill-rerun.log`） |
| `npm test`（后端） | `Test Suites: 29 passed, 29 total`；`Tests: 389 passed, 389 total`（`t3-evidence-npm-test-final.log`） |
| `npm run lint:check` / `npm run build`（后端） | 0 error / `nest build` 成功（`t3-evidence-backend-lint.log`、`t3-evidence-backend-build.log`） |
| `npm run lint` / `npm run build`（前端） | 0 error / `✓ built in 15.59s`（含既有 chunk >500 kB 警告，`t3-evidence-frontend-lint.log`、`t3-evidence-frontend-build.log`） |
| `TC-I-T17-037` 进程内 DI 故障注入 | `Test Suites: 1 passed`；`故障注入下返回未开启态 DTO … 解除注入后同一进程再次调用恢复自动开启`（`t3-evidence-037-fault-injection.log`） |
| `TC-I-T17-040` Worker 隔离与跨日幂等 | Redis `PING: PONG` + `csep.student-match` repeatable 注册 + 直调 `StudentMatchScheduler.runDailyScan` 等价路径（`t3-evidence-redis.log`、`t3-run-api-3.log`） |

## AC-1~AC-6 逐条裁决

映射口径来自 [T2 覆盖率评估](mention://doc/c0621454-653e-4cff-8737-cd481679b846)（69/69 用例映射到 AC）。

| AC | 结果 | 映射/执行 | 证据与说明 |
| --- | --- | --- | --- |
| **AC-1**（年级字段、注册与迁移回填） | **PASS** | 9/9 PASS | 真实库 `migrate deploy` 4 迁移、`t17-backfill` 幂等、P02 8 枚举注册落库与 `gradeStage` 回填；`TC-F-T17-004/005`、`TC-I-T17-001~004` |
| **AC-2**（企业端三条件资格过滤、404 不泄露存在性） | **FAIL**（局部） | 14 PASS / 1 FAIL | 三条件矩阵、低年级与关闭开关学生不在列表/`total`、非本企业岗位 404 均 PASS；`TC-I-T17-033` 非法 `studentId` 返回 500（缺陷 D-03），违反「不合规一律 404、无堆栈泄露」 |
| **AC-3**（毕业学年自动开启、通知幂等、opt-out） | **FAIL**（局部） | 24 PASS / 1 FAIL | 9/1 跨年边界、定时扫描与 API-4/API-6 惰性兜底 CAS 幂等、`eventKey=t17.graduation_auto_enable:2027` 查重、opt-out、偏好关闭分支、故障注入降级均 PASS；`TC-I-T17-019` 非法类型 body 未拒绝（缺陷 D-02） |
| **AC-4**（P11 年级展示/编辑、隐私档位独立） | **FAIL**（局部） | 15 PASS / 1 FAIL | P11 主数据源 `GET /students/me/resume` 增 `gradeStage`、API-2/3 行为、学号邮箱不可改、开关与隐私独立、`privacyHint` 条件返回均 PASS；同 `TC-I-T17-019`（API-5 挂 AC-3/AC-4） |
| **AC-5**（未开启态双态 DTO、hint、API-7 404） | **FAIL**（局部） | 11 PASS / 1 FAIL | 未开启态 4 字段 `null` + 顶层 `matchEnabled/hint`、MATCH 降级排序、P12/P13 展示、未开启态 API-7 404、无匹配结果 404 均 PASS；`TC-I-T17-026` 非法字符串 `jobId` 实得 400（用例预期错误/契约缺口 D-04） |
| **AC-6**（工程质量、可部署与回归） | **PASS** | 4/4 PASS | 后端 29 suites / 389 tests、前后端 build/lint、迁移幂等重部署；`TC-F-T17-004/026`、`TC-I-T17-034/035` |

## 缺陷清单（FAIL 明细）

### D-01 `TC-F-T17-004` — 幂等重部署断言过窄【已关闭，非缺陷】

- **复现**：对已应用 4 迁移的库再次执行 `npx prisma migrate deploy`。
- **期望**：脚本捕获迁移成功输出。
- **实际**：输出 `No pending migrations to apply.`，脚本原仅接受 `All migrations have been successfully applied` → FAIL。
- **定性**：**用例预期错误（脚本断言过窄）**，非实现/环境/迁移问题。放宽断言后重跑 `t3-run-engineering.js` → `PASS TC-F-T17-004`、`ENGINEERING DONE { PASS: 66, FAIL: 3, BLOCKED: 0, TOTAL: 69 }`。
- **严重级**：N/A（已关闭）；归属 Tester（已修）。

### D-02 `TC-I-T17-019` — API-5 非布尔 `matchEnabled` 未被拒绝【Major / P2，未关闭】

- **AC**：AC-3、AC-4；**API**：API-5 `PUT /api/students/me/match-enabled`。
- **复现步骤**：以合规学生 token 依次提交 `{"matchEnabled":"true"}`、`{"matchEnabled":"false"}`、`{"matchEnabled":1}`、`{"matchEnabled":0}`（缺失与 `null` 已正确返回 400）。
- **期望**：按契约 API-5「`matchEnabled` boolean，缺失/非布尔 400」，5 种非法体均返回 400 且开关与隐私档位保持原值。
- **实际**：`{"matchEnabled":"true"}`→200 且 `matchEnabled=true`；`{"matchEnabled":"false"}`→200 且翻转 `false`；`{"matchEnabled":1}`→200；`{"matchEnabled":0}`→200。详见 `t3-run-api-1.log:95-101`、`t3-results.json`、`t3-execution-trace.log`。
- **根因定位**：`backend/src/main.ts:11-18` 全局 `ValidationPipe({ whitelist:true, forbidNonWhitelisted:true, transform:true, transformOptions:{ enableImplicitConversion:true } })`（M1 既有配置）在 `backend/src/student/dto/student.dto.ts:161-165` `@IsBoolean` 之前把字符串 `"true"/"false"` 与数字 `1/0` 隐式转换为布尔。
- **定性**：**实现缺陷（与契约 API-5 校验口径冲突，根因是 M1 全局管道既有配置未对 T17 新增 DTO 设例外）**。
- **严重级**：**Major（P2）** —— 非布尔请求体可实际翻转企业双向匹配开关，违反契约输入校验约定；非 AC 主流程阻断，但影响数据一致性。
- **建议处理归属**：**BackendDev**；修复方向：`UpdateMatchEnabledDto` 使用 `@Transform` 拒绝原始非布尔值，或局部关闭 `enableImplicitConversion` 并评估 M1 回归；若产品明确接受隐式转换，则须同步修订 API 契约 v1.1 与 `TC-I-T17-019` 预期（需 Leader 裁定口径）。

### D-03 `TC-I-T17-033` — API-9 非法 `studentId` 返回 500【Major / P2，未关闭】

- **AC**：AC-2；**API**：API-9 `GET /api/match/jobs/{jobId}/students/{studentId}`。
- **复现步骤**：以 `ENTERPRISE`（`E_AUTH`）token 调用 `GET /api/match/jobs/d6aa02ea-5844-4049-8bcc-8dccf046c7fb/students/not-a-uuid`（合法 `jobId` + 非法 `studentId`）。
- **期望**：按 API-9「不合规一律 404，不泄露存在性」，返回 404 `{"statusCode":404,"message":"未找到该学生的匹配结果","error":"Not Found"}`，无堆栈泄露。
- **实际**：返回 **500** `{"statusCode":500,"message":"Internal server error"}`；服务端日志 `t3-evidence-server.err.log:10-13` 为 `PrismaClientKnownRequestError: Inconsistent column data: Error creating UUID, invalid character: expected an optional prefix of urn:uuid: followed by [0-9a-fA-F-], found 'n' at 1`，调用点 `backend/dist/src/match/match-query.service.js:204:51`（`this.prisma.matchResult.findUnique()`）。详见 `t3-run-api-2.log:90-95`。
- **根因定位**：`backend/src/match/match-query.controller.ts:77` 使用交叉类型 `@Param() params: MatchJobIdParamDto & MatchStudentIdParamDto`，Nest `ValidationPipe` 无法实例化交叉类型做 class-validator 校验，`backend/src/match/dto/match-query.dto.ts:172-176` `MatchStudentIdParamDto` 的 `@IsUUID('all')` 未生效，非法串直穿至 Prisma UUID 列并抛未兜底异常。
- **定性**：**实现缺陷（健壮性 / 500 未兜底，违背 API-9 404 不泄露口径）**。
- **严重级**：**Major（P2）** —— 非法路径参数暴露 500，且不满足 AC-2「不合规一律 404」。
- **建议处理归属**：**BackendDev**；修复方向：定义组合 DTO 类（同时含 `jobId`/`studentId` 的 `@IsUUID('all')`）或显式 `@Param('studentId')` 单参校验，并保持不合规统一 404。

### D-04 `TC-I-T17-026` — API-7 非法字符串 `jobId` 实得 400【Minor / P3，用例预期错误 + 契约缺口】

- **AC**：AC-5；**API**：API-7 `GET /api/match/me/jobs/{jobId}`。
- **复现步骤**：以开启态学生 token 调用 `GET /api/match/me/jobs/not-a-uuid`。
- **期望**（用例）：4 类异常请求均返回 404（Nest 默认错误格式）。
- **实际**：返回 **400** `{"message":["岗位 ID 格式不正确"],"error":"Bad Request","statusCode":400}`（`t3-run-api-2.log:43-46`）。
- **根因定位**：`backend/src/match/dto/match-query.dto.ts:166-170` `MatchJobIdParamDto` `@IsUUID('all', {message:'岗位 ID 格式不正确'})` 属 M1 既有 DTO 校验；API-7 契约错误码仅列 `200/404/401/403`，未明示非法 UUID 路径参数沿用 M1 的 400。
- **定性**：**用例预期错误 + 契约缺口**（非 T17 实现缺陷；同一用例其余 3 项 404 断言与未开启态 404 / 无匹配结果 404 均 PASS，AC-5 核心不受影响）。
- **严重级**：**Minor（P3）**。
- **建议处理归属**：**Tester** 修订 `TC-I-T17-026` 预期为 `400 + 字段级 message`；**BackendDev/Architect** 在 API-7 契约补记「非法 UUID 路径参数 400（M1 既有 DTO 口径）」。

## 回归风险登记项执行情况

| 登记项 | 执行情况 |
| --- | --- |
| 真实库 `migrate deploy` + 回填脚本（AC-1 前提） | ✅ 已执行：4 迁移全应用、`migrate status` up to date；回填首跑 3 行 / 补开 1 人、重跑 0 写入（幂等） |
| `TC-I-040` Worker 隔离（真实 Redis） | ✅ 已执行：Redis `PING: PONG`，`csep.student-match` repeatable job 与 `concurrency=1` 就绪；跨日同 `eventKey` 幂等与三入口并发 CAS 见 `t3-run-api-3.log`；时钟注入样本直调 `StudentMatchScheduler.runDailyScan(now)` 等价路径并留证 |
| `TC-I-037` 兜底异常降级故障注入 | ✅ 已执行：Nest TestingModule `overrideProvider(GraduationMatchService)` 进程内桩，注入 `ensureAutoEnabledForUser` reject → 200 未开启态 DTO 且无通知/审计；解除注入后同一进程恢复 CAS 开启（`t3-evidence-037-fault-injection.log`）；spec 已从 `backend/src` 移出至 `docs/test/JING-5/`，后端 `npm test` 仍为 29/389 |
| SMTP 降级与 `suppressedByPreference` | ✅ 已执行（等价路径）：`StudentMatchMailer` 进程内桩 + 真实 DB 通知账本（`IN_APP/SENT` + `EMAIL/PENDING` + `suppressedByPreference`），覆盖 `TC-F-T17-013/015/027/028`、`TC-I-T17-038/039`；**真实 SMTP 送达待 T20，不在本轮范围** |
| P15 指导页适配（`guidance.service.ts` `userId` 传参修复） | ✅ 已随 S3b 修复并在 `TC-F-T17-026` / `TC-I-T17-034/035` 验证；前端无单测框架，按 AC-6 以 build/lint 验收 |
| 前端 S-B/S-C/S-D（未开启态首拉闪烁、hint 同源、P12 合成 hint） | ✅ `TC-F-T17-029` PASS（CDP + DB 断言） |
| `prisma migrate diff --exit-code` 历史差异 | ⚠️ 存在与 T17 无关的历史 schema 差异（`updated_at` 默认值、`jobs`/`students` 向量索引），见 `t3-evidence-migrate-diff.log`，非 T17 迁移失败；`TC-F-T17-004` 已核对 4 条 T17 迁移与 `migrate status` 一致 |

## 已知限制与范围外

1. **非部署环境**：G2.5 N/A，本报告全部结果来自本地独立 PostgreSQL / Redis / 本机服务，不得当作部署环境自动化 PASS；XMind / 导入 JIRA / Apifox 三 ID 维持 N/A（工作区无凭据与 git/CI）。
2. **SMTP 真实送达**：无外部 SMTP 服务，采用进程内桩 + 真实 DB 账本等价路径；真实邮件投递属 T20 范围。
3. **时钟注入等价路径**：跨 9/1 学年边界（2026-08-31 23:59 vs 2026-09-01 00:00 `Asia/Shanghai`）用调度器 `now` 参数注入执行，非真实系统时间跨日等待；`approveStudent` 按真实时钟自动开启的副作用已在样本中隔离。
4. **未修复缺陷**：D-02、D-03 为当前阻断验收的 Major 实现缺陷，Tester 不修改产品代码，需退回 BackendDev 修复并复测；D-04 建议用例预期修订与契约补记。
5. 工作区无 git/CI，全部改动未提交；T3 执行脚本与证据位于 `docs/test/JING-5/`，未污染 `backend/src`。

## 附件与证据索引

- 主结果：`docs/test/JING-5/t3-results.json`
- 执行日志：`t3-run-api-1.log`、`t3-run-api-2.log`、`t3-run-api-3.log`、`t3-run-ui-1.log`、`t3-run-ui-2.log`、`t3-run-clock.log`、`t3-run-engineering.log`、`t3-execution-trace.log`
- 关键证据：`t3-evidence-server.err.log`（D-03 堆栈）、`t3-evidence-migrate.log`、`t3-evidence-backfill.log`、`t3-evidence-backfill-rerun.log`、`t3-evidence-redis.log`、`t3-evidence-037-fault-injection.log`、`t3-evidence-npm-test-final.log`、`t3-evidence-backend-build.log`、`t3-evidence-backend-lint.log`、`t3-evidence-frontend-build.log`、`t3-evidence-frontend-lint.log`、`t3-evidence-migrate-diff.log`
