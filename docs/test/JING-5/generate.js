// T1 用例生成与自检脚本 — JING-5 / T17 学生年级字段与匹配开关
// 依据：G0 定稿（Leader 2026-12-27 02:18:28）AC-1~AC-6、BR-1~BR-6、OP-1 人类答复
const fs = require("fs");
const path = require("path");
const OUT = __dirname;

const meta = {
  key: "JING-5",
  title: "T17 学生年级字段与匹配开关",
  version: "v0.2（按 TestReviewer 第 1 轮 M1~M4 + Minor 修订）",
  source: "《学生就业平台-需求规格说明书-v1.5》§2.3/§3/§6 F1-01/F2-01/F2-08/F12-04/§6A P02/P11/P12/P17/§7 Student/§8/§9；M2任务拆分.md；JING-5 G0 定稿评论；[JING-5 技术设计 v0.1](mention://doc/f7965863-3d64-47e5-85dd-8761bc2df24e)",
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
      "1. 造数：迁移前已存在 M1 存量学生 S_OLD_GRAD（ACTIVE + VISIBLE_TO_ENTERPRISE + graduationYear=当前学年目标毕业年份）、S_OLD_LOW（ACTIVE + VISIBLE_TO_ENTERPRISE + 非毕业年份）、S_OLD_PRIV（ACTIVE + ADMIN_ONLY + 毕业年份）",
    ],
    test_data: "存量 3 类样本：毕业学年对企业可见 / 非毕业学年对企业可见 / 毕业学年仅就业办可见",
    steps: [
      "1. 记录迁移前上述 3 名存量学生的 graduationYear、degree、privacyLevel 与 M1 匹配结果",
      "2. 执行 T17 迁移与回填脚本（npx prisma migrate deploy + npx ts-node prisma/t17-backfill.ts）",
      "3. 核对 3 名学生的 grade_stage、match_enabled、match_auto_enabled、通知记录",
      "4. 以企业账号登录 /company/students 对比迁移前后推荐学生列表",
      "5. 再次执行同一回填脚本验证幂等重跑",
    ],
    expected_results: [
      "1. 迁移前基线已记录，可作为回归对照",
      "2. 迁移与回填成功，无未捕获异常",
      "3. S_OLD_GRAD 回填对应年级且 match_enabled=true、match_auto_enabled=true，补发 1 条站内 + 1 条邮件事件；S_OLD_LOW 与 S_OLD_PRIV 的 match_enabled=false、无补发通知",
      "4. S_OLD_GRAD 保持在企业推荐列表，S_OLD_PRIV 不出现，S_OLD_LOW 不因回填进入推荐列表；M1 既有匹配结果无回归",
      "5. 重复回填不重复开启、不重复补发通知，各表记录与步骤 3/4 一致",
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
      "2. 对 S_GRAD_2026 与 S_LOW_2027 触发每日毕业学年扫描任务",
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
      "2. 对 S_GRAD_2027、S_PREV_2026、S_ALREADY_ON_2026 触发每日毕业学年扫描任务",
      "3. 查询 S_GRAD_2027 与 S_PREV_2026 的 match_enabled、match_auto_enabled 与通知记录",
      "4. 核对已开启样本 S_ALREADY_ON_2026 的 match_enabled 与通知记录",
    ],
    expected_results: [
      "1. 系统判定当前属于 2026-2027 学年，目标毕业年份为 2027（9 月学年切换立即生效）",
      "2. 扫描执行成功",
      "3. S_GRAD_2027 自动开启并产生通知；S_PREV_2026 不触发自动开启、不产生新通知（前置 matchEnabled=false，学年切换不为已过毕业年份学生自动开启）",
      "4. 已开启样本 S_ALREADY_ON_2026 保持 match_enabled=true，不因学年切换被静默关闭，且不新增通知",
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
      "1. 注入 T1（Asia/Shanghai）并执行扫描，查询 S_EDGE_2026 与 S_EDGE_2027 的开关与通知",
      "2. 注入 T2（Asia/Shanghai）并执行扫描，查询两名学生的开关与通知",
      "3. 引入尚未触发过的独立新样本 S_CFG_2027（不复用已开启样本、不依赖重置），将 academicYearStartMonth 临时改为 8，注入 T3（Asia/Shanghai）执行扫描，查询 S_CFG_2027 的开关、match_auto_enabled 与 notifications 记录",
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
      "1. 造数 S_CRON（由定时任务触发）与 S_LAZY（跳过定时任务，仅登录/查询触发），均满足毕业学年条件且 matchEnabled=false",
    ],
    test_data: "两种触发路径各 1 名学生，系统日期处于其毕业学年",
    steps: [
      "1. 暂停惰性兜底路径，执行每日定时任务，查询 S_CRON 开关与通知",
      "2. 对 S_LAZY 不执行定时任务，以 S_LAZY 登录系统并进入 学生中心 → 推荐岗位（/student/jobs）",
      "3. 查询 S_LAZY 开关、通知，并以 E_AUTH 刷新 /company/students",
    ],
    expected_results: [
      "1. S_CRON 自动开启并产生一次通知",
      "2. 登录/推荐查询时惰性兜底执行毕业学年判定，页面展示匹配已开启状态",
      "3. S_LAZY 自动开启、通知仅一次，且出现在企业推荐列表",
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
      "1. 执行毕业学年扫描",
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
      "1. 造数 S_PENDING（user.status=PENDING）、S_DISABLED（user.status=DISABLED）与 S_PRIV_GRAD（ACTIVE + ADMIN_ONLY + graduationYear=目标毕业年份 + matchEnabled=false），三者均处于毕业学年（对应 DECISION-1）",
      "2. 系统日期处于其毕业学年",
    ],
    test_data: "ACTIVE 之外两种账号状态 + ACTIVE 但非 VISIBLE_TO_ENTERPRISE 样本",
    steps: [
      "1. 执行毕业学年扫描与推荐重算，并触发登录/推荐查询惰性兜底",
      "2. 查询三名学生 match_enabled 与 notifications 记录",
      "3. 以 E_AUTH 登录 /company/students 及 GET /api/match/jobs/:jobId/students 检索三名学生",
    ],
    expected_results: [
      "1. 扫描与惰性兜底跳过非 ACTIVE 与非对企业可见账号，无异常报错",
      "2. 三名学生 match_enabled 均保持 false，且无自动开启站内/邮件通知（含 S_PRIV_GRAD 不误发通知）",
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
      "1. 造数 S_NOTIFY（ACTIVE + VISIBLE_TO_ENTERPRISE + graduationYear=目标毕业年份 + matchEnabled=false），邮箱可接收测试邮件",
      "2. SMTP 已配置且投递正常（分支 A；分支 B「未配 SMTP / T20 未接入」见 TC-F-T17-027）",
    ],
    test_data: "触发源=毕业学年自动开启；eventKey=t17.graduation_auto_enable:<targetGraduationYear>；通知内容含「完善资料」提醒",
    steps: [
      "1. 触发 S_NOTIFY 的毕业学年自动开启",
      "2. 以 S_NOTIFY 登录查看站内通知（通知中心）与邮箱收件箱",
      "3. 查询 notifications 表，核对 channel、deliveryStatus、metadata.eventKey、标题与正文",
    ],
    expected_results: [
      "1. 开关自动开启成功，matchAutoEnabled=true",
      "2. 站内出现 1 条毕业学年匹配开启通知并提醒完善资料；邮箱实际收到 1 条邮件，内容一致且指向本人",
      "3. notifications 中 channel=IN_APP、deliveryStatus=SENT 恰好 1 条，channel=EMAIL、deliveryStatus=SENT 恰好 1 条；两条 metadata.eventKey 均为 t17.graduation_auto_enable:<targetGraduationYear>",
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
      "1. 造数 S_NOTIFY_PENDING（ACTIVE + VISIBLE_TO_ENTERPRISE + graduationYear=目标毕业年份 + matchEnabled=false）",
      "2. SMTP 未配置或 T20 网关（JING-8）尚未接入（分支 B；分支 A「SMTP 已配」见 TC-F-T17-013）",
    ],
    test_data: "eventKey=t17.graduation_auto_enable:<targetGraduationYear>；deliveryStatus=PENDING",
    steps: [
      "1. 触发 S_NOTIFY_PENDING 的毕业学年自动开启",
      "2. 以 S_NOTIFY_PENDING 登录查看站内通知，并检查邮箱收件箱",
      "3. 查询 notifications 表按 userId 与 metadata.eventKey 核对 channel、deliveryStatus 与记录条数",
    ],
    expected_results: [
      "1. 开关自动开启成功，matchAutoEnabled=true，邮件通道未就绪不阻断主流程",
      "2. 站内出现 1 条毕业学年匹配开启通知并提醒完善资料；邮箱无真实邮件送达",
      "3. notifications 中 channel=IN_APP、deliveryStatus=SENT 恰好 1 条，且 channel=EMAIL、deliveryStatus=PENDING、metadata.eventKey=t17.graduation_auto_enable:<targetGraduationYear> 恰好 1 条；无未捕获异常，T20 接线后可按 eventKey 补发",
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
      "1. 造数 S_IDEMP（ACTIVE + VISIBLE_TO_ENTERPRISE + graduationYear=目标毕业年份 + matchEnabled=false）",
    ],
    test_data: "同一学年内重复触发 5 次（定时任务 3 次 + 登录 1 次 + /student/jobs 查询 1 次）",
    steps: [
      "1. 首次执行毕业学年扫描，记录站内通知与邮件事件数量",
      "2. 再次连续执行定时任务 2 次",
      "3. 以 S_IDEMP 登录并连续 2 次打开 /student/jobs，再次触发惰性兜底",
      "4. 查询通知表、邮件事件表与开关留痕",
    ],
    expected_results: [
      "1. 首次开启产生 1 条站内通知 + 1 条邮件事件",
      "2. 重复扫描不重复开启、不新增通知",
      "3. 多次登录与查询不新增通知",
      "4. 通知总数恒为 1、邮件事件总数恒为 1；match_auto_enabled=true 且开启时间不变，幂等键/去重留痕可查",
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
      "1. 造数 S_MAIL_FAIL（满足自动开启条件）",
      "2. 模拟 mailer 投递失败/超时，或 T20 网关尚未接线",
    ],
    test_data: "邮件投递失败 1 次后恢复",
    steps: [
      "1. 在邮件通道不可用时触发 S_MAIL_FAIL 自动开启",
      "2. 查看站内通知、邮件事件/待发状态与日志",
      "3. 恢复邮件通道后执行重试/补发，再重复执行每日扫描",
      "4. 核对最终站内通知与邮件事件总数",
    ],
    expected_results: [
      "1. 自动开启不受邮件故障阻断，match_enabled=true",
      "2. 站内通知正常送达；邮件记为待发并记录失败原因，无未捕获异常",
      "3. 恢复后仅补发该待发邮件 1 次；重复扫描不再触发",
      "4. 站内通知 1 条、邮件成功送达 1 条，无重复骚扰",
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
      "1. 造数 4 人：S_OK（ACTIVE+VISIBLE+true）、S_PRIV（ACTIVE+ADMIN_ONLY+true）、S_INACTIVE（PENDING+VISIBLE+true）、S_OFF（ACTIVE+VISIBLE+false）",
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
    test_data: "matchEnabled=false；hint=「进入毕业学年自动开启，可手动提前开启」；items[].matchScore=null, reason=null",
    steps: [
      "1. 以 S_LOW_B 登录 学生中心 → 推荐岗位（/student/jobs），等待页面挂载拉取 GET /api/students/me/match-status（同时触发惰性兜底）",
      "2. 调用 GET /api/match/me/jobs，核对列表条目字段与顶层字段",
      "3. 核对前端匹配度环/进度条展示与「按匹配度排序」控件状态",
      "4. 对列表中任一 jobId 调用 GET /api/match/me/jobs/:jobId，并查询 match_results 表中该学生的记录",
    ],
    expected_results: [
      "1. 展示相近岗位卡片与提示条「进入毕业学年自动开启，可手动提前开启」，无空白页或报错",
      "2. GET /api/match/me/jobs 返回相近岗位，每条 item 的 matchScore=null、reason=null，顶层 matchEnabled=false 且 hint=「进入毕业学年自动开启，可手动提前开启」；不读/不计 match_results",
      "3. 前端隐藏匹配度环与匹配度进度条，并禁用「按匹配度排序」控件（单一确定状态，不存在二选一）",
      "4. GET /api/match/me/jobs/:jobId 返回 404（无匹配明细）；match_results 表无该学生新增分数记录",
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
    test_data: "matchEnabled=false → true",
    steps: [
      "1. 以 S_LOW_B 登录并在 P12（/student/privacy）调用 PUT /api/students/me/match-enabled 请求 { \"matchEnabled\": true } 手动开启匹配",
      "2. 进入 /student/jobs 刷新推荐岗位列表并调用 GET /api/match/me/jobs",
      "3. 对列表中任一 jobId 调用 GET /api/match/me/jobs/:jobId 并进入岗位详情 /jobs/:id 查看匹配面板",
    ],
    expected_results: [
      "1. PUT /api/students/me/match-enabled 返回 200，即时触发匹配重算",
      "2. 「进入毕业学年自动开启，可手动提前开启」提示消失；GET /api/match/me/jobs 顶层 matchEnabled=true、无 hint，items[].matchScore 为数值且 reason 非空；前端展示匹配度百分比并启用「按匹配度排序」",
      "3. GET /api/match/me/jobs/:jobId 返回 200 及维度得分明细；详情展示总匹配度、维度得分与匹配理由，与重算结果一致",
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
      "1. 进入 学生中心 → 简历编辑（/student/resume）→ 基本信息 Tab",
      "2. 查看学号、校内邮箱与培养阶段字段状态",
      "3. 修改培养阶段为「本科大二」，点击保存并刷新页面",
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
      "1. 在 P11 基本信息清空姓名等必填项后点击保存（PUT /api/students/me/resume 的 basic-info）",
      "2. 通过 PUT /api/students/me/resume（basic-info）以非法 gradeStage=\"UNKNOWN\" 提交基本信息保存",
      "3. 刷新 P11 并查询 Student.grade_stage",
    ],
    expected_results: [
      "1. 前端给出必填项校验提示，不提交保存",
      "2. PUT /api/students/me/resume 返回 400 及字段错误提示，不落库",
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
      "1. 造数 S_REVOKE（ACTIVE + VISIBLE_TO_ENTERPRISE、matchEnabled=true、matchAutoEnabled=true）与 E_AUTH",
    ],
    test_data: "matchEnabled=true → false；privacyLevel 保持 VISIBLE_TO_ENTERPRISE",
    steps: [
      "1. 以 E_AUTH 登录 /company/students 确认 S_REVOKE 在推荐列表",
      "2. 以 S_REVOKE 登录 P12 匹配开关入口，调用 PUT /api/students/me/match-enabled 请求 { \"matchEnabled\": false } 关闭匹配",
      "3. 查询 S_REVOKE 的 match_enabled、match_auto_enabled、privacyLevel 与操作留痕（student.match.manual_disable）",
      "4. 以 E_AUTH 刷新 /company/students 检索 S_REVOKE",
    ],
    expected_results: [
      "1. 关闭前 S_REVOKE 可见于企业推荐列表",
      "2. 关闭保存成功，页面提示已退出企业匹配",
      "3. match_enabled=false，privacyLevel 仍为 VISIBLE_TO_ENTERPRISE（开关与隐私独立），留痕记录关闭操作与时间",
      "4. 实时重算后 S_REVOKE 从企业推荐列表移除",
    ],
    priority: "P1",
    case_type: "功能流程",
    trace: "AC-2 / AC-4 / OP-2 / BR-5",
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
      "1. 以 S_PRIV_SWITCH 登录 /student/privacy，确认当前「对企业可见」，以 E_AUTH 确认其在推荐列表",
      "2. 依次切换为「仅就业办可见」「完全隐私」，每次保存后以 E_AUTH 刷新 /company/students 检索",
      "3. 切回「对企业可见」并保存，以 E_AUTH 再次刷新检索",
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
- 状态：待人工审核（阶段 A；XMind / 导入 JIRA：N/A — 本工作区无 Jira 连接，不生成 XMind、不导入）
- 事实源：${meta.source}
- 设计追溯：已核对 [JING-5 技术设计 v0.1](mention://doc/f7965863-3d64-47e5-85dd-8761bc2df24e)（ArchReviewer 第 1 轮 REV-1~4 修订中，终版映射于 T2 复核）
- 平台落地说明：当前工作区未接入 Confluence/Jira 平台 skill 与 Connected Apps，故以 Multica 工作区文档作为主副本，并在 JING-5 评论回传稳定链接与 Markdown 附件

## AC ↔ 设计追溯（初版，基于设计 v0.1）

| AC- | 设计章节 | 测试关注点 | 是否进入 T1 验收 |
| --- | --- | --- | --- |
| AC-1 | §1 数据与迁移、实现步骤 Backend 1 | 幂等迁移 DDL、schema↔迁移一致性、8 枚举落库与存量回填 | 是 |
| AC-2 | §3 资格单一事实源、接口与契约边界（企业端） | \`ACTIVE + VISIBLE_TO_ENTERPRISE + matchEnabled\` 三条件过滤与 404 | 是 |
| AC-3 | §3 OP-1 学年纯函数/单学生原子开启/邮件降级、§4 通知幂等 | \`Asia/Shanghai\` 学年边界、CAS + \`eventKey\` 幂等、PENDING 待发 | 是 |
| AC-4 | §5 P11/P12 匹配开关与隐私独立、接口与契约边界 | \`GET match-status\` / \`PUT match-enabled\` 不改隐私、可撤回留痕 | 是 |
| AC-5 | §5 AC-5 未开启态展示与接口契约 | \`matchScore:null, reason:null, matchEnabled:false, hint\`、详情 404、前端禁用按匹配度排序 | 是 |
| AC-6 | §实现步骤/验证计划 | build/lint/单测及迁移验证命令与实际输出 | 是 |

> 设计有但 AC 无（仅作关注点，不扩写为验收）：定时调度宿主选型、批量扫描背压与容量（REV-2/REV-4）；待设计 v0.2 定稿后于 T2 复核。

## 修订回应（第 1 轮 TestReviewer → v0.2）

| 编号 | 修订内容 | 涉及用例/章节 |
| --- | --- | --- |
| M1 | 引入独立新样本 S_CFG_2027（不复用已开启样本、无需重置），步骤 3 改起始月=8 后断言 \`match_enabled=true\`、\`match_auto_enabled=true\` 与 \`notifications(channel=IN_APP, deliveryStatus=SENT, metadata.eventKey=t17.graduation_auto_enable:2027)\` 恰好 1 条；T1/T2/T3 三处时钟统一锁定 \`Asia/Shanghai\` | TC-F-T17-006/007/008 |
| M2 | 收敛为单一可判定断言：\`GET /api/match/me/jobs\` 返回 \`matchScore:null, reason:null\` + \`matchEnabled:false, hint\`，前端隐藏匹配度环并禁用「按匹配度排序」，\`GET /api/match/me/jobs/:jobId\` 404，\`match_results\` 无新增分数；开启态补充数值断言 | TC-F-T17-019/020 |
| M3 | 拆分为「SMTP 已配」（站内 SENT 1 + 邮件 SENT 1，真实送达）与「未配 SMTP/T20 未接入」（站内 SENT 1 + \`notifications(channel=EMAIL, deliveryStatus=PENDING, metadata.eventKey=...)\` 恰好 1 条）两条独立用例 | TC-F-T17-013、TC-F-T17-027 |
| M4 | 「接口用例规划」按设计与 M1 实际路由校正（统一 \`/api\` 前缀，补 \`GET match-status\`、\`PUT match-enabled\`、\`GET /me/jobs/:jobId\`）；功能用例中接口步骤补齐真实端点 | 接口用例规划、TC-F-T17-003/016/017/018/019/020/021/022/023/024/025 |
| Minor | TC-007 补已开启样本消除矛盾；TC-004 补 shadow DB、Prisma Client 与库列一致性、补丁脚本不重跑确认；TC-005 补幂等重跑步骤替换无步骤的「可回滚」断言；TC-012 补 ACTIVE+ADMIN_ONLY 毕业学年样本（DECISION-1）；补 AC↔设计初版追溯、module 全 \`/\` 分层、维度列拆分、XMind/JIRA 标注 N/A | 见各用例与文档头尾 |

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

const footer = `## 接口用例规划（并行，待 API 契约就绪；以实际 M1 路由为准，DECISION-4）

当前 API 契约尚未发布，按 generation-workflow 规则**不生成占位接口用例**；API 契约与 Apifox 场景在 S3c 并行阶段按契约补齐。以下路径已按设计「接口与契约边界」及 M1 实际 Controller 路由校正（统一 \`/api\` 前缀）：
1. \`POST /api/students/register\`：gradeStage 必填/8 值枚举校验、落库字段与默认值（AC-1）
2. \`GET/PUT /api/students/me/resume\`（\`basic-info\`）：年级维护、学号/邮箱不在 DTO 不可改（AC-4）
3. \`GET /api/students/me/match-status\`：返回 gradeStage / graduationYear / privacyLevel / matchEnabled / matchAutoEnabled / matchEnabledAt / academicYear / targetGraduationYear / hint，并触发惰性兜底（AC-3/AC-5）
4. \`PUT /api/students/me/match-enabled\`：\{ matchEnabled: boolean \} → 独立开关、不改 privacyLevel、附 privacyHint、写审计与重算入队（AC-2/AC-4）
5. \`GET /api/students/me/privacy\` 及档位/授权接口：契约不变，与开关独立（AC-4）
6. \`GET /api/match/me/jobs\`、\`GET /api/match/me/jobs/:jobId\`：未开启态列表返回相近岗位 \`matchScore:null, reason:null\` + \`matchEnabled:false\` + \`hint\`，明细 404（AC-5）
7. \`GET /api/match/jobs/:jobId/students\`、\`GET /api/match/jobs/:jobId/students/:studentId\`：企业侧只返回 \`ACTIVE + VISIBLE_TO_ENTERPRISE + matchEnabled=true\` 学生，不合规明细 404（AC-2）
8. 毕业学年定时扫描/惰性兜底与通知幂等（内部服务，\`metadata.eventKey=t17.graduation_auto_enable:<targetGraduationYear>\`，AC-3）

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

1. 设计 v0.1 已回传（上表为初版追溯）；ArchReviewer 第 1 轮 REV-1~4 修订中，终版 AC ↔ 设计章节映射与状态机口径于 T2 复核。其中 REV-1 指出「自动开启幂等与手动关闭后可撤回」需在 v0.2 收敛，影响 TC-F-T17-014/015/024 的幂等断言，届时复核用例。
2. \`MULTICA.md §2\` 与 Apifox 项目凭据缺失，e2e 路径与接口自动化 manifest 暂不落库。
3. OP-2~OP-6 为 Leader 依推荐项定稿（非人类明示批准）；DECISION-1/3/4/5 由 Leader 裁决，复议窗口延续至 G1 评审。

## 交付语

状态：待人工审核（主副本 v0.2 已更新，待 TestReviewer 第 2/3 轮复审）
XMind / 导入 JIRA：N/A（本工作区无 Jira 连接；不生成 XMind、不导入）
`;

fs.writeFileSync(path.join(OUT, "t1-cases.md"), header + rows.join("\n") + "\n\n" + body + footer, "utf8");
console.log(`generated ${functional.length} functional cases, 1:1 check passed`);
