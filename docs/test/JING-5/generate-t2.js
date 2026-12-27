// T2 补充用例生成与自检脚本 — JING-5 / T17 学生年级字段与匹配开关
// 基线：T1 v0.3.1（27 条）+ S3c 接口用例 v1.1（36 条）；本脚本只产 T2 增量，不改动前两者
const fs = require("fs");
const path = require("path");
const OUT = __dirname;

const meta = {
  key: "JING-5",
  title: "T17 学生年级字段与匹配开关",
  version: "T2 v1.0（补充用例 + 覆盖率评估，仅写用例不执行）",
  source: "G3 汇合门禁 PASS 评论 `01a2b634-dc07-7d37-be38-45e9138ed410`；[T1 v0.3.1](mention://doc/70f94a80-fe07-4882-b459-d9dc8e8f1399)（revision 4）；[接口用例 v1.1](mention://doc/82828deb-df42-45e0-97f7-bc5844ab6d96)（revision 2）；[API 契约 v1.1](mention://doc/c785026d-d56c-4778-ac51-3d12077b00ef) + `openapi.json` 1.1.0；[技术设计 v0.3](mention://doc/f7965863-3d64-47e5-85dd-8761bc2df24e)（revision 3）",
  generated_at: "2026-12-27",
};

const cases = [
  // ============ T2 增量功能用例（承接 T1 终审 Minor + FrontendReviewer 登记） ============
  {
    case_id: "TC-F-T17-028",
    kind: "functional",
    module: "通知偏好与降级/notifyInApp·notifyEmail 关闭分支",
    coverage_dimension: "异常场景",
    priority: "P2",
    title: "通知偏好关闭分支：notifyInApp=false 跳过站内、notifyEmail=false 保留邮件账本带 suppressedByPreference，eventKey 查重与自动开启不受影响",
    preconditions: [
      "1. 时钟锁定 2026-09-01 00:00（Asia/Shanghai，targetGraduationYear=2027）",
      "2. 造数 S_NO_INAPP（ACTIVE + VISIBLE_TO_ENTERPRISE + graduationYear=2027 + matchEnabled=false + user.notifyInApp=false + user.notifyEmail=true）与 S_NO_EMAIL（同条件但 notifyInApp=true + notifyEmail=false）",
      "3. 两学生测试前 notifications 无 eventKey=t17.graduation_auto_enable:2027 记录；SMTP 未配置（模拟 T20 未接入降级）",
    ],
    test_data: "eventKey=t17.graduation_auto_enable:2027；preferences ∈ {(false,true), (true,false)}；GET /api/students/me/privacy 只读回显 notifyInApp/notifyEmail",
    steps: [
      "1. 分别以两学生调用 GET /api/students/me/privacy 核对偏好回显，再由 csep.student-match 最小 Worker（concurrency=1）消费 repeatable job 触发毕业学年自动开启",
      "2. 查询两学生 Student 表开关、notifications 表（IN_APP / EMAIL 两类）与 auditLog",
      "3. 再次触发扫描与 GET /api/students/me/match-status，核对重复触发时通知与审计条数",
    ],
    expected_results: [
      "1. 偏好回显与造数一致；自动开启均成功（matchEnabled=true、matchAutoEnabled=true、matchEnabledAt 非空），无异常",
      "2. S_NO_INAPP：站内 IN_APP 恰 0 条，EMAIL PENDING 账本恰 1 条（metadata.eventKey=...2027、errorMessage='SMTP_HOST 未配置或 T20 未接入'）；S_NO_EMAIL：站内 IN_APP SENT 恰 1 条，EMAIL PENDING 账本仍恰 1 条且 metadata.suppressedByPreference=true（必备账本保证查重）；两者 auditLog(student.match.auto_enable, result='SUCCESS') 各恰 1 条",
      "3. 重复触发均命中 eventKey 查重返回 ALREADY_DECIDED，站内/邮件账本与审计条数不增加，开关不被回滚（设计 §3/非功能需求；后端 graduation-match.service.spec.ts:214 口径一致）",
    ],
    trace: "设计 §3 通知偏好 / AC-3 / T1 终审 Minor-4 / TC-F-T17-013, TC-F-T17-027",
    ac: ["AC-3"],
    functional_refs: ["TC-F-T17-013", "TC-F-T17-027"],
  },
  {
    case_id: "TC-F-T17-029",
    kind: "functional",
    module: "学生端匹配结果/双态渲染回归",
    coverage_dimension: "边界场景",
    priority: "P2",
    title: "未开启态首拉闪烁与 hint 同源回归：按最终态断言（P13 提示条、匹配度隐藏、筛选禁用、P12 合成 hint）",
    preconditions: [
      "1. 造数 S_LOW_B（ACTIVE + VISIBLE_TO_ENTERPRISE + graduationYear=2029 + matchEnabled=false，锁定 2026-09-01 target=2027）",
      "2. 库中已有 PUBLISHED 未过期岗位，前端为 S3a 交付版本（未做 S-B/S-C 单独返工）",
    ],
    test_data: "P13 /student/jobs；P12 /student/privacy；hint=\"进入毕业学年自动开启，可手动提前开启\"",
    steps: [
      "1. 以 S_LOW_B 登录并直接进入 P13 /student/jobs，等待 match-status 决议与列表最终态渲染完成",
      "2. 核对提示条文案、匹配度环/理由、按匹配度排序与 keyword/major/发布时间筛选控件状态",
      "3. 进入 P12 关闭匹配开关成功后核对提示条（关闭态 hint 为前端按已知文案合成值，非 API-5 响应字段）",
    ],
    expected_results: [
      "1. 最终态数据源为 GET /api/match/me/jobs，列表仅含 PUBLISHED 未过期岗位；允许加载态短暂数据源切换（S-B 登记的 UX 时序行为），但最终态无残留 M1 匹配分",
      "2. 提示条显示契约原文「进入毕业学年自动开启，可手动提前开启」（API-4 matchHint 与 API-6 hint 同源，S-C）；匹配度环/匹配理由不渲染、无 NaN%/空百分号残留；「按匹配度排序」禁用并自动切发布时间降序，keyword/major/发布时间筛选禁用（契约 API-6 参数子集外）",
      "3. P12 关闭成功后提示条按契约原文展示「进入毕业学年自动开启，可手动提前开启」；该文案为前端合成值（prev.hint ?? MATCH_HINT_DISABLED），非 API-5 响应字段（S-D，注释待 T2/T3 登记），不出现 undefined/null 文案",
    ],
    trace: "FrontendReviewer S-B/S-C/S-D 登记 / AC-5 / TC-F-T17-019",
    ac: ["AC-5"],
    functional_refs: ["TC-F-T17-019"],
  },
  // ============ T2 增量接口用例（承接 B-1 异常降级、通知偏好、定时 Worker 隔离） ============
  {
    case_id: "TC-I-T17-037",
    kind: "api",
    api_id: "API-6",
    method: "GET",
    path: "/api/match/me/jobs",
    module: "学生端匹配结果/双态 DTO（API-6、API-7）",
    coverage_dimension: "异常场景",
    priority: "P1",
    title: "B-1 兜底异常降级分支（故障注入）：ensureAutoEnabledForUser 抛错/超时仅 WARN 不阻断查询，返回未开启态 DTO",
    preconditions: [
      "1. 时钟锁定 2026-09-01 00:00（Asia/Shanghai，target=2027）",
      "2. 造数 S_GRAD_FAIL（ACTIVE + VISIBLE_TO_ENTERPRISE + graduationYear=2027 + matchEnabled=false）与 PUBLISHED 岗位",
      "3. 通过测试桩/依赖注入令 GraduationMatchService.ensureAutoEnabledForUser 抛错或超时（T3 故障注入开关；T2 只写用例不执行）",
    ],
    test_data: "故障注入：ensureAutoEnabledForUser reject(Error)；hint=\"进入毕业学年自动开启，可手动提前开启\"",
    steps: [
      "1. 不先调用 API-4，直接以 S_GRAD_FAIL 调用 GET /api/match/me/jobs（默认参数）",
      "2. 核对响应顶层、items[]、服务端日志与 notifications/auditLog 表",
      "3. 解除故障注入后再次调用同一接口，核对恢复自动开启",
    ],
    expected_results: [
      "1. 返回 HTTP 200（不因兜底异常 500），顶层 matchEnabled:false、hint:\"进入毕业学年自动开启，可手动提前开启\"，items[] 的 matchId/matchScore/reason/computedAt 全 null（未开启态 DTO 完整）",
      "2. 服务端仅记录 WARN「match jobs 惰性兜底失败（userId=...）」不抛未捕获异常；不写 CAS、不新增通知/审计（与 TC-I-T17-036 成功分支形成对照；后端 match-query.service.spec.ts 新增降级单测口径一致）",
      "3. 解除故障后再次调用触发 CAS 自动开启恰一次，返回 200 且顶层 hint:null、matchEnabled:true、站内通知恰 1 条 + 邮件事件 1 条",
    ],
    trace: "TestReviewer 第 2/3 轮关注点② / B-1 降级分支 / AC-3, AC-5 / TC-I-T17-036",
    ac: ["AC-3", "AC-5"],
    functional_refs: ["TC-F-T17-014"],
  },
  {
    case_id: "TC-I-T17-038",
    kind: "api",
    api_id: "API-4",
    method: "GET",
    path: "/api/students/me/match-status",
    module: "匹配开关/状态接口（API-4、API-5）",
    coverage_dimension: "异常场景",
    priority: "P2",
    title: "notifyInApp=false + notifyEmail=true：自动开启跳过站内通知，EMAIL PENDING 必备账本落库且 eventKey 查重有效",
    preconditions: [
      "1. 时钟锁定 2026-09-01 00:00（Asia/Shanghai，target=2027），SMTP 未配置",
      "2. 造数 S_PREF_NO_INAPP（ACTIVE + VISIBLE_TO_ENTERPRISE + graduationYear=2027 + matchEnabled=false + notifyInApp=false + notifyEmail=true），测试前无 eventKey 通知记录",
    ],
    test_data: "eventKey=t17.graduation_auto_enable:2027；用户通知偏好 (notifyInApp=false, notifyEmail=true)",
    steps: [
      "1. 以 S_PREF_NO_INAPP 调用 GET /api/students/me/match-status 触发惰性兜底",
      "2. 查询 notifications 表与 auditLog，再调用 GET /api/students/me/match-status 重复触发",
      "3. 以同学生调用 PUT /api/students/me/match-enabled { \"matchEnabled\": false }，随后再次触发扫描，核对偏好关闭下的 opt-out 幂等",
    ],
    expected_results: [
      "1. 返回 200，matchEnabled=true、matchAutoEnabled=true、hint:null",
      "2. IN_APP 通知恰 0 条；channel=EMAIL、deliveryStatus=PENDING、metadata.eventKey=t17.graduation_auto_enable:2027 账本恰 1 条（errorMessage='SMTP_HOST 未配置或 T20 未接入'）；auditLog(student.match.auto_enable, result='SUCCESS') 恰 1 条；第二次调用不新增账本",
      "3. 关闭响应 200 且 match_auto_enabled=false；opt-out 标记与 EMAIL 账本共用 eventKey 查重，后续扫描不重开、不新增通知（REQ：偏好关闭不破坏查重账本）",
    ],
    trace: "T1 终审 Minor-4 / 设计 §3 通知偏好 / AC-3 / TC-F-T17-013, TC-F-T17-027",
    ac: ["AC-3"],
    functional_refs: ["TC-F-T17-013", "TC-F-T17-027"],
  },
  {
    case_id: "TC-I-T17-039",
    kind: "api",
    api_id: "API-4",
    method: "GET",
    path: "/api/students/me/match-status",
    module: "匹配开关/状态接口（API-4、API-5）",
    coverage_dimension: "异常场景",
    priority: "P2",
    title: "notifyInApp=true + notifyEmail=false：站内 SENT 1 条，EMAIL 必备账本带 suppressedByPreference=true 且不真实投递",
    preconditions: [
      "1. 时钟锁定 2026-09-01 00:00（Asia/Shanghai，target=2027），SMTP 已配置（验证偏好屏蔽真实投递）",
      "2. 造数 S_PREF_NO_EMAIL（ACTIVE + VISIBLE_TO_ENTERPRISE + graduationYear=2027 + matchEnabled=false + notifyInApp=true + notifyEmail=false）",
    ],
    test_data: "eventKey=t17.graduation_auto_enable:2027；用户通知偏好 (notifyInApp=true, notifyEmail=false)",
    steps: [
      "1. 以 S_PREF_NO_EMAIL 调用 GET /api/students/me/match-status 触发惰性兜底",
      "2. 查询 notifications 表、邮件投递器调用记录与 auditLog",
      "3. 再次调用 GET /api/students/me/match-status 并以同学生调用 GET /api/match/me/jobs 核对幂等",
    ],
    expected_results: [
      "1. 返回 200，matchEnabled=true、matchAutoEnabled=true、hint:null",
      "2. channel=IN_APP、deliveryStatus=SENT 恰 1 条；channel=EMAIL、deliveryStatus=PENDING、metadata.suppressedByPreference=true 与 metadata.eventKey=...2027 账本恰 1 条；邮件投递器未发起真实 sendMail（emailPending=false）；auditLog 恰 1 条",
      "3. 重复触发均命中 eventKey 查重，站内/邮件账本不增加、不重发邮件，列表返回开启态 DTO（hint:null）",
    ],
    trace: "T1 终审 Minor-4 / 设计 §3 通知偏好 / AC-3 / TC-F-T17-013, TC-F-T17-027",
    ac: ["AC-3"],
    functional_refs: ["TC-F-T17-013", "TC-F-T17-027"],
  },
  {
    case_id: "TC-I-T17-040",
    kind: "api",
    api_id: "API-4 / API-6",
    method: "ALL",
    path: "csep.student-match repeatable job + /api/students/me/match-status + /api/match/me/jobs",
    module: "定时与幂等/Worker 隔离与三入口并发",
    coverage_dimension: "全量场景",
    priority: "P1",
    title: "定时 Worker 隔离与三入口并发 CAS 幂等：repeatable concurrency=1 与 API-4/API-6 同时命中同一学生仅开启一次、通知恰 1 条",
    preconditions: [
      "1. 时钟锁定 2026-09-01 00:00（Asia/Shanghai，target=2027）；真实 Redis 与独立 csep.student-match 最小 Worker（concurrency=1，避免与 T3 其他任务共用队列）",
      "2. 造数 S_CONC（ACTIVE + VISIBLE_TO_ENTERPRISE + graduationYear=2027 + matchEnabled=false），测试前 notifications 无 eventKey=t17.graduation_auto_enable:2027 记录",
      "3. T3 环境侧隔离说明：本用例须在 Worker 独立消费 repeatable job 的环境执行；T2 仅落用例不执行（TestReviewer 第 2/3 轮关注点①）",
    ],
    test_data: "eventKey=t17.graduation_auto_enable:2027；三入口并发：定时扫描 / API-4 / API-6",
    steps: [
      "1. 在同一时刻触发 csep.student-match repeatable job（Worker concurrency=1）并并发调用 S_CONC 的 GET /api/students/me/match-status 与 GET /api/match/me/jobs",
      "2. 查询 Student 表、notifications 表、auditLog 与 match_results 重算入队记录",
      "3. 次日再次触发定时扫描与两惰性入口，核对跨日幂等",
    ],
    expected_results: [
      "1. 三个入口全部返回 200 无 500；事务内 eventKey 查重 + Student 行 CAS 保证仅一个事务翻转成功，败者 count=0 不写通知",
      "2. matchEnabled=true、matchAutoEnabled=true、matchEnabledAt 唯一；站内 IN_APP SENT 恰 1 条 + 邮件 EMAIL PENDING 账本恰 1 条（共用 eventKey=t17.graduation_auto_enable:2027）、auditLog(student.match.auto_enable, result='SUCCESS') 恰 1 条；稳定 jobId 入队重算合并为至多 1 个待处理任务",
      "3. 次日扫描与惰性入口均命中同 eventKey 返回 ALREADY_DECIDED，无重复通知/审计/入队；与设计 v0.3「并发与幂等证明」及 TC-I-T17-012/036 口径一致",
    ],
    trace: "TestReviewer 第 2/3 轮关注点① / B-1 三入口并发 / AC-3 / TC-I-T17-012, TC-I-T17-036",
    ac: ["AC-3"],
    functional_refs: ["TC-F-T17-007", "TC-F-T17-014"],
  },
];

// 机械校验
const bad = [];
const ids = new Set();
for (const c of cases) {
  if (!Array.isArray(c.steps) || !Array.isArray(c.expected_results) || c.steps.length !== c.expected_results.length) bad.push(c.case_id + ":1:1");
  if (!["P1", "P2", "P3"].includes(c.priority)) bad.push(c.case_id + ":priority");
  if (!c.module.includes("/")) bad.push(c.case_id + ":module-layer");
  if (ids.has(c.case_id)) bad.push(c.case_id + ":dup");
  ids.add(c.case_id);
  if (/\{LQ\}|\[TBD\]|\[占位\]|XXX|password\s*[:=]\s*"[^"]+"/i.test(JSON.stringify(c))) bad.push(c.case_id + ":placeholder-or-secret");
}
if (bad.length) {
  console.error("机械校验失败:", bad.join(", "));
  process.exit(1);
}

const functional = cases.filter((c) => c.kind === "functional");
const api = cases.filter((c) => c.kind === "api");
const out = {
  jira_key: meta.key,
  version: meta.version,
  source: meta.source,
  generated_at: meta.generated_at,
  baseline: "T1 v0.3.1（27 条）+ 接口用例 v1.1（36 条）；本 JSON 仅含 T2 增量，不替代基线",
  functional,
  api,
  generated_summary: { total: cases.length, functional: functional.length, api: api.length },
  supersedes: [],
};
fs.writeFileSync(path.join(OUT, "test_cases_t2.json"), JSON.stringify(out, null, 2) + "\n", "utf8");

const lines = [
  `# T2 补充用例 — ${meta.key} ${meta.title}`,
  "",
  `- 版本：${meta.version}`,
  `- 生成日期：${meta.generated_at}`,
  `- 状态：仅写用例、未执行；与 [T1 v0.3.1](mention://doc/70f94a80-fe07-4882-b459-d9dc8e8f1399)（revision 4）及 [接口用例 v1.1](mention://doc/82828deb-df42-45e0-97f7-bc5844ab6d96)（revision 2）分开落盘，基线不回退`,
  `- 依据：${meta.source}`,
  "- XMind / 导入 JIRA：N/A（本工作区无 Jira/Apifox 连接）；Apifox 三 ID N/A，不导入",
  "",
  `## 增量概览（${functional.length} 条功能 + ${api.length} 条接口 = ${cases.length} 条）`,
  "",
  "| ID | 类型 | API-ID / AC | 承接来源 | 标题 |",
  "| --- | --- | --- | --- | --- |",
  ...cases.map((c) => `| ${c.case_id} | ${c.kind === "api" ? "接口" : "功能"} | ${c.api_id ? c.api_id + " / " : ""}${c.ac.join(", ")} | ${c.trace} | ${c.title} |`),
  "",
  "## 用例正文",
  "",
];

for (const c of cases) {
  lines.push(`### ${c.case_id}｜${c.title}`, "");
  lines.push(`- 类型 / 模块 / 维度 / 优先级：${c.kind === "api" ? "接口用例" : "功能用例"} / ${c.module} / ${c.coverage_dimension} / ${c.priority}`);
  lines.push(`- 追溯：${c.trace}`);
  if (c.api_id) lines.push(`- API-ID / 方法路径：\`${c.api_id}\` · \`${c.method} ${c.path}\``);
  lines.push("- 前置条件：");
  for (const p of c.preconditions) lines.push(`  - ${p}`);
  lines.push(`- 测试数据：${c.test_data}`);
  lines.push("- 步骤与预期结果（1:1）：");
  for (let i = 0; i < c.steps.length; i++) {
    lines.push(`  - 步骤 ${c.steps[i]}`);
    lines.push(`  - 预期 ${c.expected_results[i]}`);
  }
  lines.push("");
}

lines.push(
  "## 自检",
  "",
  `- 机械校验：${cases.length}/${cases.length} 步骤预期 1:1 等长非空，ID 连续无重复，无 P0，无占位符/写死账号密码，module 全 \`/\` 分层`,
  "- 基线隔离：T1 v0.3.1 主副本仅回改 3 项登记 Minor（TC-012/018 枚举、TC-024 断言）；接口用例 v1.1 主副本 revision 2 原样不动",
  "- 执行边界：T2 只做静态缺口评估与增量用例编写，不执行接口/页面调用；T3 在本地验证模式下按上述用例执行",
  "",
);

fs.writeFileSync(path.join(OUT, "t2-additional-cases.md"), lines.join("\n"), "utf8");
console.log(`generated T2 ${cases.length} additional cases (functional=${functional.length}, api=${api.length}), 1:1 check passed`);
