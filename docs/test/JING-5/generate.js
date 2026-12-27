// T1 用例生成与自检脚本 — JING-5 / T17 学生年级字段与匹配开关
// 依据：G0 定稿（Leader 2026-12-27 02:18:28）AC-1~AC-6、BR-1~BR-6、OP-1 人类答复
const fs = require("fs");
const path = require("path");
const OUT = __dirname;

const meta = {
  key: "JING-5",
  title: "T17 学生年级字段与匹配开关",
  version: "v0.3.1（T2 仅回改登记 Minor：TC-012/018 枚举字面量、TC-024 补 match_auto_enabled=false 断言；用例集仍 27 条，AC 覆盖不回退）",
  source: "《学生就业平台-需求规格说明书-v1.5》§2.3/§3/§6 F1-01/F2-01/F2-08/F12-04/§6A P02/P11/P12/P17/§7 Student/§8/§9；M2任务拆分.md；JING-5 G0 定稿评论；[JING-5 技术设计 v0.3](mention://doc/f7965863-3d64-47e5-85dd-8761bc2df24e)（revision 3）",
  generated_at: "2026-12-27",
};

const cases = [
  // ============ 模块1：学生认证与年级落库（AC-1） ============
  {
    case_id: "TC-F-T17-001",
    module: "学生认证/注册与年级落库",
    coverage_dimension: "全量场景",
    title: "P02 注册页展示 8 个培养阶段选项，选择本科大一并提交后落库 Student 且默认不参与匹配",
    preconditions: [
      "1. 打开部署环境 /register/student（P02 学生注册认证），服务与 PostgreSQL 16 + pgvector 正常",
      "2. 造数：准备未使用的学号 S_NEW_001、校内域邮箱 E_NEW_001、可接收验证码的测试邮箱",
      "3. 当前无该学号/邮箱的在册账号",
    ],
    test_data: "gradeStage=BACHELOR_1（本科大一）；graduationYear=2029；privacyLevel=ADMIN_ONLY（默认）",
    steps: [
      "1. 进入 /register/student，查看「培养阶段/年级」字段",
      "2. 依次展开下拉，核对全部选项文案",
      "3. 选择「本科大一」，填写学号、姓名、校内邮箱、专业、入学年份、毕业年份、密码、确认密码，获取并填入邮箱验证码，勾选协议后点击提交",
      "4. 以就业办审核账号登录 /admin/students 审核通过，再由该学生登录 /student/resume 查看基本信息，并查询 Student 表对应记录",
    ],
    expected_results: [
      "1. 「培养阶段/年级」为必选字段，标注与需求一致",
      "2. 下拉包含且仅包含 8 项：本科大一~大四、硕士研一~研三、博士，无多余或缺失枚举",
      "3. 提交成功，提示进入就业办审核；无必填/验证码错误",
      "4. 审核通过后 P11 显示「本科大一」；库中 grade_stage=BACHELOR_1、match_enabled=false、match_auto_enabled=false、match_enabled_at=NULL，学生默认不参与匹配",
    ],
    priority: "P1",
    case_type: "功能流程",
    trace: "AC-1 / FR-1 / BR-1",
  },
  {
    case_id: "TC-F-T17-002",
    module: "学生认证/注册与年级落库",
    coverage_dimension: "全量场景",
    title: "培养阶段 8 个枚举值（本科大一~大四/硕士研一~研三/博士）逐一保存均可正确落库",
    preconditions: [
      "1. 登录具备【学生中心·简历编辑】权限的已激活学生账号",
      "2. 造数：8 个学生别名 S_STAGE_1~S_STAGE_8，或同一学生在 P11 依次切换 8 个枚举值保存",
    ],
    test_data: "BACHELOR_1/2/3/4、MASTER_1/2/3、DOCTORATE",
    steps: [
      "1. 进入 学生中心 → 简历编辑（/student/resume）→ 基本信息 Tab，定位「培养阶段/年级」",
      "2. 依次选择本科大一、大二、大三、大四、硕士研一、研二、研三、博士，每次点击保存并刷新页面",
      "3. 对每次保存查询 Student.grade_stage",
    ],
    expected_results: [
      "1. 字段可见且可编辑，展示当前培养阶段",
      "2. 每次保存提示成功，刷新后回显与所选值一致",
      "3. 落库枚举与 BACHELOR_1..4 / MASTER_1..3 / DOCTORATE 一一对应，无类型或大小写错配",
    ],
    priority: "P2",
    case_type: "功能流程",
    trace: "AC-1 / BR-1",
  },
  {
    case_id: "TC-F-T17-003",
    module: "学生认证/注册与年级落库",
    coverage_dimension: "边界场景",
    title: "培养阶段未选、传非法枚举或必填项缺失时注册被拒且不落库",
    preconditions: [
      "1. 打开 /register/student",
      "2. 造数：未使用学号 S_INVALID_001、非校内域邮箱、错误验证码、非法枚举字符串 GRADE_9",
    ],
    test_data: "gradeStage=空/null/\"GRADE_9\"；重复学号 S_NEW_001；非校内域邮箱",
    steps: [
      "1. 不选择培养阶段，填写其余必填项后点击提交",
      "2. 通过接口 POST /api/students/register 直接以 gradeStage=\"GRADE_9\" 提交注册请求",
      "3. 分别通过 POST /api/students/register 提交重复学号、非校内域邮箱、错误验证码、密码少于 8 位的请求",
      "4. 查询 Student 表是否新增对应记录",
    ],
    expected_results: [
      "1. 前端提示培养阶段为必填，不发起有效注册提交",
      "2. POST /api/students/register 返回 400 及明确字段错误提示，不创建账号",
      "3. 重复学号/邮箱、非校内域邮箱、验证码错误、弱密码均返回 400 并给出对应提示",
      "4. Student 表无新增脏数据，无默认 BACHELOR_1 被误写入的情况",
    ],
    priority: "P3",
    case_type: "输入验证",
    trace: "AC-1 / BR-1",
  },
  {
    case_id: "TC-F-T17-004",
    module: "工程验收/数据迁移与构建",
    coverage_dimension: "全量场景",
    title: "schema 残留与 Prisma 迁移 SQL 一致性核对，PostgreSQL 16 + pgvector 环境可部署",
    preconditions: [
      "1. 造数：可空库重建的 PostgreSQL 16 实例（启用 pgvector 扩展），后端依赖已安装；对线上数据库先备份或在 shadow DB 演练，不在未备份库直接执行",
      "2. 工作区存在 .t17-schema-patch.js 写入的 schema 残留，需核对是否已有对应迁移 SQL（RISK-1）；确认 .t17-schema-patch.js 不再重复执行",
    ],
    test_data: "enum training_stage；列 grade_stage / match_enabled / match_enabled_at / match_auto_enabled；索引 match_enabled",
    steps: [
      "1. 对比 backend/prisma/schema.prisma 与 backend/prisma/migrations 下全部迁移 SQL，并确认 .t17-schema-patch.js 不再执行",
      "2. 在空库执行 npx prisma migrate deploy，再执行 npx prisma migrate status / npx prisma migrate diff --from-migrations --to-schema-datamodel",
      "3. 查询枚举 pg_enum、information_schema.columns、pg_indexes，并核对 backend/node_modules/.prisma/client/index.d.ts 生成类型与库中实际列一致",
      "4. 重复执行一次 npx prisma migrate deploy，并运行既有后端单测",
    ],
    expected_results: [
      "1. schema 中新增字段与迁移 SQL 一一对应，无「schema 已改但迁移缺失」的漂移；残留补丁脚本未再次运行",
      "2. migrate deploy 返回成功；migrate status 无 pending/drift；diff 输出为空",
      "3. training_stage 含 8 个枚举值；grade_stage 非 NULL 默认 BACHELOR_1；match_enabled 非 NULL 默认 false；match_auto_enabled 非 NULL 默认 false；match_enabled_at 为 timestamptz(3) 可空；match_enabled 索引存在；Prisma Client 类型与库中列一一对应",
      "4. 重复部署幂等不报错，既有单测全绿，pgvector 相关能力与 M1 基线不受影响",
    ],
    priority: "P1",
    case_type: "功能流程",
    trace: "AC-1 / FR-6 / RISK-1",
  },
  {
    case_id: "TC-F-T17-005",
    module: "工程验收/数据迁移与构建",
    coverage_dimension: "边界场景",
    title: "M1 存量 Student 数据迁移回填：按学历/入学/毕业年份回填年级，毕业学年且对企业可见者开启并补发一次通知",
    preconditions: [
      "1. 造数：迁移前已存在 M1 存量学生 S_OLD_GRAD（ACTIVE + VISIBLE_TO_ENTERPRISE + graduationYear=2027）、S_OLD_LOW（ACTIVE + VISIBLE_TO_ENTERPRISE + graduationYear=2028）、S_OLD_PRIV（ACTIVE + ADMIN_ONLY + graduationYear=2027）；测试时钟锁定 2026-09-01 00:00（Asia/Shanghai，目标毕业年份=2027）",
    ],
    test_data: "存量 3 类样本：毕业学年对企业可见 / 非毕业学年对企业可见 / 毕业学年仅就业办可见；eventKey=t17.graduation_auto_enable:2027",
    steps: [
      "1. 记录迁移前上述 3 名存量学生的 graduationYear、degree、privacyLevel 与 M1 匹配结果",
      "2. 执行 T17 迁移与回填脚本（npx prisma migrate deploy + npx ts-node prisma/t17-backfill.ts）",
      "3. 核对 3 名学生的 grade_stage、match_enabled、match_auto_enabled、通知记录（channel/deliveryStatus/metadata.eventKey/title/content）与 auditLog",
      "4. 以企业账号登录 /company/students 对比迁移前后推荐学生列表",
      "5. 再次执行同一回填脚本验证幂等重跑",
    ],
    expected_results: [
      "1. 迁移前基线已记录，可作为回归对照",
      "2. 迁移与回填成功，无未捕获异常",
      "3. S_OLD_GRAD 回填对应年级且 match_enabled=true、match_auto_enabled=true，按 REV-1 状态机复用 autoEnableForStudent 单事务写入：站内 IN_APP SENT 1 条 + 邮件事件 EMAIL 1 条，两条共用 metadata.eventKey=t17.graduation_auto_enable:2027、trigger='GRADUATION_YEAR'、academicYear=2026、graduationYear=2027、reminder='完善资料'，title/content 非空且含「完善简历资料」提醒，auditLog(student.match.auto_enable) result='SUCCESS'；S_OLD_LOW 与 S_OLD_PRIV 的 match_enabled=false、无补发通知、无 eventKey 账本（DECISION-1）",
      "4. S_OLD_GRAD 保持在企业推荐列表，S_OLD_PRIV 不出现，S_OLD_LOW 不因回填进入推荐列表；M1 既有匹配结果无回归",
      "5. 重复回填命中同 eventKey 查重与 Student 行 CAS（count=0），不重复开启、不重复补发通知，各表记录与步骤 3/4 一致",
    ],
    priority: "P2",
    case_type: "功能流程",
    trace: "AC-1 / OP-4 / RISK-4",
  },

  // ============ 模块2：毕业学年判定与自动开启（AC-3 / BR-3） ============
  {
    case_id: "TC-F-T17-006",
    module: "毕业学年/判定与自动开启",
    coverage_dimension: "边界场景",
    title: "1~8 月（2026-07-15）按毕业年份=2026 自动开启，2027 届不开",
    preconditions: [
      "1. 测试时钟可控（academicYearStartMonth=9）；造数 S_GRAD_2026（ACTIVE + VISIBLE_TO_ENTERPRISE + graduationYear=2026 + matchEnabled=false）与 S_LOW_2027（同条件但 graduationYear=2027）",
    ],
    test_data: "当前日期=2026-07-15 → 所属学年 2025-2026（Y=2025）→ 目标毕业年份 Y+1=2026",
    steps: [
      "1. 将系统当前日期注入为 2026-07-15 23:59（Asia/Shanghai，UTC+8；academicYearTimezone=Asia/Shanghai）",
      "2. 由 csep.student-match 最小 Worker（concurrency=1）消费 repeatable job 触发每日扫描，对 S_GRAD_2026 与 S_LOW_2027 执行判定",
      "3. 查询两名学生的 match_enabled、match_auto_enabled、match_enabled_at 与通知记录",
    ],
    expected_results: [
      "1. 系统判定当前属于 2025-2026 学年，目标毕业年份为 2026（不是自然年 2026+1）",
      "2. 扫描执行成功",
      "3. S_GRAD_2026 的 match_enabled=true、match_auto_enabled=true、match_enabled_at 非空并产生通知；S_LOW_2027 保持 match_enabled=false、match_auto_enabled=false、无通知",
    ],
    priority: "P1",
    case_type: "边界值",
    trace: "AC-3 / BR-3 / OP-1",
  },
  {
    case_id: "TC-F-T17-007",
    module: "毕业学年/判定与自动开启",
    coverage_dimension: "边界场景",
    title: "9~12 月（2026-09-01）按毕业年份=2027 自动开启，2026 届不新触发",
    preconditions: [
      "1. 测试时钟可控（academicYearStartMonth=9、academicYearTimezone=Asia/Shanghai）；造数 S_GRAD_2027（ACTIVE + VISIBLE_TO_ENTERPRISE + graduationYear=2027 + matchEnabled=false）、S_PREV_2026（同条件但 graduationYear=2026 + matchEnabled=false）与 S_ALREADY_ON_2026（ACTIVE + VISIBLE_TO_ENTERPRISE + graduationYear=2026 + matchEnabled=true）",
    ],
    test_data: "当前日期=2026-09-01 00:00（Asia/Shanghai，UTC+8）→ 所属学年 2026-2027（Y=2026）→ 目标毕业年份 Y+1=2027",
    steps: [
      "1. 将系统当前日期注入为 2026-09-01 00:00（Asia/Shanghai，UTC+8）",
      "2. 由 csep.student-match 最小 Worker（concurrency=1）消费 repeatable job 触发每日扫描，对 S_GRAD_2027、S_PREV_2026、S_ALREADY_ON_2026 执行判定",
      "3. 查询 S_GRAD_2027 与 S_PREV_2026 的 match_enabled、match_auto_enabled 与通知记录",
      "4. 核对已开启样本 S_ALREADY_ON_2026 的 match_enabled 与通知记录",
    ],
    expected_results: [
      "1. 系统判定当前属于 2026-2027 学年，目标毕业年份为 2027（9 月学年切换立即生效）",
      "2. 扫描执行成功",
      "3. S_GRAD_2027 自动开启并产生通知；S_PREV_2026 不触发自动开启、不产生新通知（前置 matchEnabled=false，学年切换不为已过毕业年份学生自动开启）",
      "4. 已开启样本 S_ALREADY_ON_2026 保持 match_enabled=true，不因学年切换被静默关闭，且不新增通知；其旧学年账本 eventKey=t17.graduation_auto_enable:2026 与当前目标 2027 按学年隔离，跨学年换键不误触发/不误关（REV-1）",
    ],
    priority: "P1",
    case_type: "边界值",
    trace: "AC-3 / BR-3 / OP-1",
  },
  {
    case_id: "TC-F-T17-008",
    module: "毕业学年/判定与自动开启",
    coverage_dimension: "边界场景",
    title: "8 月 31 日 23:59 与 9 月 1 日 00:00 的学年切换边界及可配置起始月生效",
    preconditions: [
      "1. 测试时钟可控（academicYearTimezone=Asia/Shanghai、默认 academicYearStartMonth=9）；造数 S_EDGE_2026（graduationYear=2026）、S_EDGE_2027（graduationYear=2027）与独立新样本 S_CFG_2027（graduationYear=2027），三者均为 ACTIVE + VISIBLE_TO_ENTERPRISE + matchEnabled=false 且无任何自动开启通知",
    ],
    test_data: "T1=2026-08-31 23:59:59（Asia/Shanghai）；T2=2026-09-01 00:00:00（Asia/Shanghai）；T3=2026-08-05 00:00:00（Asia/Shanghai，startMonth=8）",
    steps: [
      "1. 注入 T1（Asia/Shanghai）并由 csep.student-match 最小 Worker 消费 repeatable job（concurrency=1）触发扫描，查询 S_EDGE_2026 与 S_EDGE_2027 的开关与通知",
      "2. 注入 T2（Asia/Shanghai）并再次触发扫描，查询两名学生的开关与通知",
      "3. 引入尚未触发过的独立新样本 S_CFG_2027（不复用已开启样本、不依赖重置），将 academicYearStartMonth 临时改为 8，注入 T3（Asia/Shanghai）触发扫描，查询 S_CFG_2027 的开关、match_auto_enabled 与 notifications 记录",
      "4. 恢复默认配置 academicYearStartMonth=9",
    ],
    expected_results: [
      "1. T1（Asia/Shanghai）下 Y=2025、目标毕业年份=2026：仅 S_EDGE_2026 自动开启并产生通知，S_EDGE_2027 不开",
      "2. T2（Asia/Shanghai）下 Y=2026、目标毕业年份=2027：S_EDGE_2027 自动开启并产生通知；S_EDGE_2026 不新增触发或通知",
      "3. 起始月改为 8 后 T3 判定 Y=2026、目标毕业年份=2027：S_CFG_2027 的 match_enabled=true、match_auto_enabled=true，notifications(channel=IN_APP, deliveryStatus=SENT, metadata.eventKey=t17.graduation_auto_enable:2027) 恰好 1 条，证明学年起始月由配置驱动而非硬编码",
      "4. 恢复默认配置 9 成功，配置变更有留痕",
    ],
    priority: "P3",
    case_type: "边界值",
    trace: "AC-3 / BR-3 / OP-1",
  },
  {
    case_id: "TC-F-T17-009",
    module: "毕业学年/判定与自动开启",
    coverage_dimension: "全量场景",
    title: "毕业学年自动开启后开关字段留痕完整，学生即时进入企业推荐列表",
    preconditions: [
      "1. 造数 S_AUTO（ACTIVE + VISIBLE_TO_ENTERPRISE + graduationYear=当前学年目标毕业年份 + matchEnabled=false）与已认证企业账号 E_AUTH",
    ],
    test_data: "graduationYear=目标毕业年份；privacyLevel=VISIBLE_TO_ENTERPRISE",
    steps: [
      "1. 以 E_AUTH 登录 企业中心 → 推荐学生（/company/students），确认 S_AUTO 不在列表",
      "2. 触发毕业学年自动开启任务",
      "3. 查询 S_AUTO 的 match_enabled、match_auto_enabled、match_enabled_at 与操作留痕",
      "4. 刷新 /company/students 并检索 S_AUTO",
    ],
    expected_results: [
      "1. 自动开启前 S_AUTO 不在企业推荐列表",
      "2. 自动开启任务执行成功",
      "3. match_enabled=true、match_auto_enabled=true、match_enabled_at 为自动开启时刻，留痕记录触发来源=系统自动",
      "4. 刷新后 S_AUTO 出现在企业推荐列表，匹配实时重算生效",
    ],
    priority: "P1",
    case_type: "功能流程",
    trace: "AC-2 / AC-3 / FR-4",
  },
  {
    case_id: "TC-F-T17-010",
    module: "毕业学年/判定与自动开启",
    coverage_dimension: "全量场景",
    title: "每日定时任务与登录/推荐查询惰性兜底均能触发自动开启",
    preconditions: [
      "1. 造数 S_CRON（由定时任务触发）与 S_LAZY（跳过定时任务，仅登录/查询触发），均满足 ACTIVE + VISIBLE_TO_ENTERPRISE + graduationYear=2027 + matchEnabled=false",
      "2. 系统日期=2026-09-01 00:00（Asia/Shanghai，目标毕业年份=2027）；eventKey=t17.graduation_auto_enable:2027",
    ],
    test_data: "两种触发路径各 1 名学生，另设 1 名两入口并发重合样本；系统处于其毕业学年",
    steps: [
      "1. 暂停惰性兜底路径，由 csep.student-match 最小 Worker（concurrency=1）消费 repeatable job 触发每日扫描，查询 S_CRON 开关与通知",
      "2. 对 S_LAZY 不执行定时扫描，以 S_LAZY 登录并调用 GET /api/students/me/match-status 与 GET /api/match/me/jobs（学生中心 → /student/jobs 页面挂载时触发惰性兜底）",
      "3. 查询 S_LAZY 开关、通知与 auditLog，并以 E_AUTH 刷新 /company/students",
      "4. 令定时扫描与惰性兜底对同一名未开启毕业学年学生同时命中（并发重合），并重复触发 3 次，核对通知与开关留痕",
    ],
    expected_results: [
      "1. S_CRON 自动开启并产生一次通知（站内 IN_APP SENT 1 条 + 邮件事件 1 条，共用 metadata.eventKey=t17.graduation_auto_enable:2027）",
      "2. 两个惰性兜底入口均调用同一 autoEnableForStudent，页面展示匹配已开启状态",
      "3. S_LAZY 自动开启、通知仅一次，且出现在企业推荐列表；auditLog(student.match.auto_enable) result='SUCCESS'",
      "4. 定时与惰性兜底共用 eventKey 学年查重 + Student 行 CAS（matchEnabled:false）与稳定 jobId，重复触发不重复开启、不新增通知，通知总数恒为 1（REV-1）",
    ],
    priority: "P2",
    case_type: "功能流程",
    trace: "AC-3 / FR-4 / OP-1",
  },
  {
    case_id: "TC-F-T17-011",
    module: "毕业学年/判定与自动开启",
    coverage_dimension: "边界场景",
    title: "自动开启仅以毕业年份判定，与培养阶段枚举值解耦（博士不一律开启，大四年份不符不开启）",
    preconditions: [
      "1. 造数 S_DOC_2027（gradeStage=DOCTORATE、graduationYear=2027）、S_DOC_2026（DOCTORATE、2026）、S_FOUR_2027（BACHELOR_4、2027）、S_THREE_2026（BACHELOR_3、2026），均 ACTIVE + VISIBLE_TO_ENTERPRISE + matchEnabled=false",
      "2. 系统日期=2026-07-15（目标毕业年份=2026）",
    ],
    test_data: "枚举与年份交叉 4 组样本",
    steps: [
      "1. 由 csep.student-match 最小 Worker（concurrency=1）消费 repeatable job 触发毕业学年扫描",
      "2. 逐一查询 4 名学生的 match_enabled、match_auto_enabled 与通知记录",
    ],
    expected_results: [
      "1. 扫描按 graduationYear == Y+1 执行，不按 gradeStage 判定",
      "2. S_DOC_2026 与 S_THREE_2026 自动开启并通知；S_DOC_2027 与 S_FOUR_2027 保持关闭、无通知；gradeStage 仅用于 F12 分年级指导展示",
    ],
    priority: "P2",
    case_type: "边界值",
    trace: "AC-3 / BR-3 / OP-1 人类定稿",
  },
  {
    case_id: "TC-F-T17-012",
    module: "毕业学年/判定与自动开启",
    coverage_dimension: "异常场景",
    title: "待审核/禁用或毕业学年但非对企业可见的学生均不自动开启、不出现在企业推荐列表",
    preconditions: [
      "1. 造数 S_PENDING（user.status=PENDING_REVIEW）、S_DISABLED（user.status=DISABLED）与 S_PRIV_GRAD（ACTIVE + ADMIN_ONLY + graduationYear=目标毕业年份 + matchEnabled=false），三者均处于毕业学年（对应 DECISION-1）",
      "2. 系统日期处于其毕业学年",
    ],
    test_data: "ACTIVE 之外两种账号状态 + ACTIVE 但非 VISIBLE_TO_ENTERPRISE 样本",
    steps: [
      "1. 由 csep.student-match 最小 Worker（concurrency=1）消费 repeatable job 触发每日扫描与推荐重算，并调用 GET /api/students/me/match-status 触发惰性兜底",
      "2. 查询三名学生 match_enabled 与 notifications 记录",
      "3. 以 E_AUTH 登录 /company/students 及 GET /api/match/jobs/:jobId/students 检索三名学生",
    ],
    expected_results: [
      "1. 扫描与惰性兜底跳过非 ACTIVE 与非对企业可见账号，无异常报错",
      "2. 三名学生 match_enabled 均保持 false，且无自动开启站内/邮件通知、无 eventKey=t17.graduation_auto_enable:2027 账本写入（含 S_PRIV_GRAD 不误发通知，DECISION-1）",
      "3. 企业推荐列表与 GET /api/match/jobs/:jobId/students 均不出现三名学生，明细接口返回 404，符合未激活不可被企业查看与 DECISION-1 约束",
    ],
    priority: "P3",
    case_type: "异常场景",
    trace: "AC-2 / AC-3 / BR-1 / BR-2",
  },

  // ============ 模块3：通知中心与幂等（AC-3） ============
  {
    case_id: "TC-F-T17-013",
    module: "通知中心/自动开启通知",
    coverage_dimension: "全量场景",
    title: "SMTP 已配分支：毕业学年自动开启产生站内通知 SENT 与邮件提醒完善资料 SENT",
    preconditions: [
      "1. 造数 S_NOTIFY（ACTIVE + VISIBLE_TO_ENTERPRISE + graduationYear=2027 + matchEnabled=false），邮箱可接收测试邮件",
      "2. SMTP 已配置且投递正常（分支 A；分支 B「未配 SMTP / T20 未接入」见 TC-F-T17-027）",
      "3. 系统日期=2026-09-01 00:00（Asia/Shanghai，目标毕业年份=2027）",
    ],
    test_data: "触发源=毕业学年自动开启；eventKey=t17.graduation_auto_enable:2027；academicYear=2026、graduationYear=2027；通知内容含「完善简历资料」提醒",
    steps: [
      "1. 由 csep.student-match 最小 Worker（concurrency=1）消费 repeatable job 触发 S_NOTIFY 的毕业学年自动开启",
      "2. 以 S_NOTIFY 登录查看站内通知（通知中心）与邮箱收件箱",
      "3. 查询 notifications 表与 auditLog，核对 channel、deliveryStatus、metadata.eventKey、trigger、title/content 与 result",
    ],
    expected_results: [
      "1. 开关自动开启成功，matchAutoEnabled=true",
      "2. 站内出现 1 条「毕业学年匹配已自动开启」通知并提醒完善简历资料；邮箱实际收到 1 条邮件，内容一致且指向本人",
      "3. notifications 中 channel=IN_APP、deliveryStatus=SENT 恰好 1 条，channel=EMAIL、deliveryStatus=SENT 恰好 1 条；两条共用 metadata.eventKey=t17.graduation_auto_enable:2027、trigger='GRADUATION_YEAR'、academicYear=2026、graduationYear=2027、reminder='完善资料'，title/content 非空且含「完善简历资料」；auditLog(student.match.auto_enable) result='SUCCESS'（REV-1 / SUG-1）",
    ],
    priority: "P1",
    case_type: "功能流程",
    trace: "AC-3 / FR-4 / OP-3",
  },
  {
    case_id: "TC-F-T17-027",
    module: "通知中心/自动开启通知",
    coverage_dimension: "异常场景",
    title: "未配 SMTP / T20 未接入降级分支：站内 SENT 1 条 + 邮件 PENDING 待发事件 1 条",
    preconditions: [
      "1. 造数 S_NOTIFY_PENDING（ACTIVE + VISIBLE_TO_ENTERPRISE + graduationYear=2027 + matchEnabled=false）",
      "2. SMTP 未配置或 T20 网关（JING-8）尚未接入（分支 B；分支 A「SMTP 已配」见 TC-F-T17-013）",
      "3. 系统日期=2026-09-01 00:00（Asia/Shanghai，目标毕业年份=2027）",
    ],
    test_data: "eventKey=t17.graduation_auto_enable:2027；deliveryStatus=PENDING；errorMessage='SMTP_HOST 未配置或 T20 未接入'",
    steps: [
      "1. 由 csep.student-match 最小 Worker（concurrency=1）消费 repeatable job 触发 S_NOTIFY_PENDING 的毕业学年自动开启",
      "2. 以 S_NOTIFY_PENDING 登录查看站内通知，并检查邮箱收件箱",
      "3. 查询 notifications 表与 auditLog，按 userId 与 metadata.eventKey 核对 channel、deliveryStatus、errorMessage 与记录条数",
    ],
    expected_results: [
      "1. 开关自动开启成功，matchAutoEnabled=true，邮件通道未就绪不阻断主流程",
      "2. 站内出现 1 条「毕业学年匹配已自动开启」通知并提醒完善简历资料；邮箱无真实邮件送达",
      "3. notifications 中 channel=IN_APP、deliveryStatus=SENT 恰好 1 条，且 channel=EMAIL、deliveryStatus=PENDING、metadata.eventKey=t17.graduation_auto_enable:2027、trigger='GRADUATION_YEAR'、errorMessage='SMTP_HOST 未配置或 T20 未接入' 恰好 1 条；auditLog(student.match.auto_enable) result='SUCCESS'，无未捕获异常，T20 接线后可按 eventKey 补发（REV-1 / SUG-1 / DECISION-3）",
    ],
    priority: "P1",
    case_type: "异常场景",
    trace: "AC-3 / FR-4 / OP-3 / RISK-3",
  },
  {
    case_id: "TC-F-T17-014",
    module: "通知中心/自动开启通知",
    coverage_dimension: "边界场景",
    title: "重复执行定时任务、多次登录与推荐查询时通知幂等去重，仅发送一次",
    preconditions: [
      "1. 造数 S_IDEMP（ACTIVE + VISIBLE_TO_ENTERPRISE + graduationYear=2027 + matchEnabled=false）、S_PRE_CLOSE（同条件，毕业学年前曾手动开启→关闭）、S_IN_CLOSE（同条件，毕业学年内已开启）",
      "2. 系统日期=2026-09-01 00:00（Asia/Shanghai，目标毕业年份=2027）；eventKey=t17.graduation_auto_enable:2027",
    ],
    test_data: "同一学年内重复触发 5 次（定时任务 3 次 + 登录/查询惰性兜底 2 次）+ SUG-5 两组对照样本",
    steps: [
      "1. 由 csep.student-match 最小 Worker（concurrency=1）消费 repeatable job 首次触发扫描，记录 S_IDEMP 站内通知与邮件事件数量",
      "2. 再次连续触发定时任务 2 次",
      "3. 以 S_IDEMP 登录并连续 2 次打开 /student/jobs，触发 GET /api/students/me/match-status 与 GET /api/match/me/jobs 惰性兜底",
      "4. 查询 S_IDEMP 通知表、邮件事件表与开关留痕",
      "5. 对照①（SUG-5 毕业学年前关闭）：注入 2026-08-15（毕业学年前，目标毕业年份=2026），对 S_PRE_CLOSE 手动开启后调用 PUT /api/students/me/match-enabled { \"matchEnabled\": false } 关闭（当时不在毕业学年、不写 opt-out 标记），再注入 2026-09-01 触发扫描并核对开关与通知",
      "6. 对照②（SUG-5 毕业学年内关闭）：对 S_IN_CLOSE 调用 PUT /api/students/me/match-enabled { \"matchEnabled\": false } 关闭（写 trigger='MANUAL_DISABLE_OPT_OUT' 同键标记），随后次日定时扫描 + GET /api/students/me/match-status 惰性兜底",
      "7. 汇总核对三组样本的 notifications.metadata.eventKey 账本与通知条数",
    ],
    expected_results: [
      "1. 首次开启产生 1 条站内通知 + 1 条邮件事件，均带 metadata.eventKey=t17.graduation_auto_enable:2027",
      "2. 重复扫描先命中同 eventKey 查重与 Student 行 CAS（count=0），不重复开启、不新增通知",
      "3. 多次登录与查询不新增通知",
      "4. S_IDEMP 通知总数恒为 1、邮件事件总数恒为 1；match_auto_enabled=true 且开启时间不变，幂等键/去重留痕可查",
      "5. 对照①：S_PRE_CLOSE 因关闭发生于毕业学年之前未写 opt-out 标记，进入毕业学年后自动开启恰一次、站内通知恰 1 条（+ 邮件事件 1 条）",
      "6. 对照②：S_IN_CLOSE 不重开、不新增自动开启站内/邮件通知，opt-out 标记不重复新增",
      "7. 三组样本各自按 eventKey 学年隔离，无跨样本串扰（REV-1 / SUG-5）",
    ],
    priority: "P1",
    case_type: "功能流程",
    trace: "AC-3 / BR-4",
  },
  {
    case_id: "TC-F-T17-015",
    module: "通知中心/自动开启通知",
    coverage_dimension: "异常场景",
    title: "邮件通道不可用或 T20 网关未接入时站内通知不受影响，邮件待发可恢复且不重复发送",
    preconditions: [
      "1. 造数 S_MAIL_FAIL（ACTIVE + VISIBLE_TO_ENTERPRISE + graduationYear=2027 + matchEnabled=false）",
      "2. 模拟 SMTP 投递失败/超时（SMTP 已配；未配 SMTP/T20 未接入的降级分支见 TC-F-T17-027）",
      "3. 系统日期=2026-09-01 00:00（Asia/Shanghai，目标毕业年份=2027）",
    ],
    test_data: "eventKey=t17.graduation_auto_enable:2027；邮件投递失败 1 次后恢复",
    steps: [
      "1. 在邮件通道不可用时由 csep.student-match 最小 Worker 消费 repeatable job（concurrency=1）触发 S_MAIL_FAIL 自动开启",
      "2. 查看站内通知、邮件事件/待发状态与日志",
      "3. 恢复邮件通道后按 metadata.eventKey 执行补发，再重复执行每日扫描",
      "4. 核对最终站内通知与邮件事件总数",
    ],
    expected_results: [
      "1. 自动开启不受邮件故障阻断，match_enabled=true、match_auto_enabled=true，auditLog(student.match.auto_enable) result='SUCCESS'",
      "2. 站内 IN_APP SENT 通知正常送达；邮件事件保留 channel=EMAIL、deliveryStatus=PENDING、metadata.eventKey=t17.graduation_auto_enable:2027 与 errorMessage，不回滚开关与站内通知，无未捕获异常",
      "3. 恢复后仅按同 eventKey 补发该待发邮件 1 次（更新为 deliveryStatus=SENT），重复扫描命中 eventKey 查重不再触发新通知/邮件事件",
      "4. 站内通知 1 条、邮件成功送达 1 条，无重复骚扰（REV-1 / SUG-1 / DECISION-3）",
    ],
    priority: "P2",
    case_type: "异常场景",
    trace: "AC-3 / OP-3 / RISK-3",
  },

  // ============ 模块4：企业推荐与匹配资格（AC-2 / AC-5） ============
  {
    case_id: "TC-F-T17-016",
    module: "企业推荐/匹配资格与推荐列表",
    coverage_dimension: "全量场景",
    title: "低年级学生（匹配开关关闭）不出现在企业推荐列表及匹配接口结果中",
    preconditions: [
      "1. 造数 S_LOW_A（BACHELOR_1、graduationYear=2028、ACTIVE + VISIBLE_TO_ENTERPRISE、matchEnabled=false）",
      "2. 登录具备【企业中心·推荐学生】权限的已认证企业账号 E_AUTH",
    ],
    test_data: "ACTIVE + VISIBLE_TO_ENTERPRISE + matchEnabled=false",
    steps: [
      "1. 以 E_AUTH 登录 企业中心 → 推荐学生（/company/students），等待加载并检索 S_LOW_A",
      "2. 调用 GET /api/match/jobs/:jobId/students 及 GET /api/match/jobs/:jobId/students/:studentId，传入相同条件检索 S_LOW_A",
      "3. 核对匹配结果表中该学生的最新推荐记录",
    ],
    expected_results: [
      "1. 列表中不出现 S_LOW_A",
      "2. GET /api/match/jobs/:jobId/students 返回不含 S_LOW_A，总数与列表一致；明细 GET .../:studentId 返回 404，不泄露存在性",
      "3. 无该学生的有效企业可见匹配推荐，符合「低年级默认不参与双向匹配」",
    ],
    priority: "P1",
    case_type: "功能流程",
    trace: "AC-2 / FR-3 / BR-2 / BR-3",
  },
  {
    case_id: "TC-F-T17-017",
    module: "企业推荐/匹配资格与推荐列表",
    coverage_dimension: "全量场景",
    title: "低年级学生手动提前开启匹配后即时出现在企业推荐列表且匹配实时重算",
    preconditions: [
      "1. 造数 S_EARLY（BACHELOR_2、graduationYear=2028、ACTIVE + VISIBLE_TO_ENTERPRISE、matchEnabled=false）",
      "2. 已认证企业账号 E_AUTH",
    ],
    test_data: "手动提前开启：matchEnabled=false → true",
    steps: [
      "1. 以 E_AUTH 登录 /company/students 确认 S_EARLY 不在推荐列表",
      "2. 以 S_EARLY 登录，在 P12 隐私设置（/student/privacy）开启「参与企业双向匹配」独立开关：调用 PUT /api/students/me/match-enabled，请求体 { \"matchEnabled\": true }；并调用 GET /api/students/me/match-status 核对状态",
      "3. 查询 S_EARLY 的 match_enabled、match_auto_enabled、match_enabled_at 与留痕",
      "4. 以 E_AUTH 刷新 /company/students 并检索 S_EARLY，核对匹配度",
    ],
    expected_results: [
      "1. 开启前企业推荐列表无 S_EARLY",
      "2. PUT /api/students/me/match-enabled 返回 200，match-status 显示 matchEnabled=true；页面提示已参与匹配，隐私档位未被改写",
      "3. match_enabled=true、match_auto_enabled=false（人工开启）、match_enabled_at 非空且留痕来源=学生手动",
      "4. 刷新后 S_EARLY 出现在推荐列表，匹配度与匹配理由已实时重算生成",
    ],
    priority: "P1",
    case_type: "功能流程",
    trace: "AC-2 / FR-3 / BR-3",
  },
  {
    case_id: "TC-F-T17-018",
    module: "企业推荐/匹配资格与推荐列表",
    coverage_dimension: "全量场景",
    title: "企业双向匹配资格组合矩阵：仅 ACTIVE + VISIBLE_TO_ENTERPRISE + matchEnabled=true 参与",
    preconditions: [
      "1. 造数 4 人：S_OK（ACTIVE+VISIBLE+true）、S_PRIV（ACTIVE+ADMIN_ONLY+true）、S_INACTIVE（PENDING_REVIEW+VISIBLE+true）、S_OFF（ACTIVE+VISIBLE+false）",
      "2. 已认证企业账号 E_AUTH",
    ],
    test_data: "user.status × privacyLevel × matchEnabled 四组组合",
    steps: [
      "1. 触发全量匹配资格判定与推荐重算",
      "2. 以 E_AUTH 登录 /company/students 分别检索 4 名学生",
      "3. 调用 GET /api/match/jobs/:jobId/students 按学号核对返回集合，并对 3 名不合规学生分别调用 GET /api/match/jobs/:jobId/students/:studentId",
    ],
    expected_results: [
      "1. 资格判定完成，无异常",
      "2. 仅 S_OK 出现在推荐列表；S_PRIV、S_INACTIVE、S_OFF 均不出现",
      "3. GET /api/match/jobs/:jobId/students 返回集合与页面一致仅含 S_OK；3 名不合规学生的明细接口均返回 404，不泄露存在性",
    ],
    priority: "P2",
    case_type: "功能流程",
    trace: "AC-2 / BR-1 / BR-2",
  },
  {
    case_id: "TC-F-T17-019",
    module: "企业推荐/匹配资格与推荐列表",
    coverage_dimension: "全量场景",
    title: "低年级匹配未开启时学生端推荐岗位展示相近岗位与提示文案，不显示/不计匹配度",
    preconditions: [
      "1. 造数 S_LOW_B（BACHELOR_1、ACTIVE + VISIBLE_TO_ENTERPRISE、matchEnabled=false，已完善职业方向意向）",
      "2. 平台存在已发布在招岗位",
    ],
    test_data: "matchEnabled=false；hint=「进入毕业学年自动开启，可手动提前开启」；items[].matchScore=null, reason=null, computedAt=null, matchId=null；分页 total/page/pageSize 同 M1",
    steps: [
      "1. 以 S_LOW_B 登录 学生中心 → 推荐岗位（/student/jobs），等待页面挂载拉取 GET /api/students/me/match-status（同时触发惰性兜底）",
      "2. 调用 GET /api/match/me/jobs（分别按 MATCH 与 TIME/SALARY 排序），核对列表条目字段、顶层字段与分页字段",
      "3. 核对前端匹配度环/进度条展示与「按匹配度排序」控件状态",
      "4. 对列表中任一 jobId 调用 GET /api/match/me/jobs/:jobId，并查询 match_results 表中该学生的记录",
    ],
    expected_results: [
      "1. 展示相近岗位卡片与提示条「进入毕业学年自动开启，可手动提前开启」，无空白页或报错",
      "2. GET /api/match/me/jobs 返回 HTTP 200 与相近岗位（复用 publishedJobWhere：仅 PUBLISHED 未过期岗位），每条 item 的 matchScore=null、reason=null、computedAt=null、matchId=null，顶层 matchEnabled=false 且 hint=「进入毕业学年自动开启，可手动提前开启」，total/page/pageSize 同 M1；MATCH 排序降级为发布时间降序、TIME/SALARY 排序保持；不读/不计 match_results（REV-3）",
      "3. 前端隐藏匹配度环与匹配度进度条，并禁用「按匹配度排序」控件（单一确定状态，不存在二选一）",
      "4. GET /api/match/me/jobs/:jobId 返回 404（不查 match_results）；match_results 表无该学生新增分数记录",
    ],
    priority: "P1",
    case_type: "功能流程",
    trace: "AC-5 / FR-5",
  },
  {
    case_id: "TC-F-T17-020",
    module: "企业推荐/匹配资格与推荐列表",
    coverage_dimension: "全量场景",
    title: "学生手动开启匹配后推荐岗位恢复真实匹配度与匹配理由，提示文案消失",
    preconditions: [
      "1. 沿用 TC-F-T17-019 的 S_LOW_B，当前 matchEnabled=false",
    ],
    test_data: "matchEnabled=false → true；开启态 items[].matchScore 为数值、reason/computedAt/matchId 非空",
    steps: [
      "1. 以 S_LOW_B 登录并在 P12（/student/privacy）调用 PUT /api/students/me/match-enabled 请求 { \"matchEnabled\": true } 手动开启匹配",
      "2. 进入 /student/jobs 刷新推荐岗位列表并调用 GET /api/match/me/jobs（按 MATCH 排序）",
      "3. 对列表中任一 jobId 调用 GET /api/match/me/jobs/:jobId 并进入岗位详情 /jobs/:id 查看匹配面板",
    ],
    expected_results: [
      "1. PUT /api/students/me/match-enabled 返回 200，即时触发匹配重算",
      "2. 「进入毕业学年自动开启，可手动提前开启」提示消失；GET /api/match/me/jobs 返回 200，顶层 matchEnabled=true、hint=null，items[].matchScore 为数值、reason 非空、computedAt/matchId 非空且按匹配度降序；前端展示匹配度百分比并启用「按匹配度排序」（REV-3）",
      "3. GET /api/match/me/jobs/:jobId 返回 200 及原 P14 维度得分明细；详情展示总匹配度、维度得分与匹配理由，与重算结果一致",
    ],
    priority: "P2",
    case_type: "功能流程",
    trace: "AC-5 / FR-5",
  },

  // ============ 模块5：P11 基本信息与 P12 隐私/开关独立（AC-4） ============
  {
    case_id: "TC-F-T17-021",
    module: "学生中心/基本信息与隐私开关",
    coverage_dimension: "全量场景",
    title: "P11 可查看/维护培养阶段并保存即时生效，学号与校内邮箱只读不可改",
    preconditions: [
      "1. 登录具备【学生中心·简历编辑】权限的已激活学生账号 S_PROFILE",
    ],
    test_data: "gradeStage 由 BACHELOR_1 改为 BACHELOR_2；尝试修改学号与校内邮箱",
    steps: [
      "1. 进入 学生中心 → 简历编辑（/student/resume）→ 基本信息 Tab，调用 GET /api/students/me/resume 查看视图",
      "2. 查看学号、校内邮箱与培养阶段字段状态",
      "3. 修改培养阶段为「本科大二」，点击保存（调用 PUT /api/students/me/resume/basic-info 提交 { \"gradeStage\": \"BACHELOR_2\" }）并刷新页面",
      "4. 查询 Student 表核对字段",
    ],
    expected_results: [
      "1. 基本信息 Tab 展示培养阶段/年级及学号、校内邮箱",
      "2. 学号与校内邮箱为只读/禁用态，无法编辑；培养阶段可编辑",
      "3. 保存提示成功，刷新后回显「本科大二」，即时生效",
      "4. 库中 grade_stage=BACHELOR_2，学号与邮箱未变化",
    ],
    priority: "P1",
    case_type: "功能流程",
    trace: "AC-4 / FR-2",
  },
  {
    case_id: "TC-F-T17-022",
    module: "学生中心/基本信息与隐私开关",
    coverage_dimension: "输入验证",
    title: "P11 必填校验与非法培养阶段值拒绝，保存失败不改变原值",
    preconditions: [
      "1. 登录具备【学生中心·简历编辑】权限的已激活学生账号 S_PROFILE，当前 grade_stage=BACHELOR_2",
    ],
    test_data: "清空必填项；接口传 gradeStage=\"UNKNOWN\"",
    steps: [
      "1. 在 P11 基本信息清空姓名等必填项后点击保存（PUT /api/students/me/resume/basic-info）",
      "2. 通过 PUT /api/students/me/resume/basic-info 以非法 gradeStage=\"UNKNOWN\" 提交基本信息保存",
      "3. 刷新 P11 并查询 Student.grade_stage",
    ],
    expected_results: [
      "1. 前端给出必填项校验提示，不提交保存",
      "2. PUT /api/students/me/resume/basic-info 返回 400 及字段错误提示，不落库",
      "3. 页面与库中均保持 BACHELOR_2，无部分更新或脏值",
    ],
    priority: "P3",
    case_type: "输入验证",
    trace: "AC-4 / BR-1",
  },
  {
    case_id: "TC-F-T17-023",
    module: "学生中心/基本信息与隐私开关",
    coverage_dimension: "全量场景",
    title: "P12 隐私档位与匹配开关独立：开关开启但非「对企业可见」时提示引导且不匹配",
    preconditions: [
      "1. 造数 S_INDEP（ACTIVE、privacyLevel=ADMIN_ONLY、matchEnabled=false）与 E_AUTH",
    ],
    test_data: "privacyLevel=ADMIN_ONLY；matchEnabled=true",
    steps: [
      "1. 以 S_INDEP 登录 学生中心 → 隐私设置（/student/privacy），查看隐私档位与匹配开关，调用 GET /api/students/me/privacy 与 GET /api/students/me/match-status",
      "2. 保持隐私档位「仅就业办可见」，调用 PUT /api/students/me/match-enabled 请求 { \"matchEnabled\": true } 开启匹配",
      "3. 查看响应 privacyHint 与页面提示，并以 E_AUTH 登录 /company/students 检索 S_INDEP",
      "4. 通过 P12 隐私档位接口将隐私改为「对企业可见」并保存，再次以 E_AUTH 刷新检索",
    ],
    expected_results: [
      "1. 隐私三档单选与匹配开关分别展示、互不联动",
      "2. PUT /api/students/me/match-enabled 返回 200，响应附 privacyHint；privacyLevel 仍为 ADMIN_ONLY，matchEnabled=true",
      "3. 页面提示引导切换至「对企业可见」；企业推荐列表不出现 S_INDEP",
      "4. privacyLevel=VISIBLE_TO_ENTERPRISE 后匹配实时重算，S_INDEP 出现在企业推荐列表",
    ],
    priority: "P1",
    case_type: "功能流程",
    trace: "AC-2 / AC-4 / OP-2 / BR-2",
  },
  {
    case_id: "TC-F-T17-024",
    module: "学生中心/基本信息与隐私开关",
    coverage_dimension: "全量场景",
    title: "学生可随时关闭匹配开关（含自动开启后）并留痕，隐私档位不被联动修改",
    preconditions: [
      "1. 造数 S_REVOKE（ACTIVE + VISIBLE_TO_ENTERPRISE + graduationYear=2027 + matchEnabled=true + matchAutoEnabled=true）、S_PRE_CLOSE（同条件但在毕业学年前手动开启→关闭）与 E_AUTH",
      "2. 系统日期=2026-09-01 00:00（Asia/Shanghai，目标毕业年份=2027）；eventKey=t17.graduation_auto_enable:2027",
    ],
    test_data: "matchEnabled=true → false；privacyLevel 保持 VISIBLE_TO_ENTERPRISE；毕业学年内反复手动开关",
    steps: [
      "1. 以 E_AUTH 登录 /company/students 确认 S_REVOKE 在推荐列表",
      "2. 以 S_REVOKE 登录 P12 匹配开关入口，调用 PUT /api/students/me/match-enabled 请求 { \"matchEnabled\": false } 关闭匹配",
      "3. 查询 S_REVOKE 的 match_enabled、match_auto_enabled、privacyLevel、操作留痕（student.match.manual_disable）与 opt-out 标记通知",
      "4. 以 E_AUTH 刷新 /company/students 检索 S_REVOKE",
      "5. 次日由 csep.student-match 最小 Worker（concurrency=1）消费 repeatable job 触发扫描，并调用 GET /api/students/me/match-status 触发惰性兜底，核对 S_REVOKE 是否重开及通知条数",
      "6. 毕业学年内以 S_REVOKE 反复手动开关（PUT /api/students/me/match-enabled true/false 连续 3 轮）后再次关闭，核对 opt-out 标记通知条数",
      "7. 对照（SUG-5）：S_PRE_CLOSE 在毕业学年前手动开启→关闭（未写 opt-out 标记），进入毕业学年后触发扫描，核对自动开启次数与通知条数",
    ],
    expected_results: [
      "1. 关闭前 S_REVOKE 可见于企业推荐列表",
      "2. 关闭保存成功，页面提示已退出企业匹配",
      "3. match_enabled=false、match_auto_enabled=false，privacyLevel 仍为 VISIBLE_TO_ENTERPRISE（开关与隐私独立），留痕 student.match.manual_disable（result='SUCCESS'）与关闭时间；写入 1 条 IN_APP SENT 的 opt-out 标记通知（metadata.eventKey=t17.graduation_auto_enable:2027、trigger='MANUAL_DISABLE_OPT_OUT'，提示本毕业学年不再自动开启）",
      "4. 实时重算后 S_REVOKE 从企业推荐列表移除，旧 match_results 不越权展示",
      "5. 定时扫描与 GET /api/students/me/match-status 惰性兜底均命中同 eventKey 的 opt-out 标记返回 ALREADY_DECIDED，不重开、不新增自动开启站内/邮件通知（REV-1 / SUG-5）",
      "6. 反复手动开关按 userId + metadata.eventKey + trigger='MANUAL_DISABLE_OPT_OUT' 查重，opt-out 标记通知至多 1 条，不产生多条用户可见通知（SUG-6）",
      "7. 对照：S_PRE_CLOSE 因关闭发生于毕业学年之前未写 opt-out 标记，进入毕业学年后自动开启恰一次、站内通知恰 1 条（+ 邮件事件 1 条），与第 5 步形成唯一口径对照（SUG-5）",
    ],
    priority: "P1",
    case_type: "功能流程",
    trace: "AC-2 / AC-4 / OP-2 / BR-5 / REV-1 / SUG-5 / SUG-6",
  },
  {
    case_id: "TC-F-T17-025",
    module: "学生中心/基本信息与隐私开关",
    coverage_dimension: "全量场景",
    title: "P12 隐私三档切换后匹配实时重算，仅「对企业可见」参与企业匹配",
    preconditions: [
      "1. 造数 S_PRIV_SWITCH（ACTIVE、matchEnabled=true）与 E_AUTH",
    ],
    test_data: "VISIBLE_TO_ENTERPRISE → ADMIN_ONLY → PRIVATE → VISIBLE_TO_ENTERPRISE",
    steps: [
      "1. 以 S_PRIV_SWITCH 登录 /student/privacy，调用 GET /api/students/me/privacy 确认当前「对企业可见」，以 E_AUTH 确认其在推荐列表",
      "2. 依次调用 PUT /api/students/me/privacy（请求体 { \"privacyLevel\": \"ADMIN_ONLY\" } / { \"privacyLevel\": \"PRIVATE\" }）切换为「仅就业办可见」「完全隐私」，每次保存后以 E_AUTH 刷新 /company/students 检索",
      "3. 调用 PUT /api/students/me/privacy 请求 { \"privacyLevel\": \"VISIBLE_TO_ENTERPRISE\" } 切回「对企业可见」并保存，以 E_AUTH 再次刷新检索",
    ],
    expected_results: [
      "1. 初始仅「对企业可见」时在推荐列表",
      "2. 切至「仅就业办可见」或「完全隐私」后每次均即时从企业推荐列表移除，匹配实时重算，matchEnabled 不被联动改写",
      "3. 切回「对企业可见」后即时重新出现在推荐列表，匹配度重新计算",
    ],
    priority: "P2",
    case_type: "功能流程",
    trace: "AC-4 / F2-08 / BR-2",
  },

  // ============ 模块6：工程验收（AC-6） ============
  {
    case_id: "TC-F-T17-026",
    module: "工程验收/数据迁移与构建",
    coverage_dimension: "全量场景",
    title: "backend build/lint/单测与 frontend build/lint 全部通过，附实际命令与输出",
    preconditions: [
      "1. 代码已按 OP-5 边界落在 backend/src/student、backend/src/match、通知模块、frontend 对应页面与 api 层；未改 app.module.ts / App.tsx / BasicLayout.tsx",
    ],
    test_data: "T17 全量变更文件列表",
    steps: [
      "1. 在 backend 目录执行 build、lint、单元测试命令",
      "2. 在 frontend 目录执行 build、lint 命令",
      "3. 核对变更文件列表与文件边界",
    ],
    expected_results: [
      "1. backend build/lint/单测全过，单测覆盖毕业学年判定、资格钩子、通知幂等与迁移一致性",
      "2. frontend build/lint 全过，无编译错误与 lint 阻断项",
      "3. 变更文件均在 OP-5 允许目录内，共享文件未被修改，输出实际命令与完整结果可供 Leader 复跑",
    ],
    priority: "P1",
    case_type: "功能流程",
    trace: "AC-6 / OP-5 / BR-6",
  },
];

// 校验 steps 与 expected_results 1:1
let bad = [];
for (const c of cases) {
  if (!Array.isArray(c.steps) || !Array.isArray(c.expected_results) || c.steps.length !== c.expected_results.length) {
    bad.push(c.case_id);
  }
}
if (bad.length) {
  console.error("1:1 校验失败:", bad.join(", "));
  process.exit(1);
}

const functional = cases.map(({ trace, ...rest }) => rest);
const out = {
  jira_key: meta.key,
  version: meta.version,
  functional,
  api: [],
  generated_summary: { total: functional.length, functional: functional.length, api: 0 },
  trace_map: Object.fromEntries(cases.map((c) => [c.case_id, c.trace])),
};
fs.writeFileSync(path.join(OUT, "test_cases.json"), JSON.stringify(out, null, 2) + "\n", "utf8");

const acCases = {
  "AC-1": ["TC-F-T17-001", "TC-F-T17-002", "TC-F-T17-003", "TC-F-T17-004", "TC-F-T17-005"],
  "AC-2": ["TC-F-T17-009", "TC-F-T17-012", "TC-F-T17-016", "TC-F-T17-017", "TC-F-T17-018", "TC-F-T17-023", "TC-F-T17-024"],
  "AC-3": ["TC-F-T17-006", "TC-F-T17-007", "TC-F-T17-008", "TC-F-T17-009", "TC-F-T17-010", "TC-F-T17-011", "TC-F-T17-012", "TC-F-T17-013", "TC-F-T17-014", "TC-F-T17-015", "TC-F-T17-027"],
  "AC-4": ["TC-F-T17-021", "TC-F-T17-022", "TC-F-T17-023", "TC-F-T17-024", "TC-F-T17-025"],
  "AC-5": ["TC-F-T17-019", "TC-F-T17-020"],
  "AC-6": ["TC-F-T17-004", "TC-F-T17-026"],
};

const modules = [...new Set(cases.map((c) => c.module))];
const header = `# T1 功能用例 — ${meta.key} ${meta.title}

- 版本：${meta.version}
- 生成日期：${meta.generated_at}
- 状态：T1 v0.3.1（T2 仅回改登记 Minor：TC-012/018 枚举字面量、TC-024 补 \`match_auto_enabled=false\` 断言；27 条用例与 AC-1~AC-6 覆盖基线不变；XMind / 导入 JIRA：N/A — 本工作区无 Jira 连接，不生成 XMind、不导入）
- 事实源：${meta.source}
- 设计追溯：已按 [JING-5 技术设计 v0.3](mention://doc/f7965863-3d64-47e5-85dd-8761bc2df24e)（revision 3，ArchReviewer 第 3/3 轮终审 PASS）回改 T1 用例并重新判门；T1 分支本轮 PASS 已失效，不得沿用
- 平台落地说明：当前工作区未接入 Confluence/Jira 平台 skill 与 Connected Apps，故以 Multica 工作区文档作为主副本，并在 JING-5 评论回传稳定链接与 Markdown 附件

## AC ↔ 设计追溯（按设计 v0.3 定稿）

| AC- | 设计章节（v0.3） | 测试关注点 | 是否进入 T1 验收 |
| --- | --- | --- | --- |
| AC-1 | §1 数据与迁移、实现步骤 Backend 1/8 | 幂等迁移 DDL、schema↔迁移一致性、8 枚举落库与存量回填（复用 \`autoEnableForStudent\`） | 是 |
| AC-2 | §3 资格单一事实源、§7 接口与契约边界（企业端） | \`ACTIVE + VISIBLE_TO_ENTERPRISE + matchEnabled\` 三条件过滤与 404 | 是 |
| AC-3 | §3 OP-1 学年纯函数/状态机/\`eventKey\` 与 opt-out 查重/通知字段表、§4 最小 Worker repeatable 触发链路、§5 邮件降级 | \`Asia/Shanghai\` 学年边界、CAS + \`eventKey\` 幂等、\`csep.student-match\` 最小 Worker（\`concurrency=1\`）、SUG-5 对照、SUG-6 每学年至多 1 条标记、PENDING 待发 | 是 |
| AC-4 | §5 P11/P12 匹配开关与隐私独立、§7 接口与契约边界 | \`GET match-status\` / \`PUT match-enabled\` 不改隐私、可撤回留痕、opt-out 不重开 | 是 |
| AC-5 | §7 REV-3 AC-5 未开启态 DTO/JSON 契约 | \`matchScore:null, reason:null, computedAt:null, matchId:null, matchEnabled:false, hint\`、\`publishedJobWhere\` 不读 \`match_results\`、详情 404、前端禁用按匹配度排序 | 是 |
| AC-6 | §实现步骤/验证计划 | build/lint/单测及迁移验证命令与实际输出 | 是 |

> 设计有但 AC 无（仅作关注点，不扩写为验收）：定时调度宿主选型（REV-5 最小 Worker）、批量扫描背压与 deferred 补偿（REV-4/SUG-7）、Advisory 锁 Lua compare-and-del、\`student_match_*\` 指标；设计 v0.3 已定稿，实现阶段落实与验证。

## 修订回应（第 1 轮 TestReviewer → v0.2）

| 编号 | 修订内容 | 涉及用例/章节 |
| --- | --- | --- |
| M1 | 引入独立新样本 S_CFG_2027（不复用已开启样本、无需重置），步骤 3 改起始月=8 后断言 \`match_enabled=true\`、\`match_auto_enabled=true\` 与 \`notifications(channel=IN_APP, deliveryStatus=SENT, metadata.eventKey=t17.graduation_auto_enable:2027)\` 恰好 1 条；T1/T2/T3 三处时钟统一锁定 \`Asia/Shanghai\` | TC-F-T17-006/007/008 |
| M2 | 收敛为单一可判定断言：\`GET /api/match/me/jobs\` 返回 \`matchScore:null, reason:null\` + \`matchEnabled:false, hint\`，前端隐藏匹配度环并禁用「按匹配度排序」，\`GET /api/match/me/jobs/:jobId\` 404，\`match_results\` 无新增分数；开启态补充数值断言 | TC-F-T17-019/020 |
| M3 | 拆分为「SMTP 已配」（站内 SENT 1 + 邮件 SENT 1，真实送达）与「未配 SMTP/T20 未接入」（站内 SENT 1 + \`notifications(channel=EMAIL, deliveryStatus=PENDING, metadata.eventKey=...)\` 恰好 1 条）两条独立用例 | TC-F-T17-013、TC-F-T17-027 |
| M4 | 「接口用例规划」按设计与 M1 实际路由校正（统一 \`/api\` 前缀，补 \`GET match-status\`、\`PUT match-enabled\`、\`GET /me/jobs/:jobId\`）；功能用例中接口步骤补齐真实端点 | 接口用例规划、TC-F-T17-003/016/017/018/019/020/021/022/023/024/025 |
| Minor | TC-007 补已开启样本消除矛盾；TC-004 补 shadow DB、Prisma Client 与库列一致性、补丁脚本不重跑确认；TC-005 补幂等重跑步骤替换无步骤的「可回滚」断言；TC-012 补 ACTIVE+ADMIN_ONLY 毕业学年样本（DECISION-1）；补 AC↔设计初版追溯、module 全 \`/\` 分层、维度列拆分、XMind/JIRA 标注 N/A | 见各用例与文档头尾 |

## 修订回应（v0.2 → v0.3，按技术设计 v0.3 定稿回改并重新判门）

| 编号 | 修订内容 | 涉及用例/章节 |
| --- | --- | --- |
| REV-5 | 每日定时扫描触发口径统一改为「\`csep.student-match\` 最小 Worker（\`concurrency=1\`）消费 repeatable job」，断言本身不变 | TC-F-T17-006/007/008/010/011/012/013/014/015/027 |
| REV-1 | 按零 schema 变更 \`eventKey=t17.graduation_auto_enable:2027\` 状态机复核：事务内先按 \`userId + metadata.eventKey\` 查重再 CAS、站内与邮件共用 eventKey、通知 title/content 与 \`auditLog.result='SUCCESS'\` 必填、跨学年换键、定时与惰性兜底并发重合幂等；明确 opt-out 标记与 ALREADY_DECIDED 防重开 | TC-F-T17-005/007/010/012/013/015/024/027 |
| SUG-5 | 补两条对照断言：毕业学年前手动开启→关闭→进入毕业学年仍自动开启恰一次、站内通知恰 1 条；毕业学年内手动关闭→次日定时扫描 + \`GET match-status\` 惰性兜底均不重开、不新增通知 | TC-F-T17-014/024 |
| SUG-6 | 补「毕业学年内反复手动开关，\`trigger='MANUAL_DISABLE_OPT_OUT'\` 的 opt-out 标记通知按 \`userId + eventKey + trigger\` 查重、至多 1 条」断言 | TC-F-T17-024 |
| REV-3 | 按 AC-5 未开启态 DTO 复核：\`matchScore/reason/computedAt/matchId\` 全 null + 顶层 \`matchEnabled:false, hint\`、\`publishedJobWhere\` 仅 PUBLISHED 未过期且不读 \`match_results\`、MATCH 排序降级发布时间、\`total/page/pageSize\` 同 M1、详情 404；开启态补 \`hint:null\` 与数值/理由/明细非空断言 | TC-F-T17-019/020 |
| Minor | 补齐 \`PUT /api/students/me/resume/basic-info\`、\`PUT /api/students/me/privacy\` 真实端点；将 eventKey 参数模板替换为具体年份 2027（\`t17.graduation_auto_enable:2027\`）并锁定 \`2026-09-01 Asia/Shanghai\` 时钟 | TC-F-T17-021/022/013/025/027 |

## AC 覆盖矩阵

| AC- | G0 定稿要点 | 对应用例 | 状态 |
| --- | --- | --- | --- |
| AC-1 | 迁移可部署（PostgreSQL 16 + pgvector），注册页可选年级并落库 | ${acCases["AC-1"].join(", ")} | 覆盖 |
| AC-2 | 低年级不出现在企业推荐列表；合规提前开启后可见 | ${acCases["AC-2"].join(", ")} | 覆盖 |
| AC-3 | 毕业学年（按毕业年份 + 一般学年口径）自动开启并产生站内 + 邮件通知，不重复发送 | ${acCases["AC-3"].join(", ")} | 覆盖 |
| AC-4 | P11 可维护年级、学号/邮箱不可改；P12 隐私与开关独立且匹配实时重算 | ${acCases["AC-4"].join(", ")} | 覆盖 |
| AC-5 | 低年级推荐岗位显示相近岗位 + 提示文案、不计匹配度 | ${acCases["AC-5"].join(", ")} | 覆盖 |
| AC-6 | backend build/lint/单测、frontend build/lint 全过 | ${acCases["AC-6"].join(", ")} | 覆盖 |

## 关键口径锁定（来自 G0 定稿）

- **OP-1（人类定稿）**：按毕业年份判定，区分一般学年与自然年。默认 \`academicYearStartMonth=9\`，学年 Y 为每年 9/1 ~ 次年 8/31，\`Y = (month >= 9 ? year : year - 1)\`；自动开启条件 \`Student.graduationYear == Y + 1\`。例：2026-07 → 2026 届开启；2026-09 → 2027 届开启。培养阶段枚举仅用于 F12 分年级指导展示，不作为开关判据。每日定时任务 + 登录/推荐查询惰性兜底，幂等去重。
- **OP-2**：匹配开关与隐私档位独立；开启后若非对企业可见则提示引导；学生可随时关闭并留痕。
- **OP-3**：T17 完成站内通知 + 邮件投递事件/接口，复用现有 mailer；T20 网关未接入前仅站内并记待发。
- **OP-4**：按学历/入学/毕业年份回填存量 gradeStage；毕业学年且对企业可见者开启并补发一次通知，其余默认关闭。
- **OP-5**：扩边界至 \`backend/src/student\` + \`backend/src/match\` 资格钩子 + 通知模块，前端增补 \`student-privacy\` / \`student-jobs\` 及 api 层；禁改 \`app.module.ts\` / \`App.tsx\` / \`BasicLayout.tsx\`。
- **OP-6**：逻辑 deploy branch \`release/JING-5-t17-grade-match-switch\`；无 git/CI，G2.5 N/A，以本地 build/lint/单测/迁移验证为证据。
- **RISK-1**：\`.t17-schema-patch.js\` 已在 schema.prisma 写入 TrainingStage、gradeStage、matchEnabled、matchEnabledAt、matchAutoEnabled，但 \`backend/prisma/migrations\` 仅有 3 个 M1 迁移、无对应 SQL；AC-1 用例须优先核对一致性。

## 模块覆盖矩阵

| 模块 | 全量场景 | 边界场景 | 输入验证 | 异常场景 | 用例数 |
| --- | --- | --- | --- | --- | --- |
`;

const rows = modules.map((m) => {
  const cs = cases.filter((c) => c.module === m);
  const dim = (d) => cs.filter((c) => c.coverage_dimension === d).length;
  return `| ${m} | ${dim("全量场景")} | ${dim("边界场景")} | ${dim("输入验证")} | ${dim("异常场景")} | ${cs.length} |`;
});
const body = cases.map((c) => `### ${c.case_id} ${c.title}

- 所属模块：${c.module}
- 覆盖维度：${c.coverage_dimension}｜用例类型：${c.case_type}｜优先级：${c.priority}
- 追溯：${c.trace}
- 前置条件：
${c.preconditions.map((p) => "  " + p).join("\n")}
- 测试数据：${c.test_data}

**测试步骤：**
${c.steps.join("\n")}

**预期结果：**
${c.expected_results.join("\n")}

---
`).join("\n");

const footer = `## 接口用例规划（并行，以 API 契约 v1.0 与实际 M1 路由为准，DECISION-4 已关闭）

API 契约 v1.0 已回传（[JING-5 API 契约](mention://doc/c785026d-d56c-4778-ac51-3d12077b00ef)，本地 \`docs/backend/JING-5/openapi.json\`）；按 generation-workflow 规则**本 T1 阶段不生成占位接口用例**，实际接口用例与 Apifox 场景在 S3c 并行阶段按契约补齐。以下路径已按设计 v0.3 §7、API 契约 v1.0 与 M1 实际 Controller 路由校正（统一 \`/api\` 前缀）：
1. \`POST /api/students/register\`：gradeStage 必填/8 值枚举校验、落库字段与默认值（AC-1）
2. \`GET /api/students/me/resume\`、\`PUT /api/students/me/resume/basic-info\`：年级维护、学号/邮箱不在 DTO 不可改（AC-4）
3. \`GET /api/students/me/match-status\`：返回 gradeStage / graduationYear / privacyLevel / matchEnabled / matchAutoEnabled / matchEnabledAt / academicYear / targetGraduationYear / hint，并触发惰性兜底（AC-3/AC-5）
4. \`PUT /api/students/me/match-enabled\`：\{ matchEnabled: boolean \} → 独立开关、不改 privacyLevel、条件性 privacyHint、写审计与重算入队、毕业学年内关闭写 opt-out 标记（AC-2/AC-4）
5. \`GET/PUT /api/students/me/privacy\` 及档位/授权接口：契约不变，与开关独立（AC-4）
6. \`GET /api/match/me/jobs\`、\`GET /api/match/me/jobs/:jobId\`：未开启态列表返回相近岗位 \`matchId/matchScore/reason/computedAt:null\` + \`matchEnabled:false\` + \`hint\`，明细 404（AC-5）
7. \`GET /api/match/jobs/:jobId/students\`、\`GET /api/match/jobs/:jobId/students/:studentId\`：企业侧只返回 \`ACTIVE + VISIBLE_TO_ENTERPRISE + matchEnabled=true\` 学生，不合规明细 404（AC-2）
8. 毕业学年定时扫描（\`csep.student-match\` 最小 Worker 消费 repeatable job，\`concurrency=1\`）/惰性兜底与通知幂等（内部服务，\`metadata.eventKey=t17.graduation_auto_enable:2027\`，AC-3）

Apifox 项目/环境/场景 ID：N/A（工作区未接入 Apifox 项目凭据，契约就绪后补录）。

## e2e 自动化规划（T2 落库）

- \`MULTICA.md §2\` 在工作区不存在，e2e 脚本与 manifest 路径待 Leader 确认后于 T2 落库；当前不臆造路径。
- 规划 1:1 功能用例对应 e2e：注册选年级 → P11 维护 → P12 隐私/开关 → 学年边界注入（1~8 月、9~12 月）→ 通知幂等 → 企业推荐列表过滤。
- 主要页面路径（已核实现有路由）：\`/register/student\`（P02）、\`/student/resume\`（P11）、\`/student/privacy\`（P12）、\`/student/jobs\`（P13）、\`/company/students\`（企业推荐学生）、\`/admin/students\`（就业办审核）。P17 就业早知道当前尚未在 \`App.tsx\` 接线（归 T25），其开关状态以后端提供为准。

## 覆盖自查表

=== 覆盖检查报告 ===
=== 历史上下文参考 ===
  Confluence 历史：未接入（工作区无 Confluence/Jira skill 与 Connected Apps）
  团队知识库：不可用
  使用说明：仅以 JING-5 G0 定稿 AC 与 v1.5 PRD 为验收分母，未引入参考源额外测试点

${modules.map((m) => {
  const cs = cases.filter((c) => c.module === m);
  const dim = (d) => cs.filter((c) => c.coverage_dimension === d).length;
  return `模块: ${m}
  [${dim("全量场景") > 0 ? "✓" : " "}] 全量场景 — ${dim("全量场景")} 条
  [${dim("边界场景") > 0 ? "✓" : " "}] 边界场景 — ${dim("边界场景")} 条
  [${dim("输入验证") > 0 ? "✓" : " "}] 输入验证 — ${dim("输入验证")} 条
  [${dim("异常场景") > 0 ? "✓" : " "}] 异常场景 — ${dim("异常场景")} 条`;
}).join("\n\n")}

=== 整体覆盖率 ===
  [✓] AC-1 ~ AC-6 全部映射，无 AC 缺口
  [✓] 跨自然年学年边界（1~8 月 / 9~12 月 / 8-31 与 9-1 切换，统一 Asia/Shanghai）已覆盖
  [✓] 低年级不出现在企业推荐列表、手动提前开启、资格矩阵已覆盖
  [✓] 隐私档位独立与匹配实时重算、可撤回已覆盖
  [✓] 通知幂等去重与 SMTP/降级双分支已覆盖
  [✓] 迁移可部署与 schema 残留一致性（RISK-1）已覆盖
  [ ] 页面视觉/响应式细节未覆盖（UI 设计 N/A，沿用既有原型，仅表单增项）
  [ ] API 场景与 e2e 落库：待 API 契约与 MULTICA.md §2 确认后于 S3c/T2 补齐

## 待确认项

1. 设计 v0.3 已定稿（[文档](mention://doc/f7965863-3d64-47e5-85dd-8761bc2df24e) revision 3，ArchReviewer 第 3/3 轮终审 PASS），AC ↔ 设计章节追溯与 REV-1/REV-3/REV-5/SUG-5/SUG-6 断言已全部回改；本版 T1 分支须重新判门，不沿用 v0.2 PASS。
2. \`MULTICA.md §2\` 与 Apifox 项目凭据缺失，e2e 路径与接口自动化 manifest 暂不落库；API 契约 v1.0 已发布，接口用例于 S3c 按契约补齐。
3. OP-2~OP-6 为 Leader 依推荐项定稿（非人类明示批准）；DECISION-1/3/4/5 由 Leader 裁决，复议窗口至 G1 评审已关闭；OBS-1/OBS-2 为非阻断观察，转交实现阶段参考。

## 交付语

状态：T1 v0.3.1 已按 T2 登记 Minor 回改（TC-012/018 枚举字面量、TC-024 补 \`match_auto_enabled=false\` 断言），用例集 27 条与 AC-1~AC-6 覆盖不变；T2 增量用例与覆盖率评估另册落盘
XMind / 导入 JIRA：N/A（本工作区无 Jira 连接；不生成 XMind、不导入）
`;

fs.writeFileSync(path.join(OUT, "t1-cases.md"), header + rows.join("\n") + "\n\n" + body + footer, "utf8");
console.log(`generated ${functional.length} functional cases, 1:1 check passed`);
