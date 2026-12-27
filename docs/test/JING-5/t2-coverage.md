# T2 覆盖率评估 — JING-5（T17 学生年级字段与匹配开关）

## 结论
**评估完成** — 以 G3 汇合门禁 PASS 后的最终实现（后端 9 源码 + 6 spec 返工、前端 10 文件交付）为分母，对照 T1 v0.3.1（27 条）+ 接口用例 v1.1（36 条）完成静态缺口评估；AC-1~AC-6 全部「已覆盖」，新增 T2 补充用例 6 条（功能 2 / 接口 4），无 AC 实现缺口。本结论为 T2 静态评估，**不等同于验收 PASS/FAIL**；T3 按 G2.5 显式 N/A 走本地验证模式（无部署环境 URL，不执行环境自动化，禁止本地 mock 替代）。

## 材料（评论拼接 5 项齐全）
| 项 | 来源 |
| --- | --- |
| 1. 带编号 AC- 原文 | G0 首轮评论 `01a2b541-954f-7327-a112-8ddcc86c43db`（AC-1~AC-6）+ G0 定稿 `01a2b54a-d05e-7575-b070-1e07186ff437`（OP-1 更新 AC-3 学年口径） |
| 2. T1 用例集 | [JING-5 功能用例 v0.3.1](mention://doc/70f94a80-fe07-4882-b459-d9dc8e8f1399)（revision 4；Confluence 在本工作区不可用，以 Multica 工作区文档为主副本，T1 终审 Pass 见评论 `01a2b5d0-70ce-7cd7-bc33-2ca4676c9b1d`）；附件 `test_cases.json`（27 条，`api: []`） |
| 3. G2 / G3 PASS 证据 | G2 汇合 PASS `01a2b5d8-5310-799b-86a3-d8902b4ae8e6`；G3 汇合 PASS `01a2b634-dc07-7d37-be38-45e9138ed410`（三分支均双层收口）；接口用例 TestReviewer 第 2/3 轮 Pass `01a2b634-1c13-7468-8319-55c743b8e6f0`；后端第 2/3 轮终判 PASS `01a2b631-be42-7a1e-a917-8d843f9667d1`；前端第 1/3 轮 PASS `01a2b611-d028-784b-87e5-d4d7b08c2b17` |
| 4. 前后端变更 | **无 SHA / MR**（OP-6：工作区无 git/CI，变更以评论文件表为准）：后端首交 `01a2b5f7-d0ec-7476-a4cb-b688847c1934`（12 新增 + 8 修改源码 + 5 spec + `package.json` script）+ 返工 `01a2b62a-83e9-7226-a7b1-177d6cad69cb`（9 源码 + 6 spec：B-1~B-3、S-1~S-6、P15 传参）；前端 `01a2b602-1c3b-718c-ade2-ae2409bc9489`（10 文件，新增 `api/student.ts`）；禁改三文件 mtime 仍为 M1 基线期 |
| 5. 实现后 API 契约 | [API 契约 v1.1](mention://doc/c785026d-d56c-4778-ac51-3d12077b00ef)（revision 2，BackendReviewer 第 2/3 轮 PASS）+ `docs/backend/JING-5/openapi.json` 1.1.0；[接口用例 v1.1](mention://doc/82828deb-df42-45e0-97f7-bc5844ab6d96)（revision 2，36 条） |

## AC 覆盖评估（AC × 功能用例 × 接口用例 × 后端单测 × 前端落点）
| AC- | T1 v0.3.1 功能用例 | 接口用例 v1.1 + T2 增量 | 后端单测 / 实现证据 | 前端落点 | 状态 |
| --- | --- | --- | --- | --- | --- |
| **AC-1** 迁移可部署 + 注册页可选年级落库 | TC-F-T17-001~005 | API-1 `TC-I-001~004`；M1-R1 `TC-I-005/007/010` | `migration.sql` 幂等 DDL；`academic-year.spec`(9)、`grade-stage.spec`(4)、`grade-stage-backfill.spec`(4，B-3 游标分页)、`student.service.spec`(12) | `StudentRegisterPage.tsx` 8 值必选下拉；`BasicEducationTabs.tsx` 年级可编辑 | **已覆盖**（真实库 `migrate deploy` 与回填脚本执行属 T3 本地验证） |
| **AC-2** 低年级不出现在企业推荐列表；合规提前开启后可见 | TC-F-T17-009/012/016/017/018/023/024 | API-8 `TC-I-027~030`、API-9 `TC-I-031~033`；T2 `TC-I-040`（三入口并发） | `match-eligibility.spec`(5)、`match-processor.spec`(23)、`match-query.service.spec`(16，企业侧三条件与 404 不泄露存在性)、`graduation-match.service.spec`(20) | `StudentPrivacyPage.tsx` 独立开关 + opt-out 确认；`JobDetailPage.tsx` 引导态 | **已覆盖** |
| **AC-3** 毕业学年自动开启 + 站内/邮件通知不重复（学年口径 9 月起、Asia/Shanghai） | TC-F-T17-006~015、027；T2 `TC-F-T17-028` | API-4 `TC-I-011~014`、API-5 `TC-I-015~019`；T2 `TC-I-037/038/039/040` | `academic-year.spec`(9)、`graduation-match.service.spec`(20，含 B-2 事务原子性)、`student-match.scheduler.spec`(11，S-5/S-6)、`student-match.mailer.spec`(4，S-2 并发闸门)；B-1 三入口接线 `match-query.service.ts:247-267` | `StudentPrivacyPage.tsx` 系统自动开启 Tag + `matchEnabledAt` | **已覆盖**（通知偏好关闭分支与 B-1 降级/Worker 隔离由 T2 增量补齐） |
| **AC-4** P11 年级可维护、学号/邮箱不可改；P12 隐私与开关独立且实时重算 | TC-F-T17-021~025 | API-2/M1-R1 `TC-I-005/006/007/010`、API-3 `TC-I-007~010`、API-5 `TC-I-015~019` | `resume.service.spec`(18)、`privacy.service.spec`(9)、`student.service.spec`(12)、DTO 白名单 400 | `BasicEducationTabs.tsx` disabled 只读；`StudentPrivacyPage.tsx` 开关与隐私两卡独立、`privacyHint` 原文透出 | **已覆盖** |
| **AC-5** 未开启态展示相近岗位 + 提示文案、不计匹配度 | TC-F-T17-019/020；T2 `TC-F-T17-029` | API-6 `TC-I-020~023/036`、API-7 `TC-I-024~026`；T2 `TC-I-037` | `match-query.service.spec`(16，未开启态 4 字段 null + `publishedJobWhere` + MATCH 降级 + 404 不查 `match_results`)、`guidance.service.spec`(5，P15 `userId` 传参修复) | `StudentJobsPage.tsx` hint 条 + 隐藏匹配度；`RoleDashboardPage.tsx` null 守卫；`JobDetailPage.tsx` 404 引导态 | **已覆盖** |
| **AC-6** backend build/lint/单测、frontend build/lint 全过 | TC-F-T17-004/026 | —（构建门禁，非接口场景） | `npm run build` / `lint:check` / `npm test` **29 suites / 389 tests 全过**（Leader `01a2b62b`、BackendReviewer `01a2b631` 独立复跑）；前端 `npm run build` / `npm run lint` 0 error（Leader `01a2b603`） | 禁改三文件零改动、依赖零新增 | **已覆盖**（无 git/CI，按 OP-6 以本地验证为证据；e2e 落库不适用） |

## 模块维度覆盖
| 模块 | 功能用例 | 接口用例 | 后端单测 | 结论 |
| --- | --- | --- | --- | --- |
| 学生认证/注册与年级落库 | TC-F-001~005 | API-1 `TC-I-001~004` | `student.service.spec`、`grade-stage.spec`、`grade-stage-backfill.spec` | 已覆盖 |
| 基本信息与隐私开关（P11/P12） | TC-F-021~025 | API-2/3 `TC-I-005~010`、API-5 `TC-I-015~019` | `resume.service.spec`、`privacy.service.spec`、`graduation-match.service.spec` | 已覆盖 |
| 毕业学年判定与自动开启 | TC-F-006~015、027；T2-028 | API-4 `TC-I-011~014`；T2-038/039/040 | `academic-year.spec`、`graduation-match.service.spec`、`student-match.scheduler.spec`、`student-match.mailer.spec` | 已覆盖（T2 补通知偏好） |
| 学生端匹配结果双态（P13/P14） | TC-F-019/020；T2-029 | API-6 `TC-I-020~023/036/037`、API-7 `TC-I-024~026` | `match-query.service.spec`、`guidance.service.spec` | 已覆盖（T2 补 B-1 降级 + 首拉回归） |
| 企业推荐资格与不合规 404 | TC-F-009/012/016~018/023/024 | API-8 `TC-I-027~030`、API-9 `TC-I-031~033` | `match-eligibility.spec`、`match-processor.spec`、`match-query.service.spec` | 已覆盖 |
| 构建、迁移与边界合规 | TC-F-004/026 | 通用约定 `TC-I-034/035` | 全量 29 suites / 389 tests；`migration.sql` | 已覆盖 |

## 用例补充清单
| ID | 动作 | 必须? | 说明 |
| --- | --- | --- | --- |
| T1 v0.3.1 `TC-F-T17-012` | 修订 | 是（T1 终审 Minor-1） | `user.status=PENDING` → `PENDING_REVIEW`（`AccountStatus` 合法枚举） |
| T1 v0.3.1 `TC-F-T17-018` | 修订 | 是（T1 终审 Minor-1） | `S_INACTIVE（PENDING+...）` → `PENDING_REVIEW` |
| T1 v0.3.1 `TC-F-T17-024` | 修订 | 可选（T1 终审 Minor-3） | 预期 3 补 `match_auto_enabled=false` 断言 |
| `TC-F-T17-028` | T2 新增 | 是（T1 终审 Minor-4） | `notifyInApp`/`notifyEmail` 偏好关闭分支：站内跳过、EMAIL 必备账本 `suppressedByPreference`、eventKey 查重有效 |
| `TC-F-T17-029` | T2 新增 | 否（FrontendReviewer S-B/S-C/S-D 回归） | 未开启态首拉闪烁按最终态断言、hint 同源与 P12 合成 hint 口径 |
| `TC-I-T17-037` | T2 新增接口 | 是（TestReviewer 关注点②） | B-1 兜底异常降级分支故障注入：`ensureAutoEnabledForUser` 抛错仅 WARN、返回未开启态 DTO |
| `TC-I-T17-038` | T2 新增接口 | 是（T1 终审 Minor-4 接口化） | `notifyInApp=false + notifyEmail=true` 站内 0 条 + EMAIL PENDING 账本 + opt-out 幂等 |
| `TC-I-T17-039` | T2 新增接口 | 是（T1 终审 Minor-4 接口化） | `notifyInApp=true + notifyEmail=false` 站内 SENT 1 + EMAIL 账本 `suppressedByPreference=true`、不真实投递 |
| `TC-I-T17-040` | T2 新增接口 | 是（TestReviewer 关注点①） | 定时 Worker 隔离 + 三入口并发 CAS 幂等；T3 环境侧须独立 Redis/Worker，T2 只写用例 |
| 未新增（登记） | 不新增理由 | — | API-6 示例 hint 已在契约 v1.1 统一；S-A/S-D 注释类建议与 `vitest.config.ts` M1 残留不属 T17 用例缺口；前端无单测框架依据 AC-6「build/lint 即可」成立（OP-5 禁新依赖） |

## 需新接口用例
**有（4 条，已落盘）**：`GET /api/match/me/jobs`（`TC-I-T17-037` 故障注入降级）、`GET /api/students/me/match-status`（`TC-I-T17-038/039` 通知偏好）、`csep.student-match repeatable job + API-4/API-6`（`TC-I-T17-040` 三入口并发）。写入端：`docs/test/JING-5/t2-additional-cases.md` + `test_cases_t2.json`；Apifox 项目/环境/场景 ID = N/A（工作区未接入 Apifox 凭据，不导入）。

## 回归风险与 T3 移交
1. **G2.5 N/A（OP-6）**：无部署 URL，T3 退化为本地验证模式；禁止本地 mock 替代部署环境。AC-1 的 `pg_enum`/库列核对、幂等迁移与回填脚本真实库执行、定时 Worker 真实 Redis 消费须在 T3 本地验证中逐条留证，未执行前不得判验收通过。
2. **TC-I-T17-040 定时 Worker 隔离**：T3 环境侧须确保 `csep.student-match` Worker（concurrency=1）与同环境其他任务隔离，避免并发干扰 CAS 断言（TestReviewer 关注点①）。
3. **TC-I-T17-037 故障注入**：需 T3 提供 `ensureAutoEnabledForUser` 抛错/超时注入开关，验证 WARN 不阻断与恢复后自动开启（TestReviewer 关注点②）。
4. **邮件通道（RISK-3）**：SMTP 未配置时按 `IN_APP SENT + EMAIL PENDING(errorMessage)` 降级，`notifyEmail=false` 时账本带 `suppressedByPreference=true`；真实送达须 T20 接线后复核。
5. **前端 S-B/S-C/S-D 与无前端单测**：未开启态首拉闪烁按最终态断言；hint 与 P12 合成文案已在 `TC-F-T17-029` 固化；双态渲染、opt-out 文案、hint 口径靠 T3 UI 自动化覆盖（本工作区无前端测试框架，未引入新依赖）。
6. **P15 连带适配**：`guidance.service.ts` `student.id`→`userId` 传参修复已随 S3b 固化（含反向断言）；`RoleDashboardPage`/`api/guidance.ts` 为契约 nullable 最小适配，T3 回归时留意 P10/P15 空态。

## 自动化入库（MULTICA.md §2）
- 工作区无 `MULTICA.md §2`、无 Apifox 项目/环境/场景 ID、无 git/CI → UI Playwright e2e 路径与 API manifest 落库 **不适用（N/A，理由：无对应配置与凭据，不臆造路径）**；T2 产出以 Multica 工作区文档 + JSON 附件形式交付，待有环境与凭据后按 T3 执行与落库。
