# 技术设计 — JING-5 T17 学生年级字段与匹配开关

| 字段 | 值 |
| --- | --- |
| **创建者** | Architect-liaoweimin |
| **创建时间** | 2026-12-27 10:24 |
| **修订时间** | 2026-12-27 12:10 |
| **版本** | v0.3 |
| **状态** | 评审中（第 3 / 3 轮复审待评审） |
| **JIRA** | JING-5（T17，父 JING-4） |
| **上游 PRD** | 《学生就业平台-需求规格说明书-v1.5》（本地 `学生就业平台-需求规格说明书-v1.5.md`，§2.3/§3/§6 F1-01、F2-01、F2-08、F12-04/§6A P02、P11、P12、P17/§7 Student/§8/§9；无 Confluence 页面）；G0 定稿见 JING-5 评论 `01a2b54a-d05e-7575-b070-1e07186ff437` |
| **关联 T1 用例** | [JING-5 T1 功能用例 — T17 学生年级字段与匹配开关](mention://doc/70f94a80-fe07-4882-b459-d9dc8e8f1399)（v0.2，27 条，`TC-F-T17-001`~`026` + `027`，revision 2） |
| **deploy branch** | `release/JING-5-t17-grade-match-switch`（逻辑声明；OP-6：无 git/CI，G2.5 N/A） |

## 理解

系统当前为 M1 已验收基线（NestJS 10 + Prisma 6.19.3 + PostgreSQL 16/pgvector + BullMQ + React/Antd）：学生注册与审核（`backend/src/student/student.service.ts`）、结构化简历与基本信息（`resume.service.ts`）、三档隐私（`privacy.service.ts`）、匹配流水线与资格判定（`backend/src/match/queue/match-processor.ts`、`match-query.service.ts`）、站内通知表 `Notification` 与 SMTP 邮件器（`backend/src/auth/password-reset.mailer.ts`，未配 `SMTP_HOST` 时仅日志）均已落地。

T17 在 M1 上增量引入「培养阶段/年级」与「匹配开关」，使在读生与应届生同平台注册、低年级默认不参与企业双向匹配、毕业学年按**毕业年份 + 一般学年**口径自动开启并通知、可手动提前开启/随时关闭，隐私档位与匹配开关独立，切换后匹配实时重算。

### G0 定稿口径（必须逐条落实，不得自行改写）

- **OP-1（人类明示）**：按毕业年份判定，区分一般学年与自然年。默认 `academicYearStartMonth=9`，学年 Y 为 9/1~次年 8/31，`Y = (month >= 9 ? year : year - 1)`；自动开启条件 `graduationYear == Y + 1`（非 `== 当前自然年`）。例：2026-07 → 2026 届开启；2026-09 → 2027 届开启。培养阶段 `gradeStage` 仅用于 F12 分年级指导展示，**不作为开关判据**（博士不一律开启、大四年份不符不开启）。每日定时扫描 + 学生端惰性兜底，幂等去重。
- **OP-2（Leader 收敛）**：开关与隐私档位独立；手动开启后若非「对企业可见」则提示引导切换隐私；学生可随时关闭并留痕（§9 可撤回）。**v0.2 补强（REV-1）**：同毕业学年内手动关闭后不再自动重开、不重复通知。
- **OP-3**：T17 完成站内通知 + 邮件投递事件/接口，复用现有 mailer；T20 网关未接入前仅站内 + 邮件记待发，T20 接线后无需返工。
- **OP-4**：按学历/入学/毕业年份回填存量 `gradeStage`；毕业学年且「对企业可见」者同步开启开关并补发一次通知，其余默认关闭。
- **OP-5**：扩边界至 `backend/src/student` + `backend/src/match` 资格钩子 + 通知模块，前端增补 `student-privacy` / `student-jobs` 及 api 层；**禁改** `backend/src/app.module.ts`、`frontend/src/App.tsx`、`frontend/src/layouts/BasicLayout.tsx`。Leader 已确认允许 `app.config.ts` 增配置项、`package.json` 增 script（无新依赖）。UI 设计 N/A（沿用 P02/P11/P12 原型，仅表单增项）。
- **OP-6**：逻辑 deploy branch `release/JING-5-t17-grade-match-switch`；无 git/CI，G2.5 显式 N/A，以本地 build/lint/单测/迁移验证为证据。

### RISK-1 核对结论（已实证）

| 核对项 | 现状 | 结论 |
| --- | --- | --- |
| `backend/prisma/schema.prisma` | 已由 `.t17-schema-patch.js` 写入 `enum TrainingStage`（8 值，`@@map("training_stage")`，L79-91）、Student 字段 `gradeStage`（默认 `BACHELOR_1`，L316）、`matchEnabled`（默认 `false`，L318）、`matchEnabledAt`（`Timestamptz(3)?`，L320）、`matchAutoEnabled`（默认 `false`，L322）、`@@index([matchEnabled])`（L339） | 字段口径与 G0 一致，**保留该 schema 定义，不再重复打补丁** |
| `backend/prisma/migrations` | 仅 3 个 M1 迁移（`20260101000000_init`、`20260102000000_application_active_unique`、`20260103000000_password_reset_tokens`），`init` 中无 `training_stage` 类型与 4 个列 | **存在 schema↔迁移漂移，必须补 T17 迁移 SQL**（AC-1 / `TC-F-T17-004` 优先项） |
| `backend/node_modules/.prisma/client/index.d.ts` | 已生成包含上述字段/枚举的类型 | Prisma Client 已可见新字段，但数据库缺列；若先写业务代码再迁移会在运行期报列不存在，**迁移必须先于业务实现部署** |
| `backend/src/**` 与 `frontend/src/**` | 对 `gradeStage` / `matchEnabled` / `TrainingStage` 零引用 | 无服务代码/单测/表单落地，需从零实现 |

## 非目标

- 不做 P17 就业早知道页面 UI（归 T25）；本任务仅由后端提供开关状态与提示口径。
- 不做 T20 邮件/短信通知网关与通知偏好中心改造；邮件仅复用现有 `nodemailer` 配置 + `notifications` 邮件待发事件。
- 不做 UI 视觉设计（UI 设计 N/A，沿用 P02/P11/P12 原型，仅表单增项）。
- 不修改 `backend/src/app.module.ts`、`frontend/src/App.tsx`、`frontend/src/layouts/BasicLayout.tsx`（协调会话 T27 统一接线）；新增 Provider 以模块内导出 + 接线说明交付。
- 不修改产品范围、业务规则、字段口径（归 G0 定稿）。
- 不引入 Git/CI、不新增 npm 依赖（定时任务复用已有 BullMQ，学年时间计算复用 Node `Intl` 内置 API）。

## 建议改动

最小可行方案：**保留已打补丁的 schema，只补 1 个可重复部署的迁移 SQL + 1 个幂等回填脚本；抽出 1 个纯学年判定函数与 1 个资格判定函数作为单一事实源；以「同毕业学年 `eventKey` 查重 + Student 行 CAS + 单事务事件落库」保证自动开启与通知幂等；在既有触发钩子上增补 `matchEnabled` 条件**。

### 1. Prisma 迁移与存量回填（RISK-1 / OP-4 / AC-1）

新增 `backend/prisma/migrations/20260401000000_t17_grade_match_switch/migration.sql`：

- 幂等创建枚举 `training_stage`（PG16 无 `CREATE TYPE IF NOT EXISTS`，用 `DO $$ ... IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'training_stage') ... END $$` 兼容残留手工库）。
- `ALTER TABLE "students" ADD COLUMN IF NOT EXISTS` 4 列：
  - `"grade_stage" "training_stage" NOT NULL DEFAULT 'BACHELOR_1'`
  - `"match_enabled" BOOLEAN NOT NULL DEFAULT false`
  - `"match_enabled_at" TIMESTAMPTZ(3)`
  - `"match_auto_enabled" BOOLEAN NOT NULL DEFAULT false`
- `CREATE INDEX IF NOT EXISTS "students_match_enabled_idx" ON "students" ("match_enabled");`
- 迁移仅做 DDL，**不在迁移中做邮件/通知副作用**；存量回填由独立可重跑脚本 `backend/prisma/t17-backfill.ts` 执行（在 `prisma migrate deploy` 之后）：
  - 回填 `gradeStage`：按 `degree` + 当前学年目标毕业年份计算 `remaining = graduationYear - (Y + 1)`：
    - `BACHELOR`：remaining ≤ 0 → `BACHELOR_4`；1 → `BACHELOR_3`；2 → `BACHELOR_2`；其余 → `BACHELOR_1`
    - `MASTER`：remaining ≤ 0 → `MASTER_3`；1 → `MASTER_2`；其余 → `MASTER_1`
    - `DOCTORATE` → `DOCTORATE`；`ASSOCIATE` 无对应枚举，兜底 `BACHELOR_1` 并记日志（RISK-8 / DECISION-5）
  - 对 `ACTIVE + VISIBLE_TO_ENTERPRISE + graduationYear == Y + 1 + matchEnabled=false` 的存量学生，复用 `GraduationMatchService.autoEnableForStudent()` 开启开关并补发一次站内 + 邮件事件；其余存量保持 `matchEnabled=false`、不补发通知（与 OP-4、`TC-F-T17-005` 一致）。
  - 脚本幂等：以 CAS 与 `notifications.metadata.eventKey` 去重，重跑不会重复开启/重复通知；新增 `npm run prisma:t17-backfill`（仅 `package.json` scripts 增项，不改依赖；按 OP-5 已确认允许）。

### 2. 学年判定纯函数与配置约束（OP-1 / BR-3 / SUG-4）

新增 `backend/src/student/academic-year.ts`（纯函数、可注入时钟，便于 T1 时间边界用例）：

```ts
export interface AcademicYearConfig { startMonth: number; timeZone: string; } // 默认 9, 'Asia/Shanghai'

export function getAcademicYearParts(now: Date, cfg?: Partial<AcademicYearConfig>):
  { startYear: number; targetGraduationYear: number; startMonth: number; timeZone: string };

export function isGraduationAcademicYear(graduationYear: number, now: Date, cfg?): boolean;
```

- 用 `Intl.DateTimeFormat('en-US', { timeZone: cfg.timeZone, year: 'numeric', month: '2-digit' })` 从 `Date` 提取配置时区下的年/月（避免服务器 UTC 与 UTC+8 跨日偏差），`Y = month >= startMonth ? year : year - 1`，目标毕业年份 `Y + 1`。
- 配置加到 `backend/src/config/app.config.ts`：`academicYearStartMonth`（`ACADEMIC_YEAR_START_MONTH`，默认 9，启动校验 1~12 整数）、`academicYearTimezone`（`ACADEMIC_YEAR_TIMEZONE`，默认 `Asia/Shanghai`，启动校验 `Intl` 合法时区）。
- **SUG-4 约束**：`target = Y + 1` 仅在 `startMonth = 9` 时具备 G0/v1.5 的「毕业学年」业务语义。生产环境固定 `academicYearStartMonth=9`；非 9 月（如 T1 `TC-F-T17-008` 的 `startMonth=8`）仅作为**可配置性测试/区域日历运维配置**，其 `targetGraduationYear` 为公式派生键，不代表经 PM 确认的新业务口径；应用启动时若 `startMonth !== 9` 输出 WARN 日志，上线前须 PM/Leader 确认。
- 校验：`2026-08-31 23:59:59 +08` → `Y=2025, target=2026`；`2026-09-01 00:00:00 +08` → `Y=2026, target=2027`；`startMonth=8` 时 `2026-08-05` → `Y=2026, target=2027`（`TC-F-T17-008`，测试时钟统一标注 `Asia/Shanghai`）。

### 3. 毕业学年自动开启：状态机、学年维度查重与通知字段（REV-1 / SUG-1）

新增 `backend/src/student/graduation-match.service.ts` + `backend/src/student/student-match.mailer.ts`。

- **作用范围（DECISION-1）**：`user.status='ACTIVE' AND privacyLevel='VISIBLE_TO_ENTERPRISE' AND graduationYear == targetGraduationYear`。非 ACTIVE（`PENDING_REVIEW`/`REJECTED`/`DISABLED`）与非「对企业可见」学生**不自动开启、不发该通知**（既吻合 OP-4/`TC-F-T17-005`，又防 RISK-2 泄漏）；其对开关的手动控制仍由 OP-2 独立机制提供，`privacyHint` 仅用于手动开启场景。
- **单一幂等键（零 schema 变更）**：`eventKey = t17.graduation_auto_enable:<targetGraduationYear>`，写入 `notifications.metadata.eventKey`。`notifications` 表已有 `userId` 前缀索引，按 `userId + metadata.path=['eventKey']` 过滤无需新增表/列/索引（与 DECISION-3 一致）。该键是「每（学生，毕业目标学年）至多一次自动开启事件」的持久化账本，**校内通知与邮件事件共用同一 eventKey**。
- **事务内先后顺序（并发 CAS 顺序）**：

```ts
// 单学生原子开启：now 可注入；targetGraduationYear 由 academic-year.ts 计算
await prisma.$transaction(async (tx) => {
  // ① 学年维度查重（必须早于 CAS）：同毕业学年已发过自动开启事件或已手动关闭写入 opt-out 事件 → 永不重开
  const exists = await tx.notification.findFirst({
    where: { userId, type: 'SYSTEM', metadata: { path: ['eventKey'], equals: eventKey } },
    select: { id: true },
  });
  if (exists) return { enabled: false, reason: 'ALREADY_DECIDED_THIS_ACADEMIC_YEAR' };

  // ② Student 行 CAS：PostgreSQL 行锁串行化并发调用，败者重评 WHERE 后 count=0
  const cas = await tx.student.updateMany({
    where: { id: studentId, matchEnabled: false, graduationYear: targetGraduationYear,
             privacyLevel: 'VISIBLE_TO_ENTERPRISE', user: { status: 'ACTIVE' } },
    data: { matchEnabled: true, matchAutoEnabled: true, matchEnabledAt: now },
  });
  if (cas.count === 0) return { enabled: false, reason: 'NOT_ELIGIBLE_OR_ALREADY_ENABLED' };

  // ③ 同事务写入通知事件与审计（SMTP 实际发送在事务提交后，避免长事务持锁，见 §5）
  //    - IN_APP（notifyInApp=true）：title/content 必填，deliveryStatus=SENT，sentAt=now
  //    - EMAIL 事件行（必备账本）：notifyEmail=true 且 SMTP 已配 → PENDING→提交后 SENT；
  //      否则 PENDING + metadata.suppressedByPreference / errorMessage，T20 接线后按 eventKey 与偏好补发
  //    - auditLog：action='student.match.auto_enable'，actorId=null，actorRole=null，result='SUCCESS'
  return { enabled: true, reason: null };
}, { timeout: DB_TX_TIMEOUT_MS });
if (enabled) matchQueue.enqueueStudentChanged(studentId, 'student.match.auto_enable');
```

- **并发与幂等证明**：定时扫描与 `GET match-status` / `GET /match/me/jobs` 惰性兜底、回填脚本同时命中同一学生时，① 事务内先查 `eventKey`；② `updateMany` 在 `match_enabled=false` 上取行锁，仅一个事务可翻转成功，其余重评 WHERE 得 `count=0`，不会写第二条通知；③ 提交后 `enqueueStudentChanged` 使用稳定 `studentCalculateJobId(studentId)`，重复入队合并为至多一个待处理任务。若手动关闭与自动开启并发：首次自动开启已写 `eventKey`，关闭后的重开请求被 ① 拦截。**「仅手动提前开启后关闭，则本次毕业学年首次自动开启事件允许发生一次」仅指该关闭发生于毕业学年之前（`PUT match-enabled(false)` 当时不在毕业学年、未写 opt-out 标记）**；毕业学年内的手动关闭一律按 S1 写同键 `MANUAL_DISABLE_OPT_OUT` 标记、按 S2 不重开（与状态机表互为唯一口径，消除 v0.2 字面歧义，SUG-5）。对照单测两条：① 毕业学年前手动开启→关闭→进入毕业学年，自动开启恰一次且站内通知恰 1 条；② 毕业学年内手动开启→关闭（写 opt-out）→次日定时扫描 + `GET match-status` 惰性兜底，均不重开、不新增通知、重复关闭不新增标记（`TC-F-T17-014/024` 断言细化）。
- **跨学年语义**：`eventKey` 内含 `targetGraduationYear`，按学年天然隔离；`graduationYear == Y + 1` 对固定 4 位毕业年份每个自然学年只成立一次，跨学年后不再命中自动开启。若运维调整 `academicYearStartMonth` 导致 `targetGraduationYear` 变化（SUG-4），视为新学年键需重新判定并输出 WARN；业务上生产固定 `startMonth=9`。
- **通知与审计必填字段（SUG-1，依据 `schema.prisma`：`Notification.title @db.VarChar(200)`、`content @db.Text` 均 NOT NULL；`AuditLog.result: AuditResult` 必填）**：

| 通道 / 记录 | title / action | content / reason 口径 | 其他必填与 metadata |
| --- | --- | --- | --- |
| 站内 `IN_APP` | `毕业学年匹配已自动开启` | `你已进入毕业学年，企业双向匹配已自动开启，请尽快完善简历资料以提升匹配效果。` | `type=SYSTEM`、`channel=IN_APP`、`deliveryStatus=SENT`、`sentAt=now`；`metadata={ eventKey, trigger:'GRADUATION_YEAR', academicYear:Y, graduationYear:target, reminder:'完善资料' }` |
| 邮件事件 `EMAIL` | `毕业学年匹配已自动开启` | `你已进入毕业学年，企业双向匹配已自动开启，请登录学生就业平台完善简历资料。` | `type=SYSTEM`、`channel=EMAIL`、`deliveryStatus=SENT/PENDING`；同上 `eventKey`；未配 SMTP 时 `errorMessage='SMTP_HOST 未配置或 T20 未接入'` |
| 审计（自动开启） | `student.match.auto_enable` | `毕业学年自动开启匹配（target=<targetGraduationYear>）` | `result:'SUCCESS'`、`actorId:null`、`actorRole:null`、`targetType:'student'`、`targetId:studentId`、`detail={ eventKey, trigger, academicYear, graduationYear }` |
| 审计（手动开关） | `student.match.manual_enable` / `student.match.manual_disable` | `手动开启/关闭企业双向匹配` | `result:'SUCCESS'`、`actorId:userId`、`actorRole:'STUDENT'`、`targetType:'student'`、`targetId:studentId`、`detail={ eventKey?, trigger:'MANUAL' }` |
| 关闭 opt-out 标记（毕业学年内手动关闭时写，SUG-6 查重） | `已关闭企业双向匹配` | `你已关闭企业双向匹配，本毕业学年（<targetGraduationYear> 届）不再自动开启；如需参与可手动重新开启。` | `type=SYSTEM`、`channel=IN_APP`、`deliveryStatus=SENT`、`metadata={ eventKey: t17.graduation_auto_enable:<targetGraduationYear>, trigger:'MANUAL_DISABLE_OPT_OUT' }`；**写入前按 `userId + metadata.eventKey + trigger='MANUAL_DISABLE_OPT_OUT'` 查重，每学年至多 1 条**（同一学年反复手动开关不产生多条用户可见通知）；零 schema 变更持久化「本学年不自动重开」 |

- **惰性兜底**：`ensureAutoEnabledForUser(userId, now?)` 在以下入口调用（均在 OP-5 边界内）：
  - `GET /api/students/me/match-status`（学生端页面加载时调用，含登录进入学生中心）
  - `GET /api/match/me/jobs`（学生推荐岗位查询）
  - `StudentService.approveStudent()` 审核通过即时兜底（见 §6 / SUG-3）
  - 惰性兜底同样只调用 `autoEnableForStudent`，因此与定时任务并发也幂等（`TC-F-T17-010`）。

### 4. 定时扫描唯一宿主、Worker 触发链路与调度生命周期（REV-2 + REV-5）

**锁定唯一宿主**：`backend/src/student/student-match.scheduler.ts`（`StudentMatchScheduler`）+ `backend/src/student/student-match.queue.ts`（独立轻量 BullMQ Queue + **最小 Worker**，队列名 `csep.student-match`，模块内装配，不改 `app.module.ts`）。M1 的 `MatchQueueService` 自管 `Queue`/`Worker`（`csep.match`，无 BullModule），本设计不与其共用队列。

- **REV-5 触发链路定稿（选方向 ①）**：BullMQ repeatable job 必须由同名队列的 Worker 消费才会执行，故在 `student-match.queue.ts` 内为 `csep.student-match` 建**最小 Worker**（`concurrency: 1`，`lockDuration: 120_000`，无独立进程），processor 直接调用 `StudentMatchScheduler.runDailyScan(new Date())`。分工：repeatable job 负责「到点唤醒」，Advisory 锁 + `eventKey` + CAS 负责「执行幂等」。不选方向 ②（模块内 `setInterval`/node-cron 本地定时）的理由：与 M1 既有降级/探测/指标体系一致性最低，需自建时区 cron 计算与停机漏跑补偿，且引入第二套定时机制；方向 ① 仅在既有 BullMQ 模式上加一个 Worker，修订面最小。
- **重启后调度恢复**：repeatable job 的计划存储在 Redis（`bull:csep.student-match:repeat`），进程重启后无需重建即保留；`OnModuleInit` 的 `queue.add(name, {}, { jobId, repeat })` 为幂等 upsert——同 `name + jobId + repeat` 仅刷新同一计划、不产生重复 job，重复启动安全；Worker 随进程启动即恢复消费。若重启跨过 01:00 触发点，该 tick 由 BullMQ 按下一次计划执行，漏跑由惰性兜底 + 次日扫描补偿（扫描按 `graduationYear == target` 全量候选覆盖，漏跑一天不产生永久遗漏）。

| 项 | 定稿值 |
| --- | --- |
| job 名 | `student.match.auto_enable_daily` |
| 固定 repeatable jobId | `student-match:auto-enable-daily`（跨重启/多实例稳定，防重复注册） |
| repeat 配置 | `repeat: { pattern: '0 1 * * *', tz: config.academicYearTimezone }`（默认 `Asia/Shanghai` 的 01:00，与 OP-1 学年时区同源） |
| Queue + Worker | Queue `csep.student-match`：`connection: { url: config.redisUrl, maxRetriesPerRequest: null }`，`defaultJobOptions: { removeOnComplete: true, removeOnFail: true }`；最小 Worker `csep.student-match`：`concurrency: 1`，processor = `await this.scheduler.runDailyScan(new Date())`，异常上抛交 BullMQ 记 failed（`attempts: 1`，次日 repeatable 再触发，扫描自身断点续跑兜底），completed/failed 分别计 `student_match_scan_duration_ms` 与 `student_match_scan_failed` |
| 生命周期 | `OnModuleInit`：先判 `matchQueueEnabled === false` → 直接标记降级不建 Queue/Worker；否则建 Queue + 最小 Worker、监听 `queue.on('error')` / `worker.on('error')` 与 `backend.connection.on('error')`、`withTimeout(3000)` 探测 Redis PING；探测成功调用 `queue.add(name, {}, { jobId, repeat })` 注册 repeatable job；探测失败按 `MatchQueueService` 同口径 `discardQueue` 并 warn 降级。`OnModuleDestroy`：先 `await worker.close()` 再 `await queue.close()`，不删除 repeatable job（避免重启丢调度） |
| Redis 不可用 / `matchQueueEnabled=false` 降级 | Queue 与 Worker 均不创建（或探测失败丢弃），repeatable 不注册、每日扫描不执行；写 WARN 日志与指标 `student_match_scan_disabled`；由学生端 `match-status` / `/match/me/jobs` 惰性兜底直接走 DB 事务补偿（不依赖 Redis）；匹配重算待 Redis 恢复后经 `enqueueStudentChanged` 或 `POST /api/match/recalculate` 补齐 |
| 多实例去重 | ① BullMQ repeatable 同 `jobId` + 同 `repeat.pattern/tz` 在 Redis 中仅注册一份，且同一队列的 job 只会被一个实例的 Worker 取走（每 tick 单实例执行）；② 执行前加 Redis Advisory 锁 `SET csep:student-match:scan:<targetGraduationYear>:<yyyy-MM-dd> <instanceId> NX PX 600000`，`finally` 以 **Lua compare-and-del（值比对后删除，SUG-7）** 释放，杜绝多实例/手动触发并发扫描与锁过期误删；③ 即便锁异常失效，§3 的 `eventKey` + CAS 仍保证数据幂等 |
| 单测口径（REV-5 新增） | ① Worker 存在且 processor 调用 `runDailyScan`（mock 调度器断言）；② repeatable 注册幂等：重复 `queue.add` 同 `jobId/repeat` 不产生重复计划与重复 job；③ 重启恢复：二次 `OnModuleInit` 后计划仍在、Worker 恢复消费、漏跑 tick 由下次计划/惰性兜底覆盖；④ 降级分支：`matchQueueEnabled=false` 与 Redis 探测失败均不建 Queue/Worker 且记 `student_match_scan_disabled`；⑤ Advisory 锁：获取/并发拒绝/`compare-and-del` 仅删本实例锁值、过期锁不被误删 |
| 与惰性兜底的关系 | 两者都是 `GraduationMatchService` 的调用入口：定时扫描负责主动批量覆盖，惰性兜底负责 Redis 故障/新注册/过审时的补偿；共用同一 `eventKey`、CAS 与稳定 jobId，不存在两套竞争逻辑 |

### 5. 批量扫描分页上限、断点续跑、超时与入队背压（REV-4）

- **分页与单次上限**：`runDailyScan(now?)` 按 `graduationYear == targetGraduationYear` 精确过滤，使用**游标分页** `where: { id: { gt: lastCursor }, ... }`、`orderBy: { id: 'asc' }`、`take: batchSize`（默认 `100`，上限 `500`），避免 OFFSET 漂移与深度分页开销；`maxPages` 默认 `50`（单次最多 `5,000` 名候选学生）。超出上限时记录 `scanTruncated=true` 并保存断点，下一轮续跑。
- **断点续跑**：利用既有 `system_configs` 表（零 schema 变更）持久化键 `t17.graduation_auto_enable_cursor`，值 `{ targetGraduationYear, lastStudentId, updatedAt }`；每批完成后更新游标，扫描完毕清空游标；若 `targetGraduationYear` 与断点不一致则丢弃旧游标从头开始。
- **超时与并发控制**：
  - 单学生 DB 事务 `withTimeout` `DB_TX_TIMEOUT_MS=5000`（复用 `match-queue.service.ts` 导出的 `withTimeout`）；超时/异常记录 `student_match_scan_failed` 并继续下一学生，不中断整批。
  - SMTP 实际发送**在事务提交后**执行（不在 `$transaction` 内持锁等网络），`SMTP_TIMEOUT_MS=10000`、邮件并发上限 `studentMatchMailConcurrency=4`；成功更新 `deliveryStatus='SENT', sentAt=now`，失败/超时保留 `PENDING` 与 `errorMessage`（`TC-F-T17-015/027`），不回滚开关与站内通知。
  - 单批内学生处理并发 `studentMatchScanConcurrency=2`（默认），受 DB 连接池与 SMTP 并发上限制约；批间 `await delay(studentMatchEnqueuePaceMs)`（默认 `200ms`）。
- **入队限速与背压**：
  - 开启成功调用 `matchQueue.enqueueStudentChanged(studentId, 'student.match.auto_enable')`（稳定 jobId 去重）；每批结束限速等待 `studentMatchEnqueuePaceMs`。
  - 若 `matchQueue.isAvailable === false` 或 `matchQueue.currentQueue.getWaitingCount() > studentMatchQueueBacklogThreshold`（默认 `2000`），本批**跳过重算入队**并累计 `enqueueDeferred`，调用一次 `enqueueCleanup('t17.match_deferred', 'student.match.auto_enable')`（稳定 `CLEANUP_JOB_ID` 去重）兜底清理失配旧分数；查询层已有 `matchEnabled === true` 实时复核，延迟重算不会造成越权展示。
  - **Deferred 补偿（SUG-7）**：被跳过入队的学生 id 记入 `system_configs` 键 `t17.match_enqueue_deferred`（Json 数组，批间追加去重，上限 10,000 条，溢出转记 WARN 并依赖既有清理/全量重算兜底）；扫描结束时若 `matchQueue.isAvailable` 且 `getWaitingCount() <= studentMatchQueueBacklogThreshold`，对 deferred 集合逐个 `enqueueStudentChanged(studentId, 'student.match.deferred_reenqueue')`（稳定 jobId 去重）并清空集合；次日扫描启动时先执行同样的「低于阈值即补队」检查，避免积压期被开启的学生长期无 `match_results`。
- **最坏容量估算**：设毕业学年候选学生 N。
  - 游标分页读取：N/100 + 1 次轻量索引查询。
  - 单学生事务：N × ~5~10ms（并发 2 → 5,000 人约 13~25s）；`DB_TX_TIMEOUT_MS=5000` 兜底。
  - 邮件：N 封 × 10s 超时上限，并发 4 → 最坏 5,000 人约 3.5h（正常 SMTP 200ms 约 250s）；超时转 `PENDING` 不阻断扫描，故实际扫描耗时由并发与超时上限封顶。
  - 匹配重算：5,000 个 `match.calculate(STUDENT)` 任务进入 M1 Worker（并发 2，每任务跨全部已发布岗位与语义评分），是最大积压源；由限速 + 背压阈值 + 清理兜底控制。
- **可观测指标**（日志 + `MatchQueueMetricsService` 同风格计数器，字段前缀 `student_match_`）：

| 指标 | 含义 |
| --- | --- |
| `student_match_scan_scanned` | 本轮扫描候选学生数 |
| `student_match_scan_enabled` | 本轮成功自动开启数 |
| `student_match_scan_skipped_eventkey` | 因同学年 `eventKey` 存在跳过数（含手动关闭后不重开） |
| `student_match_scan_failed` | 单学生事务/超时失败数 |
| `student_match_scan_duration_ms` | 本轮总耗时 |
| `student_match_scan_truncated` | 是否触及 `maxPages` 上限（布尔） |
| `student_match_enqueue_deferred` | 因背压/Redis 降级跳过重算入队数 |
| `student_match_email_pending` | 邮件记 `PENDING` 数 |
| `student_match_scan_disabled` | 因 `matchQueueEnabled=false`/Redis 不可用降级次数 |
| `match_queue_waiting`（M1 既有） | 匹配队列等待任务数，作为背压判据 |

### 6. 匹配资格单一事实源与钩子适配（FR-7 / BR-2 / BR-3 / SUG-3）

新增 `backend/src/student/match-eligibility.ts`：

```ts
export function isStudentMatchEligible(s: { privacyLevel: string; matchEnabled: boolean; user?: { status?: string } }): boolean {
  return s.privacyLevel === 'VISIBLE_TO_ENTERPRISE' && s.matchEnabled === true && s.user?.status === 'ACTIVE';
}
export function enterpriseMatchEligibleStudentWhere(): Prisma.StudentWhereInput {
  return { privacyLevel: 'VISIBLE_TO_ENTERPRISE', matchEnabled: true, user: { status: 'ACTIVE' } };
}
```

扩写 `privacy.visibility.ts`（保留既有 `isEnterpriseVisible` / `enterpriseVisibleStudentWhere` 给隐私视图使用，新增/复用匹配专用条件），并改造以下既有钩子：

| 文件 | 改动 |
| --- | --- |
| `backend/src/match/queue/match-processor.ts` | `isStudentEligible` 增加 `student.matchEnabled === true`；`fetchEligibleStudents()`、`processRecalculateAll` 学生分页查询加 `matchEnabled: true`；`MatchStudentRow` 增 `matchEnabled` 字段；**`processRecalculate` 的 STUDENT 分支**：资格为 false 时直接 `deleteMany({ where: { studentId } })` 清理该学生旧 `match_results` 并计入 `resultsRemoved`（SUG-3）；`processCleanup` 学生侧 OR 增加 `{ matchEnabled: false }` 作为兜底 |
| `backend/src/match/match-query.service.ts` | `listJobMatchedStudents` 的 `studentWhere` 与 `getJobStudentMatch` 的可见性复核加 `matchEnabled === true`；`listStudentMatchedJobs` / `getStudentJobMatch` 适配未开启态（见 §7） |
| `backend/src/student/privacy.service.ts` | 不改隐私写逻辑（保持档位与开关独立）；`grant/withdraw/updateLevel` 已发 `enqueueStudentChanged`，开关=true 时隐私切换即时重算；`PrivacyView` 不变，P12 页面额外拉取 `match-status` |
| `backend/src/student/resume.service.ts` | 基本信息保存增 `gradeStage`；`enqueueMatchRecalc` 保留（gradeStage 不参与打分，但重算幂等无害） |
| `backend/src/student/student.service.ts` | 注册写 `gradeStage`；`approveStudent` 在 `ACTIVE` 更新后、既有 `enqueueStudentChanged(user.student.id, 'student.review.approve')` 之前调用 `ensureAutoEnabledForUser(userId)`；两者使用同一稳定 `studentCalculateJobId(studentId)`，即使均触发也合并为 1 个任务（SUG-3 去重入队） |

**`match_results` 清理时机（SUG-3）**：① `PUT match-enabled(false)` 与隐私降级时立即入队 `enqueueStudentChanged`（稳定 jobId）；② `processRecalculate` STUDENT 分支在资格判为 false 时同步 `deleteMany` 旧分数；③ `processCleanup` 学生侧 OR 含 `{ matchEnabled: false }` 兜底；④ 查询层始终实时复核三条件。因此学生重新开启时从空 `match_results` 起算，不会短暂读到旧分数。

### 7. 学生端表单、开关与 AC-5 未开启态完整契约（REV-3）

- **P02 注册**：`StudentRegisterDto` 增必填 `gradeStage`（`@IsIn(TRAINING_STAGE_VALUES)`，8 值）；`StudentService.register()` 新注册与 REJECTED 重新提交两条分支均写入 `gradeStage`；`matchEnabled=false`、`matchAutoEnabled=false`、`matchEnabledAt=null`（默认值，无需显式写）。`StudentRegisterPage.tsx` 增必选「培养阶段/年级」下拉（本科大一~大四 / 硕士研一~研三 / 博士）并提交 `gradeStage`。
- **P11 基本信息**：`ResumeView.basicInfo` 增 `gradeStage`；`UpdateBasicInfoDto` 增可选 `gradeStage`（`@IsIn`）；`resume.service.ts:updateBasicInfo` 落库；`BasicEducationTabs.tsx` 增可编辑「培养阶段/年级」下拉，学号/校内邮箱保持 `disabled`（`studentNo`/`email` 不在 update DTO 中，服务端无法被改写）。
- **匹配开关入口（P12 / P17 状态）**：新增 `GET /api/students/me/match-status` 与 `PUT /api/students/me/match-enabled`：
  - `match-status` 返回 `{ gradeStage, graduationYear, privacyLevel, matchEnabled, matchAutoEnabled, matchEnabledAt, academicYear, targetGraduationYear, hint }`；`hint` 在 `matchEnabled=false` 时为「进入毕业学年自动开启，可手动提前开启」。
  - `PUT match-enabled`：仅更新 `matchEnabled`、`matchAutoEnabled=false`（手动操作）、`matchEnabledAt=now`；**不改 `privacyLevel`**；写 `auditLog(result:'SUCCESS')`；发 `matchQueue.enqueueStudentChanged`；当 `matchEnabled=true && privacyLevel !== 'VISIBLE_TO_ENTERPRISE'` 时响应附 `privacyHint` 引导切换隐私（`TC-F-T17-023/024`）。关闭允许用于自动开启后的撤回（OP-2/§9），并按 §3 在毕业学年内写 opt-out 事件标记（`trigger='MANUAL_DISABLE_OPT_OUT'`，写入前查重、每学年至多 1 条，SUG-6）。
  - `StudentPrivacyPage.tsx` 增「参与企业双向匹配」独立开关 + 隐私引导提示；P17 页面状态由 `match-status` 提供（P17 UI 归 T25）。

#### AC-5 未开启态 DTO / JSON 契约（唯一判据，对齐 T1 v0.2 M2 / TestReviewer M2）

**类型变更（`backend/src/match/match-query.service.ts` + `dto/match-query.dto.ts`）**：

```ts
export interface MatchedJobItem {
  matchId: string | null;          // 未开启态为 null（无 match_results）
  matchScore: number | null;       // 未开启态为 null（由 number 放宽）
  reason: string | null;           // 未开启态为 null
  computedAt: string | null;       // 未开启态为 null
  job: MatchedJobBrief;            // 结构不变
}
export interface MatchedJobList {
  total: number; page: number; pageSize: number;
  matchEnabled: boolean;           // 新增：顶层开关态
  hint: string | null;             // 新增：未开启态提示文案，开启态为 null
  items: MatchedJobItem[];
}
```

- **相近岗位查询与排序**：`matchEnabled=false` 时 `listStudentMatchedJobs` 不查 `match_results`，改为 `prisma.job.findMany({ where: this.publishedJobWhere(dto), orderBy, skip, take })`；`publishedJobWhere(dto)` 复用 M1 既有筛选（仅 `status='PUBLISHED'` 且未过 `deadline`，叠加 `direction`/`city`/`salaryMin`/`salaryMax`/`educationRequirement`/`employmentType`/`sourceType`），并 `toJobBrief(job)` 映射岗位卡片；`total = prisma.job.count({ where: this.publishedJobWhere(dto) })`，`page`（≥1）与 `pageSize`（1~50）语义与开启态一致。排序：`sort=TIME` 按 `publishedAt desc, createdAt desc`，`sort=SALARY` 按 `salaryMax desc, salaryMin desc, publishedAt desc`，`sort=MATCH`（默认）在未开启态无匹配度可依，降级为 `publishedAt desc, createdAt desc`（返回 200，前端禁用「按匹配度排序」选项）。**绝不读/不计 `match_results`**；未开启态返回的 `items` 中每项 `matchScore: null, reason: null, computedAt: null, matchId: null`。
- **未开启态 JSON 示例**：

```json
{
  "total": 42, "page": 1, "pageSize": 10,
  "matchEnabled": false,
  "hint": "进入毕业学年自动开启，可手动提前开启",
  "items": [
    {
      "matchId": null, "matchScore": null, "reason": null, "computedAt": null,
      "job": { "id": "...", "title": "...", "companyName": "...", "city": "北京", "skillTags": [], "source": { "type": "MANUAL", "label": "手工发布", "sourceName": null } }
    }
  ]
}
```

- **详情 404 边界**：`GET /api/match/me/jobs/:jobId`（`getStudentJobMatch`）在 `matchEnabled=false` 时直接 `throw new NotFoundException('匹配未开启：暂无匹配结果')`，不查 `match_results`（`TC-F-T17-019/020`）；开启态保持原 P14 6 维明细行为。
- **`StudentJobsPage.tsx` 适配**：挂载时调用 `GET /api/students/me/match-status`（触发惰性兜底）；`matchEnabled=false` 时展示提示条 `hint` 与「前往开启」入口（P12），列表数据源切换为 `GET /api/match/me/jobs`（消费顶层 `matchEnabled`/`hint` 与 `items[].job`），隐藏匹配度环/进度条、禁用「按匹配度排序」；开启态保留匹配度展示与排序。`StudentJobsPage` 既有 `/jobs/search` 的关键字/发布日期筛选页面不纳入 AC-5 改动范围。

## 受影响组件

| 组件 / 文件 | 变更类型 | 说明 |
| --- | --- | --- |
| `backend/prisma/migrations/20260401000000_t17_grade_match_switch/migration.sql` | 新增 | 补 RISK-1 缺失的枚举/4 列/索引 DDL，幂等 |
| `backend/prisma/t17-backfill.ts` | 新增 | OP-4 存量 `gradeStage` 回填 + 毕业学年开关补开与一次性通知（可重跑） |
| `backend/package.json` | 微调 | 仅增 `prisma:t17-backfill` script（无新依赖；OP-5 已确认允许） |
| `backend/src/config/app.config.ts` | 修改 | 增学年配置与扫描限速/背压配置（OP-5 已确认允许） |
| `backend/src/student/academic-year.ts` | 新增 | 学年 Y 与目标毕业年份纯函数（OP-1 单一事实源） |
| `backend/src/student/match-eligibility.ts` | 新增 | `ACTIVE + VISIBLE_TO_ENTERPRISE + matchEnabled` 三条件单一事实源 |
| `backend/src/student/graduation-match.service.ts` | 新增 | 学年 `eventKey` 查重、CAS 自动开启、通知/邮件事件/审计幂等、断点续跑与背压扫描 |
| `backend/src/student/student-match.scheduler.ts` | 新增 | **唯一定时扫描宿主**：`runDailyScan` 主体（游标分页/断点续跑/背压）、repeatable job 注册、Redis 探测、Advisory 锁（Lua compare-and-del 释放）、deferred 补偿、生命周期 |
| `backend/src/student/student-match.queue.ts` | 新增 | 独立 `csep.student-match` Queue + **最小 Worker**（`concurrency: 1`，processor 调 `runDailyScan`，REV-5 方向 ①） |
| `backend/src/student/student-match.mailer.ts` | 新增 | 复用 `nodemailer` 与 `SMTP_HOST` 配置；10s 超时，未接入时记 `PENDING` 邮件事件 |
| `backend/src/student/student.service.ts` | 修改 | 注册写 `gradeStage`；过审后惰性兜底自动开启（去重入队） |
| `backend/src/student/dto/student.dto.ts` | 修改 | `StudentRegisterDto` 增必填 `gradeStage` 与 8 值枚举常量 |
| `backend/src/student/student.controller.ts` | 修改 | 增 `GET /students/me/match-status`、`PUT /students/me/match-enabled` |
| `backend/src/student/resume.service.ts`、`dto/resume.dto.ts` | 修改 | `ResumeView.basicInfo` 与 `UpdateBasicInfoDto` 增 `gradeStage` |
| `backend/src/student/privacy.service.ts`、`privacy.visibility.ts` | 微调 | 隐私逻辑保持独立；匹配专用过滤复用 `match-eligibility.ts` |
| `backend/src/student/student.module.ts` | 修改 | 注册 `GraduationMatchService`、`StudentMatchMailer`、`StudentMatchScheduler`、`csep.student-match` Queue + 最小 Worker（不改 `app.module.ts`） |
| `backend/src/match/queue/match-processor.ts` | 修改 | 资格判定、全量重算、清理钩子加 `matchEnabled`；STUDENT 分支资格 false 时同步清理旧 `match_results` |
| `backend/src/match/match-query.service.ts`、`dto/match-query.dto.ts` | 修改 | 企业侧资格过滤；学生侧未开启态 `matchScore: number|null` / `reason: string|null` / 顶层 `matchEnabled`/`hint` 契约 |
| `frontend/src/pages/student-register/StudentRegisterPage.tsx` | 修改 | P02 增必选培养阶段下拉并提交 |
| `frontend/src/pages/student-resume/BasicEducationTabs.tsx`、`resume.api.ts` | 修改 | P11 增可编辑培养阶段、回显 `gradeStage`（学号/邮箱只读） |
| `frontend/src/pages/student-privacy/StudentPrivacyPage.tsx`、`privacy.api.ts`（或新增 `match-status.api.ts`） | 修改 | 独立匹配开关 + 隐私引导提示 |
| `frontend/src/pages/student-jobs/StudentJobsPage.tsx` | 修改 | 未开启态提示文案、数据源切 `/api/match/me/jobs`、隐藏匹配度/匹配度排序、触发惰性兜底 |
| 禁改 | — | `backend/src/app.module.ts`、`frontend/src/App.tsx`、`frontend/src/layouts/BasicLayout.tsx`；`StudentModule` 接线提示在交付说明中给 T27 协调会话 |

## 数据与状态

**Student 新增字段（沿用已补丁 schema）**：`grade_stage training_stage NOT NULL DEFAULT 'BACHELOR_1'`、`match_enabled BOOLEAN NOT NULL DEFAULT false`、`match_enabled_at TIMESTAMPTZ(3)?`、`match_auto_enabled BOOLEAN NOT NULL DEFAULT false`；索引 `students_match_enabled_idx`。**无新增表/列**（`eventKey` 复用 `notifications.metadata`，断点复用 `system_configs`）。

**开关状态机（每毕业目标学年 `targetGraduationYear` 维度）**：

| 前置状态 | 触发 | 条件 | 结果状态 | 通知 / 留痕 | 入队 |
| --- | --- | --- | --- | --- | --- |
| 新注册 / 重新提交 | `POST /students/register` | — | `matchEnabled=false, matchAutoEnabled=false, matchEnabledAt=null` | 无自动开启通知；审计走既有注册日志 | 无 |
| S0 关闭且本学年无 `eventKey` | 定时扫描 / 惰性兜底 / 回填 | `ACTIVE + VISIBLE_TO_ENTERPRISE + graduationYear == Y+1` | `matchEnabled=true, matchAutoEnabled=true, matchEnabledAt=now` | 写 `eventKey` 站内 1 条（尊重 `notifyInApp`）+ 邮件事件 1 条 + `auditLog(result:'SUCCESS')` | 稳定 jobId 入队重算 |
| S1 已开启（自动或手动提前） | 手动关闭 `PUT match-enabled(false)` | 任意年级/隐私档位 | `matchEnabled=false, matchAutoEnabled=false` | `auditLog(result:'SUCCESS')`；**毕业学年内额外写 `trigger='MANUAL_DISABLE_OPT_OUT'` 且同 `eventKey` 的站内标记（写入前查重，每学年至多 1 条，SUG-6）**；`privacyLevel` 不变 | 入队重算 + 旧 `match_results` 清理 |
| S2 关闭且本学年 `eventKey` 已存在（自动开启后关闭 / 毕业学年内手动开启后关闭） | 次日定时扫描 / `GET match-status` 惰性兜底 | 同毕业学年 | **不变（不重开、不新增通知、不入队）** | `student_match_scan_skipped_eventkey` +1 | 无 |
| S3 低年级 / 非 ACTIVE / 非对企业可见 | 手动提前开启 `PUT match-enabled(true)` | 学生主动 | `matchEnabled=true, matchAutoEnabled=false, matchEnabledAt=now` | `auditLog(result:'SUCCESS')`；非对企业可见时响应附 `privacyHint` | 入队重算 |
| S4 手动提前开启后进入毕业学年且尚无 `eventKey` | 定时扫描 / 惰性兜底 | `ACTIVE + VISIBLE_TO_ENTERPRISE + graduationYear == Y+1` | 补齐 `matchAutoEnabled=true` 并写 `eventKey` | 站内 + 邮件事件各 1 条（毕业学年通知一次）+ `auditLog` | 同稳定 jobId 去重 |
| 跨学年 | 学年 Y 递进 | `targetGraduationYear` 变化 | `eventKey` 换键重新判定；固定毕业年份不再满足 `graduationYear == Y+1` | 无重复旧学年通知 | 无 |
| 隐私档位切换 | `grant/withdraw/updateLevel` | 开关字段不变 | 仅 `privacyLevel` 变 | 既有 `auditLog` | 既有 `enqueueStudentChanged`；开关=true 时即时重算 |

**幂等键与账本**：`notification.metadata.eventKey = t17.graduation_auto_enable:<targetGraduationYear>`；配合 Student 行 CAS 保证每学年至多一次自动开启、至多一条站内与一条邮件事件；手动关闭在毕业学年内写入同键 `MANUAL_DISABLE_OPT_OUT` 标记阻止重开。通知表无唯一索引，不新增表/列。

**一致性**：开关落库、站内通知、邮件事件行、opt-out 标记、审计在同一 `$transaction`（`DB_TX_TIMEOUT_MS=5000`）；SMTP 实际发送在提交后执行（10s 超时，失败保留 `PENDING` 不回滚）；`enqueueStudentChanged` 在事务提交后 fire-and-forget（Redis 抖动不阻断主流程，与 T13 既有取舍一致）。

## 接口与契约边界

| 接口 | 权限 | 请求 / 响应要点 | 错误约定 |
| --- | --- | --- | --- |
| `POST /api/students/register` | Public | 增必填 `gradeStage`（8 值），落 `students.grade_stage`；返回结构不变 | 缺/非法枚举 400，字段错误提示 |
| `GET/PUT /api/students/me/resume/basic-info` | STUDENT | 响应 `basicInfo.gradeStage`；PUT 增可选 `gradeStage`；`studentNo`/`email` 不在 DTO | 非法枚举 400；不改学号/邮箱 |
| `GET /api/students/me/match-status` | STUDENT（新增） | `{ gradeStage, graduationYear, privacyLevel, matchEnabled, matchAutoEnabled, matchEnabledAt, academicYear, targetGraduationYear, hint }` | 非学生/无档案 404 |
| `PUT /api/students/me/match-enabled` | STUDENT（新增） | `{ matchEnabled: boolean }` → `{ matchEnabled, matchAutoEnabled, matchEnabledAt, privacyHint? }`；不改隐私档位 | 非法 body 400 |
| `GET /api/students/me/privacy` 及档位/授权接口 | STUDENT | 契约不变，与开关独立 | 既有 |
| `GET /api/match/me/jobs` | STUDENT | 开启态原 6 维匹配结果 + `matchEnabled:true, hint:null`；未开启态 `items[].matchScore:null, reason:null, computedAt:null, matchId:null` + 顶层 `matchEnabled:false, hint`，相近岗位复用 `publishedJobWhere`、不读 `match_results` | 200（排序 MATCH 降级按发布时间） |
| `GET /api/match/me/jobs/:jobId` | STUDENT | 开启态原 P14 明细；未开启态 404（不查 `match_results`） | 404 |
| `GET /api/match/jobs/:jobId/students`、`.../:studentId` | ENTERPRISE | 只返回 `ACTIVE + VISIBLE_TO_ENTERPRISE + matchEnabled=true` 学生；明细不合规一律 404 不泄露存在性 | 404 |

> 与 T1「接口用例规划」的路径差异已收敛：T1 v0.2 已按 M1 实际路由更新（统一 `/api` 前缀，含 `GET /api/students/me/match-status`、`PUT /api/students/me/match-enabled`、`GET /api/match/me/jobs/:jobId`），DECISION-4 关闭。

## 实现步骤

### @BackendDev（按顺序）

1. **先迁移**：新增 `20260401000000_t17_grade_match_switch/migration.sql`（§1 DDL），在 PostgreSQL 16 + pgvector 空库执行 `npx prisma migrate deploy && npx prisma generate && npx prisma migrate status`，确认无 drift、无 pending；重复 deploy 验证幂等（`TC-F-T17-004`）。
2. **纯函数与配置**：新增 `academic-year.ts`、`match-eligibility.ts`；`app.config.ts` 增学年配置（含 `startMonth !== 9` WARN）与扫描批次/超时/背压配置；补单测（1~8 月、9~12 月、8/31 与 9/1、`startMonth=8`、三条件资格矩阵）。
3. **注册与 P11**：扩展 `StudentRegisterDto`/`StudentService.register()`、`UpdateBasicInfoDto`/`resume.service.ts` 与 `ResumeView`；补单测（8 枚举、必填/非法、落库默认值、学号邮箱不可改）。
4. **自动开启与通知**：新增 `graduation-match.service.ts`、`student-match.mailer.ts`；单测覆盖 `eventKey` 查重（自动开启后手动关闭不重开、不重复通知）、CAS 并发、邮件超时降级 `PENDING`、非 ACTIVE/非对企业可见跳过、跨学年换键、惰性兜底与定时扫描重合、SUG-5 两条对照用例（毕业学年前手动开启→关闭→进入毕业学年仍自动开启一次 vs 毕业学年内手动关闭→不重开）、SUG-6 opt-out 标记写入前查重（重复关闭不新增标记）。
5. **定时宿主（REV-5 方向 ①）**：新增 `student-match.queue.ts`（Queue + 最小 Worker `concurrency:1`，processor 调 `runDailyScan`）、`student-match.scheduler.ts`；单测覆盖 Worker 存在性与 processor 调用、固定 jobId/repeat 注册幂等与重启恢复、`matchQueueEnabled=false` 与 Redis 探测失败降级、Advisory 锁获取/拒绝/Lua compare-and-del、游标分页与断点续跑、背压跳过入队与 deferred 补偿、指标输出。
6. **匹配钩子与 AC-5 契约**：改造 `match-processor.ts`（含资格 false 时清理旧 `match_results`）、`match-query.service.ts`（含未开启态 DTO/JSON 与详情 404）；更新既有单测桩（`MatchStudentRow` 增 `matchEnabled`）与新增未开启态单测。
7. **开关 API 与模块装配**：`student.controller.ts` 增两个端点 + DTO（含 `auditLog.result:'SUCCESS'`、通知标题正文必填、毕业学年关闭写 opt-out 标记）；`student.module.ts` 装配服务与轻量 Queue；输出 `StudentModule` 接线说明（不改 `app.module.ts`）。
8. **存量回填**：实现 `backend/prisma/t17-backfill.ts`，在迁移后的库上执行并验证 `TC-F-T17-005`（重跑零重复通知）。
9. **全量自查**：`npm run build && npm run lint:check && npm test` 全绿，回传实际命令与输出。

### @FrontendDev（依赖后端契约定稿后）

1. `StudentRegisterPage.tsx`：增必选培养阶段 Select（8 项 label 与枚举映射），提交 `gradeStage`，补必填校验。
2. `resume.api.ts` / `BasicEducationTabs.tsx`：`BasicInfo` 增 `gradeStage`，基本信息增可编辑培养阶段下拉，保存时带 `gradeStage`；学号/邮箱保持 disabled。
3. `student-privacy`：新增独立匹配开关与隐私引导提示，调用 `GET match-status` / `PUT match-enabled`；不联动改写隐私档位。
4. `student-jobs`：挂载拉取 `match-status` 触发惰性兜底；`matchEnabled=false` 时展示 `hint` 提示条「进入毕业学年自动开启，可手动提前开启」、数据源切 `GET /api/match/me/jobs`（消费 `matchScore:null` 与顶层 `matchEnabled`/`hint`）、隐藏匹配度环与「按匹配度排序」。
5. `npm run build && npm run lint` 全绿；不修改 `App.tsx` / `BasicLayout.tsx`。

### @Tester（T1 v0.2 已 Pass，后续 T2 硬复核）

- 设计 v0.3 采纳「同毕业学年手动关闭后不再自动重开、不重复通知」与 REV-3 未开启态 DTO 契约；按 TestReviewer 第 2 轮与 Leader `01a2b598-5e7d-7ee4-b924-95ded6607c9a` 登记，T2 须按影响范围 `TC-F-T17-005/007/010/012/013/014/015/019/020/024/027` 回改并**重新判门，不得沿用 T1 本轮 PASS**：
  - 补断言「毕业学年自动开启后手动关闭 → 次日定时扫描 + `GET match-status` 惰性兜底均不重开、不新增通知」及跨学年换键边界用例；
  - 按 §7 复核 `TC-F-T17-019/020` 的 `matchScore:null, reason:null, matchEnabled:false, hint` 与 `/me/jobs/:jobId` 404；
  - 两项 Minor（TC-021/025 端点、`<targetGraduationYear>` 参数模板）于 T2/S3c 一并补齐。
- **v0.3 用例断言口径变化（供 Tester T2 回改对齐）**：
  - REV-5：`TC-F-T17-010/012` 的触发口径明确为「定时扫描由 `csep.student-match` 最小 Worker 消费 repeatable job 触发（`concurrency=1`）」；断言本身不变，仅实现口径澄清。
  - SUG-5：`TC-F-T17-014/024` 补两条对照断言——毕业学年前手动开启→关闭→进入毕业学年仍自动开启恰一次、通知恰 1 条；毕业学年内手动关闭→不重开、不新增通知。
  - SUG-6：`TC-F-T17-024` 补「毕业学年内反复手动开关，opt-out 标记通知（`trigger='MANUAL_DISABLE_OPT_OUT'`）至多 1 条」断言。
  - 其余用例断言口径不变。

## 非功能需求

- **性能与容量**：游标分页 + 单次 5,000 上限 + 断点续跑 + 并发 2 + SMTP 并发 4 + 入队限速 200ms/批 + 队列等待阈值 2,000 背压；最坏容量与指标见 §5，不引入 N+1 全表打分。
- **安全与合规（§9）**：学号唯一/校内域邮箱/密码 ≥8 位沿用 M1；未激活不可投递/不被企业查看；隐私档位与开关独立、可随时撤回并留痕；自动开启不绕过隐私档位；通知尊重 `notifyInApp`/`notifyEmail`，`eventKey` 不泄露他校/他人信息；企业侧明细不合规一律 404。
- **并发与幂等**：学年 `eventKey` 查重 + Student 行 CAS + 稳定 jobId + Redis Advisory 锁（Lua compare-and-del 释放，SUG-7）；重复触发/多实例/定时与惰性兜底重合均幂等；repeatable job 经最小 Worker 消费（REV-5 方向 ①），重启后调度自动恢复。
- **失败与降级**：SMTP 超时/失败记 `PENDING` 不阻断开关与站内通知；BullMQ/Redis 不可用或 `matchQueueEnabled=false` 时定时扫描降级、惰性兜底补偿，匹配重算经队列恢复后补齐；单学生事务失败不中断整批并计入失败指标。
- **可观测性**：§5 指标表 + `auditLog` + WARN（非 9 月起始月、降级、截断、背压）；后端单测覆盖核心纯函数、状态机与事务分支。

## 迁移与回滚

- **部署顺序**：备份现有 `students` 数据 → `npx prisma migrate deploy`（DDL + 默认 `BACHELOR_1`/`false`）→ `npx prisma generate` → 执行 `t17-backfill.ts`（回填年级/补开/补通知）→ 发布后端服务与 `StudentMatchScheduler` → 发布前端 → 观察 `student_match_*` 指标与 `match_queue_waiting`。
- **回滚**：应用回滚（前端表单与后端服务还原）可立即停止新增开关行为；数据库 4 列与枚举为增量带默认值字段，保留不删即可兼容旧代码；`system_configs` 断点键可保留不影响旧代码。如需彻底回退，手工删除 `students_match_enabled_idx`、4 列与 `training_stage` 枚举并移除 `_prisma_migrations` 中该条记录（仅在确认无依赖后执行）。通知与审计历史不删除，符合 §9 留痕要求。

## 验证计划

| 对应 AC- | 验证项 | 验证方式 | T1 用例 / T2 复核 |
| --- | --- | --- | --- |
| AC-1 | schema↔迁移一致、空库 `migrate deploy` 幂等；P02 年级 8 值可选并落库 | `prisma migrate deploy/status/diff` + 查询 `pg_enum`/`information_schema.columns`/`pg_indexes` + Prisma Client 类型与库列一致性；注册接口与 P02 页面联调 | `001`~`004` |
| AC-1 / OP-4 | M1 存量年级回填与毕业学年补开/补通知（重跑零重复） | 构造 3 类存量样本执行 `t17-backfill.ts` 并对比企业推荐列表 | `005`（T2 复核 REV-1 影响） |
| AC-2 | 低年级不出现在企业推荐列表；手动提前开启后即时可见；三条件资格矩阵 | `GET /match/jobs/:jobId/students` + `/.../:studentId` + `match_results` 核对 | `009, 012, 016~018, 023~024` |
| AC-3 | 1~8 月 / 9~12 月、8/31↔9/1 边界、`startMonth=8` 可配、与 `gradeStage` 解耦；自动开启/关闭后不重开、站内+邮件通知幂等；定时与惰性兜底并发 | 注入 `now`（锁 `Asia/Shanghai`）调 `runDailyScan` / `ensureAutoEnabledForUser` + 重复触发 5 次核对通知与 `eventKey`；关闭后次日扫描与惰性兜底断言不重开 | `006`~`015, 027`（T2 补 REV-1 断言） |
| AC-4 | P11 可维护年级、学号/邮箱不可改；P12 隐私与开关独立、实时重算与可撤回 | P11/P12 页面 + `PUT basic-info` / `PUT match-enabled` / 隐私接口联调 | `021`~`025`（T2 复核 REV-1/端点） |
| AC-5 | 未开启态 `GET /match/me/jobs` 返回 `matchScore:null, reason:null, matchEnabled:false, hint`、按发布时间排序、分页/total、`/me/jobs/:jobId` 404、`match_results` 无新增分数；开启后恢复真实匹配度与理由 | `StudentJobsPage` + `GET /match/me/jobs` / `/me/jobs/:jobId` 核对 JSON 契约与 `match_results` | `019~020`（T2 按 REV-3 复核） |
| AC-6 | backend build/lint/单测、frontend build/lint 全过；文件边界合规 | `npm run build && npm run lint:check && npm test`（backend）、`npm run build && npm run lint`（frontend）；核对变更文件列表 | `004, 026` |

## 需求追溯

| 编号 | 内容摘要 | 设计决策 | 实现步骤 |
| --- | --- | --- | --- |
| FR-1 / BR-1 | P02 年级必选与 8 枚举、注册校验 | `StudentRegisterDto.gradeStage` + P02 Select | Backend 3 / Frontend 1 |
| FR-2 | P11 维护年级、学号/邮箱不可改 | `ResumeView.basicInfo.gradeStage` + `UpdateBasicInfoDto` 只读约束 | Backend 3 / Frontend 2 |
| FR-3 / BR-3 | 独立开关、默认关闭、手动提前开启 | `matchEnabled` + `PUT match-enabled` + CAS | Backend 4、7 / Frontend 3 |
| FR-4 / BR-4 / BR-5 | 毕业学年自动开启 + 站内/邮件通知去重 + 可撤回不重开 | `academic-year.ts` + `GraduationMatchService` + `eventKey` + opt-out 标记；定时触发经 `csep.student-match` 最小 Worker（REV-5 方向 ①） | Backend 2、4、5、7 |
| FR-5 | 未开启态相近岗位与提示文案 | `match-status.hint` + `/match/me/jobs` 未开启态完整 DTO/JSON | Backend 6 / Frontend 4 |
| FR-6 / RISK-1 | 可部署迁移 SQL | T17 迁移 DDL + 空库部署验证 | Backend 1 |
| FR-7 / BR-2 | 隐私/开关/资格统一适配 | `match-eligibility.ts` + 处理器与查询钩子 + 旧分数清理时机 | Backend 2、6 |
| OP-1 | 按毕业年份 + 一般学年判定 | `Y = month >= startMonth ? year : year-1`，目标 `Y+1`；`startMonth=9` 生产约束 | Backend 2 |
| OP-2~OP-6 | 独立可撤回、邮件降级、存量回填、扩边界、G2.5 N/A | 各对应章节落实 | 全流程 |
| REV-1~4 / SUG-1~4 | 见「评审回应」表 | v0.2 逐条落地 | Backend 4~7 / Frontend 4 |
| AC-1~AC-6 | 见验证计划 | 逐条有落点 | 全流程 |

## 风险与边界

| RISK- | 风险 / 边界 | 缓解 |
| --- | --- | --- |
| RISK-1 | schema 已补丁但迁移 SQL 缺失，Client 有字段而库无列 | 迁移必须先部署；`TC-F-T17-004` 作为 AC-1 优先验证 |
| RISK-2 | 自动开启与隐私叠加导致泄漏或误发通知 | 自动开启限定 `ACTIVE + VISIBLE_TO_ENTERPRISE`；资格三条件单一事实源；开关不改写隐私 |
| RISK-3 | 邮件网关属 T20，T17 无法真实送达 | 复用 `nodemailer`；未配 SMTP 记 `notifications(channel=EMAIL, PENDING, metadata.eventKey)`，T20 按 `eventKey` 衔接 |
| RISK-4 | 存量回填不当导致 M1 匹配回归 | 回填脚本幂等分层：仅毕业学年 + 对企业可见补开；前后对比企业推荐列表（`TC-F-T17-005`） |
| RISK-5 | 无 git/CI，缺 G2.5 部署证据 | OP-6 显式 N/A；以本地 build/lint/单测/迁移命令实际输出为证据 |
| RISK-6 | BullMQ/Redis 不可用或 `matchQueueEnabled=false` 时每日定时不执行；进程重启跨过 01:00 触发点 | 惰性兜底（`match-status` / `/match/me/jobs`）+ 次日扫描全量候选覆盖；repeatable 计划存于 Redis 重启不丢、`OnModuleInit` 幂等 upsert；CAS + `eventKey` 保证重合幂等 |
| RISK-7 | P17 页面尚未由 T25 接线 | 后端 `match-status` 已提供开关状态与提示口径，P17 UI 留 T25，不属本任务 |
| RISK-8 | `ASSOCIATE`（专科）学历无对应培养阶段枚举 | 回填兜底 `BACHELOR_1` + 日志，列为待确认产品口径（DECISION-5），不阻断 G1/G2 |
| RISK-9 | 学年切换日批量开启与重算入队峰值（REV-4） | 游标分页 5,000/次上限 + 断点续跑 + 并发/SMTP 超时 + 入队限速与等待阈值背压 + `student_match_*` 指标 |
| RISK-10 | 非 9 月 `academicYearStartMonth` 的「毕业学年」语义未获产品确认（SUG-4） | 生产固定 9；非 9 仅限测试/运维配置，启动 WARN，上线前须 PM/Leader 确认 |

## 待决事项（已回填 Leader 裁决）

| DECISION- | 内容 | 裁决与当前设计取值 |
| --- | --- | --- |
| DECISION-1 | 毕业学年但隐私非「对企业可见」的学生是否发送隐私引导通知 | **采纳当前取值**：仅 `ACTIVE + VISIBLE_TO_ENTERPRISE` 自动开启并通知，与 OP-4 / `TC-F-T17-005` 一致；`privacyHint` 仅用于手动开启场景。ArchReviewer 第 1 轮无异议 |
| DECISION-2 | OP-2~OP-6 为 Leader 依推荐项收敛，非人类明示批准 | 复议窗口延续至 G1 评审；ArchReviewer 第 1 轮 F 维度确认无异议（且 REV-1 要求真正落实 OP-2「可随时关闭」，已由 v0.2 状态机落实） |
| DECISION-3 | 邮件「待发事件」落地形态 | **采纳**：复用既有 `notifications` 表 `channel=EMAIL, deliveryStatus=PENDING, metadata.eventKey`，零 schema 变更；T20 接线时按 `eventKey` 补发 |
| DECISION-4 | T1 接口用例规划路径与实际 M1 路由不一致 | **采纳以实际 M1 路由为准**；Tester 已在 T1 v0.2（M4）校正为 8 条 `/api` 路由，TestReviewer 第 2 轮核验关闭 |
| DECISION-5 | `ASSOCIATE`（专科）学历无 8 值培养阶段对应项 | **暂兜底 `BACHELOR_1` + 日志**，列为待确认产品口径，不阻断 G1/G2 |

## 评审回应（第 1 / 3 轮 `01a2b555-1db5-736b-b8e8-2b4451065b86`；第 2 / 3 轮 `01a2b5b8-832b-78f3-82b6-85a6d852df87`）

| 编号 | 评审要求摘要 | 本版处理 | 落地章节 |
| --- | --- | --- | --- |
| **REV-1** | 定义「同毕业学年手动关闭后不再自动重开、不重复通知」状态机；`autoEnableForStudent` 事务内按学年查重（优先零 schema 变更 `notifications.eventKey`）；补跨学年语义与并发 CAS 顺序 | **已解决**：新增 8 行状态机表（S0~S4 + 跨学年），选定零 schema 变更 `eventKey = t17.graduation_auto_enable:<targetGraduationYear>`；事务内先查 `userId + metadata.eventKey`（含毕业学年内手动关闭写入的 `MANUAL_DISABLE_OPT_OUT` 标记），再执行 `matchEnabled:false` 行 CAS，最后写通知/邮件事件/审计；明确 PostgreSQL 行锁串行化与定时/惰性/回填并发顺序；跨学年按 `targetGraduationYear` 换键重新判定，固定毕业年份不再命中 | §3、§「数据与状态」、§6 |
| **REV-2** | 锁定定时扫描唯一宿主（`StudentMatchScheduler` + 独立轻量 Queue），给出 job 名/固定 jobId/cron/tz、生命周期、Redis 与 `matchQueueEnabled` 降级、多实例去重、与惰性兜底 CAS 关系 | **已解决**：唯一宿主 `backend/src/student/student-match.scheduler.ts` + `student-match.queue.ts`（队列 `csep.student-match`，无 Worker）；job `student.match.auto_enable_daily`、固定 jobId `student-match:auto-enable-daily`、`repeat:{pattern:'0 1 * * *', tz:academicYearTimezone}`；给出 `OnModuleInit/OnModuleDestroy`、Redis 3s 探测与 `matchQueueEnabled=false` 降级、BullMQ repeatable 去重 + Redis Advisory 锁双保险；两入口共用 `GraduationMatchService` 的 `eventKey` + CAS | §4、§「受影响组件」 |
| **REV-3** | 给出 AC-5 未开启态完整 DTO/JSON 契约（`matchScore:number|null`、`reason:string|null`、顶层 `matchEnabled`/`hint`）、相近岗位筛选排序、分页/total、详情 404 与 `StudentJobsPage.tsx` 适配，对齐 Tester M2 | **已解决**：定稿 `MatchedJobItem`/`MatchedJobList` 字段放宽与顶层新增字段、完整 JSON 示例；相近岗位复用 `publishedJobWhere(dto)`（仅 PUBLISHED 未过期）且**不读/不计 `match_results`**，排序 MATCH 降级为发布时间降序、TIME/SALARY 保持；`total/page/pageSize` 同 M1；`GET /api/match/me/jobs/:jobId` 未开启态 404；写明前端挂载 `match-status` 与切换数据源/隐藏匹配度/禁用排序；与 T1 v0.2 M2、TestReviewer 第 2 轮一致 | §7、§「接口与契约边界」 |
| **REV-4** | 补扫描分页/批量上限、断点续跑、邮件/DB 超时、入队限速/背压、最坏容量估算与可观测指标 | **已解决**：游标分页 `batchSize=100(≤500)`、`maxPages=50`（5,000/次）、`system_configs` 断点续跑；DB 事务 5s 超时、SMTP 移出事务提交后执行且 10s 超时/并发 4；每批入队限速 200ms、队列等待 >2,000 或 Redis 降级时跳过入队并 `enqueueCleanup` 兜底；给出 N=5,000 最坏容量估算与 10 项 `student_match_*` 指标 | §5、§「非功能需求」 |
| **SUG-1** | 补 `AuditLog.result:'SUCCESS'` 与通知 `title/content` 必填字段及「提醒完善资料」口径 | **已采纳**：给出 5 类审计/通知字段表，全部显式 `result:'SUCCESS'`，站内/邮件标题正文均含「完善简历资料」，`Notification.title/content` 满足 NOT NULL | §3、§「数据与状态」 |
| **SUG-2** | 回填 DECISION 裁决，升版 v0.2，补修订记录与「评审回应」表 | **已采纳**：待决事项表回填 DECISION-1~5 终裁与 OP-5 边界确认；版本升 v0.2、状态「评审中」；新增本节与修订记录 | 元数据、§「待决事项」、§「修订记录」 |
| **SUG-3** | `approveStudent` 去重入队；明确 `matchEnabled=false` 后旧 `match_results` 清理时机 | **已采纳**：`approveStudent` 先调 `ensureAutoEnabledForUser`，与既有 `enqueueStudentChanged` 共用稳定 `studentCalculateJobId` 合并为 1 个任务；给出 4 层清理时机（入队 → `processRecalculate` STUDENT 分支资格 false 时 `deleteMany` → `processCleanup` OR 增 `matchEnabled:false` → 查询层实时复核），防止重开后读到旧分数 | §6、§「数据与状态」 |
| **SUG-4** | `academicYearStartMonth` 1~12 取值与 `target=Y+1` 语义约束 | **已采纳**：启动校验 1~12 与合法时区；生产固定 9，非 9 仅测试/运维配置、启动 WARN，上线前须 PM/Leader 确认；T1 `TC-F-T17-008` 属配置测试 | §2、RISK-10 |
| **REV-5**（第 2 轮，唯一阻断） | `csep.student-match`「不建 Worker」导致 repeatable job 触发链路断裂：repeatable job 必须有同名队列 Worker 消费才执行，需二选一定稿并补「重启后调度恢复」与单测口径 | **已解决（选方向 ①）**：`student-match.queue.ts` 内为 `csep.student-match` 建**最小 Worker**（`concurrency:1`、`lockDuration:120_000`，processor 调 `StudentMatchScheduler.runDailyScan(new Date())`），异常上抛 `attempts:1`、次日 repeatable 再触发；repeatable 负责「到点唤醒」、Advisory 锁 + `eventKey` + CAS 负责「执行幂等」；保留固定 jobId / repeat / 降级 / 指标口径不变。补「重启后调度恢复」：repeatable 计划存于 Redis，`OnModuleInit` 的 `queue.add` 幂等 upsert，重启跨过触发点的漏跑由次日扫描 + 惰性兜底补偿。不选方向 ② 理由：需自建时区 cron 与漏跑补偿、与 M1 既有降级/探测/指标体系一致性最低，方向 ① 修订面最小。单测口径 5 条（Worker/processor、注册幂等、重启恢复、降级、锁） | §4、§「受影响组件」、Backend 5 |
| **SUG-5**（第 2 轮） | §3「仅手动提前开启后关闭则首次自动开启允许一次」与 S1/S2 状态机字面歧义 | **已采纳**：限定该情形仅指**毕业学年之前**的手动提前开启后关闭（当时无 opt-out 标记）；毕业学年内手动关闭一律按 S1 写标记、按 S2 不重开；补两条对照单测（毕业学年前关闭→进入毕业学年自动开启一次；毕业学年内关闭→不重开不新增通知） | §3 |
| **SUG-6**（第 2 轮） | opt-out 标记复用 IN_APP 通知行会因反复手动关闭产生重复用户可见通知 | **已采纳**：标记写入前按 `userId + metadata.eventKey + trigger='MANUAL_DISABLE_OPT_OUT'` 查重，每学年至多 1 条；落点在 `PUT match-enabled(false)` 与通知字段表 | §3、§7、§「数据与状态」 |
| **SUG-7**（第 2 轮） | Advisory 锁释放防误删；背压跳过入队学生的补偿机制 | **已采纳**：① 锁释放改 Lua compare-and-del（`GET` 值 == `instanceId` 才 `DEL`），防锁过期被他实例获取后误删；② 背压跳过入队的学生 id 记入 `system_configs` 键 `t17.match_enqueue_deferred`（追加去重、上限 10,000、溢出 WARN），扫描结束时队列低于阈值即逐个补队（稳定 jobId 去重）并清空，次日扫描启动时先做同样检查 | §4（锁）、§5（deferred） |

## 修订记录

| 日期 | 版本 | 作者 | 变更摘要 |
| --- | --- | --- | --- |
| 2026-12-27 | v0.1 | Architect-liaoweimin | 基于 G0 定稿与 M1 现有代码产出初稿；完成 RISK-1 schema↔迁移一致性核对 |
| 2026-12-27 | v0.2 | Architect-liaoweimin | 按 ArchReviewer 第 1 轮 REV-1~4 / SUG-1~4 原地升版：新增同毕业学年 `eventKey` 查重 + CAS 状态机与手动关闭不重开；锁定 `StudentMatchScheduler` 唯一宿主与 repeatable job 生命周期；定稿 AC-5 未开启态 DTO/JSON 契约；补扫描上限/断点续跑/超时/背压/容量估算与可观测指标；回填 DECISION-1~5、通知/审计必填字段、去重入队与旧分数清理时机、学年起始月约束；补「评审回应」表 |
| 2026-12-27 | v0.3 | Architect-liaoweimin | 按 ArchReviewer 第 2 轮 REV-5 / SUG-5~7 原地升版：REV-5 选方向 ①，`csep.student-match` 增最小 Worker（`concurrency:1`，processor 调 `runDailyScan`）修复 repeatable 触发链路断裂，补重启后调度恢复说明与 5 条单测口径；SUG-5 限定「手动提前开启后关闭」发生于毕业学年之前并补两条对照单测；SUG-6 opt-out 标记写入前查重（每学年至多 1 条）；SUG-7 Advisory 锁 Lua compare-and-del + deferred 补偿（`system_configs` 键）；「评审回应」表含第 2 轮条目；G0 与 REV-1/3/4 定稿契约未回退 |
