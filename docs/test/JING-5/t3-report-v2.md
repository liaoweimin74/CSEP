# T3 验收测试报告（修订版 v2）— JING-5（T17 学生年级字段与匹配开关）

## 整单结论

**PASS**（本地验证模式，69 条逐条执行/复测：**69 PASS / 0 FAIL / 0 BLOCKED**）

- G3 首轮 FAIL 的 4 条缺陷已全部闭环：2 项 Major 实现缺陷（D-02 / D-03）经 BackendDev 修复并复测 PASS；D-04 契约补记 v1.2 与 `TC-I-T17-026` 用例预期同步修订 PASS；D-01 脚本断言过窄已关闭。
- 后端全量 `npm test` **30 suites / 399 tests PASS**（缺陷基线 29 suites / 389 tests，净增 1 suite / 10 tests 单测锁行为）；修复后重启服务复跑接口与功能用例，服务端错误日志无 500/堆栈。
- 本结论为**本地验证模式 PASS**；G2.5 N/A 口径不变，不代表部署环境自动化 PASS，待 Leader 门禁与 TestReviewer 终审。

## 执行模式与环境（显式标注）

| 项 | 说明 |
| --- | --- |
| **G2.5** | **N/A**（G0 定稿 OP-6：工作区无 git/CI、无 `@DevOps` 可触发部署、无 deploy branch 实际提交） |
| **执行模式** | **本地验证模式，非部署环境自动化执行**；由 Leader 评论 `01a2b63e-8b24-73c6-acf7-0b9d272d6580` 明确降级授权，缺陷复测延续同一口径 |
| 数据库 | 独立 PostgreSQL 16 + pgvector 0.8.0，`127.0.0.1:5433/csep`（`prisma migrate deploy` 4 迁移全应用；`db:seed` + `prisma:t17-backfill` 真实执行） |
| 缓存/队列 | 真实 Redis `127.0.0.1:6379`（`PING → PONG`，`csep.student-match` repeatable job `student.match.auto_enable_daily` `Asia/Shanghai 0 1 * * *` 已注册） |
| 服务 | 修复后重启后端 PID 26528 `http://127.0.0.1:3001`（`/health` ok）；前端 Vite PID 21236 `http://127.0.0.1:5173`；Chrome headless CDP PID 28292 `http://127.0.0.1:9222` |
| 时钟口径 | 服务端日期 `2026-12-27`（`Asia/Shanghai`）→ 学年 `Y=2026`、`targetGraduationYear=2027`；跨 9/1 边界用例通过 `StudentMatchScheduler.runDailyScan(now)` + `autoEnableForStudent({...,now})` 注入时钟等价路径执行 |

### 通道摘要与复测范围

| 通道 | 结论 | 证据 |
| --- | --- | --- |
| 功能用例（CDP 真实浏览器交互 + DB 断言） | **PASS**（29/29，本轮复跑 `TC-F-T17-024` 等 13 条） | `t3-run-ui-2-retest.log`、`t3-run-ui-1.log`、`t3-run-clock.log`、`t3-run-engineering.log` |
| 接口用例（真实 HTTP + DB 断言） | **PASS**（40/40，本轮全量复跑 `TC-I-T17-001~040`） | `t3-run-api-1-retest.log`、`t3-run-api-2-retest.log`、`t3-run-api-3-retest.log` |
| 接口用例 TC-I-037 故障注入 | **PASS**（修复后复跑 1/1） | `t3-evidence-037-fault-injection-retest.log` |
| 逐条结果事实源 | **69 PASS / 0 FAIL / 0 BLOCKED** | `t3-results.json`（逐条 status/evidence/at） |

### 本地证据命令与关键输出

| 命令 | 关键输出 |
| --- | --- |
| `npx prisma migrate deploy` + `npx prisma migrate status` | 4 migrations applied；`Database schema is up to date!`（`t3-evidence-migrate.log`） |
| `npm run db:seed` + `npm run prisma:t17-backfill`（含重跑） | 首跑回填 `gradeStage` 3 行、毕业学年补开 1 人、已决跳过 76 人、失败 0；重跑 0 行写入、0 人补开（幂等） |
| `npm test`（后端，修复后全量） | `Test Suites: 30 passed, 30 total`；`Tests: 399 passed, 399 total`（`t3-evidence-npm-test-retest.log`） |
| `npm run lint:check` / `npm run build`（后端） | 0 error / 0 warning；`nest build` 通过（BackendDev 修复回传） |
| `npm run lint` / `npm run build`（前端） | 0 error / `✓ built in 15.59s`（既有 chunk >500 kB 警告） |
| `npx jest --runTestsByPath src/match/t3-fault-injection.spec.ts`（修复后） | `1 passed, 1 total`（`t3-evidence-037-fault-injection-retest.log`） |
| 修复后服务端错误日志 | `t3-evidence-server.err.log` 仅 1 行 MinIO 初始化提示，**无 500 / 无 `Inconsistent column data` 堆栈**（旧失败堆栈留档 `t3-evidence-server-d02-failure.err.log`） |

## AC-1~AC-6 逐条裁决

映射口径来自 [T2 覆盖率评估](mention://doc/c0621454-653e-4cff-8737-cd481679b846)（69/69 用例映射到 AC）。

| AC | 结果 | 映射/执行 | 证据与说明 |
| --- | --- | --- | --- |
| **AC-1**（年级字段、注册与迁移回填） | **PASS** | 9/9 PASS | 真实库 4 迁移、`t17-backfill` 幂等、P02 8 枚举注册落库与 `gradeStage` 回填 |
| **AC-2**（企业端三条件资格过滤、404 不泄露存在性） | **PASS** | 15/15 PASS | D-02 修复后 `TC-I-T17-033` 三态非法 UUID 一律 404 且守卫先于 DB；三条件矩阵、非本企业岗位 404、AC 关联子集复跑全绿 |
| **AC-3**（毕业学年自动开启、通知幂等、opt-out） | **PASS** | 25/25 PASS | D-03 修复后 `TC-I-T17-019` 非布尔四态 400；9/1 跨年边界、CAS 幂等、`eventKey=t17.graduation_auto_enable:2027` 查重、opt-out、偏好关闭分支、故障注入降级全绿 |
| **AC-4**（P11 年级展示/编辑、隐私档位独立） | **PASS** | 16/16 PASS | P11 主数据源 `gradeStage`、API-2/3、学号邮箱不可改、隐私独立与 `privacyHint` 条件返回；同 D-03 修复后全绿 |
| **AC-5**（未开启态双态 DTO、hint、API-7 404） | **PASS** | 12/12 PASS | D-04 契约 v1.2 补记 + `TC-I-T17-026` 预期修订为 400（含『岗位 ID 格式不正确』）后复测 PASS；未开启态双态 DTO、hint、未开启/无匹配结果 404 全绿 |
| **AC-6**（工程质量、可部署与回归） | **PASS** | 4/4 PASS | 后端 30 suites / 399 tests、前后端 build/lint、迁移幂等重部署；`TC-F-T17-004/026`、`TC-I-T17-034/035` |

## 缺陷闭环清单（G3 首轮 FAIL → 修复 → 复测）

| ID / 用例 | 首轮定性 | 修复与契约联动 | 复测证据 | 结论 |
| --- | --- | --- | --- | --- |
| **D-01** `TC-F-T17-004` | 用例预期错误（脚本断言过窄） | 脚本接受幂等重部署 `No pending migrations to apply.` | `t3-run-engineering.log`：`PASS TC-F-T17-004` | **已关闭** |
| **D-02** `TC-I-T17-033` | 实现缺陷（Major P2，交叉类型 `@Param` 校验失效 → 500） | `match-query.controller.ts:81-82` 逐值 `@Param`；`match-query.service.ts:448-449` UUID 守卫先于任何 DB 访问抛 404「未找到该学生的匹配结果」；删 `MatchStudentIdParamDto`；契约 v1.2 API-9 补记非法 UUID 一律 404；`match-query.service.spec.ts` ×2 锁行为（含 `findUnique` 未调用断言） | `t3-run-api-2-retest.log`：`PASS TC-I-T17-033`；`t3-evidence-server.err.log` 无 500/堆栈；后端 `npm test` 30/399 PASS | **已闭环** |
| **D-03** `TC-I-T17-019` | 实现缺陷（Major P2，非布尔 `matchEnabled` 被全局隐式转换放行） | `student.dto.ts:174-182` `@Transform(toClassOnly)` 从 raw body 取原始值，仅真布尔放行，其余由 `@IsBoolean` 400；`main.ts` / `app.module.ts` 全局 ValidationPipe 零改动；新增 `student.dto.spec.ts` ×8（非布尔四态负例、缺失 400、白名单不回退） | `t3-run-api-1-retest.log`：`PASS TC-I-T17-019`（5 invalid bodies=400） | **已闭环** |
| **D-04** `TC-I-T17-026` | 用例预期错误 + 契约缺口（Minor P3） | [API 契约 v1.2](mention://doc/c785026d-d56c-4778-ac51-3d12077b00ef)（revision 7）API-7 补记非法 UUID → 400；[接口用例 v1.2](mention://doc/82828deb-df42-45e0-97f7-bc5844ab6d96)（revision 6，仅修订 `TC-I-T17-026` 预期 404→400，`message` 含『岗位 ID 格式不正确』，36/36 步骤预期 1:1、仅 1 条变化） | `t3-run-api-2-retest.log`：`PASS TC-I-T17-026`（invalid uuid=400） | **已闭环** |

### 复测中额外发现并修正的测试脚本问题（非产品缺陷）

- `TC-I-T17-027` 在多次全量执行后累计达 106 名合规学生，脚本原假设 `pageSize=50` 单页可取全量（`total === items.length`）导致误判 FAIL；已改为分页遍历收集全量 ID 再断言，复测 PASS（`t3-run-api-2-retest.log`）。属测试夹具累积数据适配，非实现缺陷。

## 回归风险登记项执行情况

| 登记项 | 执行情况 |
| --- | --- |
| 真实库 `migrate deploy` + 回填脚本（AC-1 前提） | ✅ 4 迁移全应用、`migrate status` up to date；回填首跑 3 行 / 补开 1 人、重跑 0 写入（幂等） |
| `TC-I-040` Worker 隔离（真实 Redis） | ✅ Redis `PING: PONG`，`csep.student-match` repeatable job 与 `concurrency=1` 就绪；跨日同 `eventKey` 幂等与三入口并发 CAS 见 `t3-run-api-3-retest.log` |
| `TC-I-037` 兜底异常降级故障注入 | ✅ 修复后复跑 Nest TestingModule `overrideProvider(GraduationMatchService)` 进程内桩，注入→200 未开启态 DTO、无通知/审计；解除注入→恢复 CAS 开启；spec 已移出 `backend/src`，产品源码树无测试污染 |
| SMTP 降级与 `suppressedByPreference` | ✅ 等价路径（`StudentMatchMailer` 进程内桩 + 真实 DB 账本）；覆盖 `TC-F-T17-013/015/027/028`、`TC-I-T17-038/039`；**真实 SMTP 送达待 T20，不在范围** |
| P15 指导页适配（`guidance.service.ts` `userId` 传参修复） | ✅ 已随 S3b 修复并在 `TC-F-T17-026` / `TC-I-T17-034/035` 验证 |
| 前端 S-B/S-C/S-D（未开启态首拉闪烁、hint 同源、P12 合成 hint） | ✅ `TC-F-T17-029` PASS（CDP + DB 断言） |
| `prisma migrate diff --exit-code` 历史差异 | ⚠️ 与 T17 无关的既有 schema 差异（`updated_at` 默认值、`jobs`/`students` 向量索引），见 `t3-evidence-migrate-diff.log`，非 T17 迁移失败 |
| D-02/D-03 修复边界 | ✅ `main.ts`/`app.module.ts`/`package.json` 零改动、前端未触碰；后端 `npm test` 30 suites / 399 tests 无回退 |

## 已知限制与范围外

1. **非部署环境**：G2.5 N/A，全部结果来自本地独立 PostgreSQL / Redis / 本机服务，不得当作部署环境自动化 PASS；XMind / 导入 JIRA / Apifox 三 ID 维持 N/A。
2. **SMTP 真实送达**：无外部 SMTP 服务，采用进程内桩 + 真实 DB 账本等价路径；真实邮件投递属 T20 范围。
3. **时钟注入等价路径**：跨 9/1 学年边界用调度器 `now` 参数注入执行，非真实系统时间跨日等待；`approveStudent` 真实时钟副作用已在样本中隔离。
4. 工作区无 git/CI，全部改动未提交；T3 脚本、证据与修订版用例位于 `docs/test/JING-5/`，`backend/src` 仅含 BackendDev 的修复源码与 2 个 spec。

## 附件与证据索引

- 主结果：`docs/test/JING-5/t3-results.json`
- 复测日志：`t3-run-api-1-retest.log`、`t3-run-api-2-retest.log`、`t3-run-api-3-retest.log`、`t3-run-ui-2-retest.log`、`t3-evidence-037-fault-injection-retest.log`、`t3-evidence-npm-test-retest.log`、`t3-evidence-server.err.log`（旧失败堆栈：`t3-evidence-server-d02-failure.err.log`）
- 用例与契约：`test_cases_api.json`（v1.2，仅 TC-I-T17-026 修订）、`api-cases.md`；[API 契约 v1.2](mention://doc/c785026d-d56c-4778-ac51-3d12077b00ef)（revision 7）、[接口用例 v1.2](mention://doc/82828deb-df42-45e0-97f7-bc5844ab6d96)（revision 6）
