# 接口测试用例 — JING-5 T17 学生年级字段与匹配开关

- 版本：v1.1（按 TestReviewer 第 1/3 轮 M-1 + Minor-1/2/3/4/5 + B-1 联动修订）
- 生成日期：2026-12-27
- 状态：待人工审核（S3c 并行接口场景；**仅编写用例、未执行任何接口调用**；XMind / 导入 JIRA：N/A — 本工作区无 Jira/Apifox 连接，不生成 XMind、不导入）
- 唯一接口依据：[JING-5 API 契约 v1.1](mention://doc/c785026d-d56c-4778-ac51-3d12077b00ef)（revision 2）+ `docs/backend/JING-5/openapi.json`（version 1.1.0）；[技术设计 v0.3](mention://doc/f7965863-3d64-47e5-85dd-8761bc2df24e)（revision 3）；G0 定稿评论 `01a2b54a-d05e-7575-b070-1e07186ff437`；B-1 联动依据 S3b 后端返工评论 `01a2b62a-83e9-7226-a7b1-177d6cad69cb`（`match-query.service.ts:247-267`）
- T1 基线（不得回退）：[JING-5 T1 功能用例 v0.3](mention://doc/70f94a80-fe07-4882-b459-d9dc8e8f1399)（revision 3，Leader 通用门禁 PASS + TestReviewer 第 3/3 轮终审 Pass）；T1 主副本与 `test_cases.json`（`api: []`）保持原样，不回退、不改版
- 平台落地说明：当前工作区未接入 Confluence/Jira/Apifox 平台 skill 与 Connected Apps，故以 Multica 工作区文档作为主副本，并在 JING-5 评论回传稳定链接与 `test_cases_api.json` 附件（`api` 数组）

## API-ID ↔ AC ↔ T1 追溯矩阵

| API-ID | 方法 / 路径 | 契约变更 | 对应 AC- | 对应 T1 v0.3 用例 | 接口用例 |
| --- | --- | --- | --- | --- | --- |
| API-1 | POST `/api/students/register` | 增必填 `gradeStage` | AC-1 | TC-F-T17-001/002/003 | TC-I-T17-001, TC-I-T17-002, TC-I-T17-003, TC-I-T17-004 |
| API-2 | GET `/api/students/me/resume/basic-info` | 新增只读端点 | AC-4 | TC-F-T17-021 | TC-I-T17-005, TC-I-T17-006 |
| API-3 | PUT `/api/students/me/resume/basic-info` | 增可选 `gradeStage`；学号邮箱 400 | AC-4 | TC-F-T17-021/022 | TC-I-T17-007, TC-I-T17-008, TC-I-T17-009, TC-I-T17-010 |
| API-4 | GET `/api/students/me/match-status` | 新增，惰性兜底 + hint 双态 | AC-3/AC-5 | TC-F-T17-006/007/010/011/012/014/019 | TC-I-T17-011, TC-I-T17-012, TC-I-T17-013, TC-I-T17-014 |
| API-5 | PUT `/api/students/me/match-enabled` | 新增，CAS/opt-out/privacyHint | AC-3/AC-4 | TC-F-T17-014/020/023/024 | TC-I-T17-015, TC-I-T17-016, TC-I-T17-017, TC-I-T17-018, TC-I-T17-019 |
| API-6 | GET `/api/match/me/jobs` | 双态 DTO（4 字段 null + 顶层双字段） | AC-5 | TC-F-T17-019/020 | TC-I-T17-020, TC-I-T17-021, TC-I-T17-022, TC-I-T17-023, TC-I-T17-036 |
| API-7 | GET `/api/match/me/jobs/:jobId` | 未开启态 404 | AC-5 | TC-F-T17-019/020 | TC-I-T17-024, TC-I-T17-025, TC-I-T17-026 |
| API-8 | GET `/api/match/jobs/:jobId/students` | 三条件资格过滤 | AC-2 | TC-F-T17-009/016/017/018/023/024/025 | TC-I-T17-027, TC-I-T17-028, TC-I-T17-029, TC-I-T17-030 |
| API-9 | GET `/api/match/jobs/:jobId/students/:studentId` | 不合规统一 404 | AC-2 | TC-F-T17-017/018 | TC-I-T17-031, TC-I-T17-032, TC-I-T17-033 |
| M1-R1 | GET `/api/students/me/resume` | 响应纯增量 `basicInfo.gradeStage` | AC-4 | TC-F-T17-021 | TC-I-T17-005, TC-I-T17-007, TC-I-T17-010 |
| 通用约定 | 全局鉴权 / 校验管道 / 学年与时区 / 错误体 | 鉴权、400、分页、OP-1 | AC-2~AC-5 | TC-F-T17-006/007/008/022/023 | TC-I-T17-034, TC-I-T17-035 |

> 规模：36 条接口用例（P1=25 / P2=11 / P3=0，无 P0）；API-1~API-9 + M1-R1 + 通用约定共 11 类溯源标签全覆盖；功能基线 TC-F-T17-001~027 逐条映射见 `test_cases_api.json` 的 `functional_ref_map`。
> TestReviewer 第 1/3 轮修订闭环：M-1 修正 TC-I-T17-018 造数年份 2027 + eventKey 2027；Minor-1 修正 TC-I-T17-014 造数枚举为 `DISABLED`；Minor-2 收敛 TC-I-T17-021 `pageSize=51` 为唯一 400 断言；Minor-3 修正 TC-I-T17-005 简历分组 8 键口径；Minor-4 按档位分别给 `privacyHint` 示例；Minor-5 新增 TC-I-T17-036 覆盖 B-1 列表入口惰性兜底 CAS 幂等。T1 v0.3 主副本不回改。

## 覆盖自查表

=== 覆盖检查报告 ===

=== 历史上下文参考（Step 0.5）===
  Confluence 历史：未接入（工作区无 Confluence/Jira/Apifox platform skill 与 Connected Apps）
  团队知识库：不可用
  使用说明：仅以 API 契约 v1.1 / openapi.json 1.1.0 为接口用例分母，未引入契约外字段或接口

模块: 学生认证/注册接口（API-1）
  [✓] 全量场景 — 1 条
  [✓] 边界场景 — 1 条
  [✓] 输入验证 — 1 条
  [✓] 异常场景 — 1 条
模块: 学生简历/基本信息接口（API-2、API-3、M1-R1）
  [✓] 全量场景 — 2 条
  [ ] 边界场景 — 0 条
  [✓] 输入验证 — 2 条
  [✓] 异常场景 — 2 条
模块: 匹配开关/状态接口（API-4、API-5）
  [✓] 全量场景 — 5 条
  [✓] 边界场景 — 2 条
  [✓] 输入验证 — 1 条
  [✓] 异常场景 — 1 条
模块: 学生端匹配结果/双态 DTO（API-6、API-7）
  [✓] 全量场景 — 5 条
  [✓] 边界场景 — 1 条
  [ ] 输入验证 — 0 条
  [✓] 异常场景 — 2 条
模块: 企业端资格过滤/推荐列表（API-8、API-9）
  [✓] 全量场景 — 3 条
  [✓] 边界场景 — 1 条
  [ ] 输入验证 — 0 条
  [✓] 异常场景 — 3 条
模块: 契约通用约定/鉴权与错误格式
  [✓] 全量场景 — 1 条
  [✓] 边界场景 — 1 条
  [ ] 输入验证 — 0 条
  [ ] 异常场景 — 0 条

=== 整体覆盖率 ===
  [✓] API-1 ~ API-9 + M1-R1 全部覆盖，正反边界场景齐备
  [✓] DTO 白名单 400（含 studentNo/email 提交）、API-2 403、API-4 惰性兜底幂等与 hint 双态、API-5 CAS/opt-out 查重、API-6 双态 DTO 4 字段 null + 顶层 matchEnabled/hint + B-1 列表入口惰性兜底 CAS 幂等、API-7 未开启 404、API-8/9 三条件过滤与不合规 404 全部逐条断言
  [✓] steps/expected_results 1:1 机械校验通过；无 P0、无占位词、无写死账号密码、module 全 `/` 分层
  [ ] 自动化执行与 e2e 落库：本阶段只写用例不执行；待 G3/G2.5 环境就绪后按 MULTICA.md §2 规划执行

## 接口用例正文

### 学生认证/注册接口（API-1）

覆盖矩阵：全量场景 1 / 边界场景 1 / 输入验证 1 / 异常场景 1

| 用例ID | 维度 | 优先级 | API-ID | 标题 | T1 对应 |
| --- | --- | --- | --- | --- | --- |
| TC-I-T17-001 | 全量场景 | P1 | API-1 | 合法 10 字段（含 gradeStage=BACHELOR_1）注册返回 201 PENDING_REVIEW，落库年级且默认不参与匹配 | TC-F-T17-001 |
| TC-I-T17-002 | 边界场景 | P1 | API-1 | gradeStage 8 个枚举逐一注册均可落库，且年级取值不改变 matchEnabled 默认关闭语义 | TC-F-T17-002 |
| TC-I-T17-003 | 输入验证 | P1 | API-1 | gradeStage 缺失、null、非法枚举或大小写不符返回 400，不默认写 BACHELOR_1 | TC-F-T17-003 |
| TC-I-T17-004 | 异常场景 | P2 | API-1 | 注册其余字段业务校验与重复提交返回 400，DTO 白名单外属性同样拒绝 | TC-F-T17-003 |

#### TC-I-T17-001｜合法 10 字段（含 gradeStage=BACHELOR_1）注册返回 201 PENDING_REVIEW，落库年级且默认不参与匹配

- API-ID / 方法路径：`API-1` · `POST /api/students/register`
- 模块 / 维度 / 优先级 / 类型：学生认证/注册接口（API-1） / 全量场景 / P1 / 接口场景
- 追溯：API-1 / AC-1 / TC-F-T17-001
- 前置条件：
  - 1. 服务与 PostgreSQL 16 + pgvector 正常，POST /api/students/register 为 @Public()
  - 2. 准备未占用学号 2023123456、校内邮箱 zhangming@university.edu.cn、有效 6 位邮箱验证码（测试变量）
- 测试数据：studentNo=2023123456；degree=BACHELOR；gradeStage=BACHELOR_1；enrollmentYear=2023；graduationYear=2027；password 取符合「≥8 位且同时含字母和数字」的测试变量
- 步骤与预期结果（1:1）：
  - 步骤 1. 不带 Authorization 头调用 POST /api/students/register，提交契约 API-1 示例合法 10 字段（密码与验证码均取测试变量）
  - 预期 1. 返回 HTTP 201，响应体为 {status:"PENDING_REVIEW", message:"注册成功，请等待就业办审核", studentNo:"2023123456"}
  - 步骤 2. 查询 Student 表对应 studentNo 的记录与 notifications 表
  - 预期 2. 落库 grade_stage=BACHELOR_1、match_enabled=false、match_auto_enabled=false、match_enabled_at=NULL；notifications 无新增自动开启通知
  - 步骤 3. 以就业办审核账号审核通过后，调用 GET /api/students/me/match-status 读取开关状态
  - 预期 3. GET /api/students/me/match-status 返回 matchEnabled=false、matchAutoEnabled=false、hint="进入毕业学年自动开启，可手动提前开启"

#### TC-I-T17-002｜gradeStage 8 个枚举逐一注册均可落库，且年级取值不改变 matchEnabled 默认关闭语义

- API-ID / 方法路径：`API-1` · `POST /api/students/register`
- 模块 / 维度 / 优先级 / 类型：学生认证/注册接口（API-1） / 边界场景 / P1 / 接口场景
- 追溯：API-1 / AC-1, AC-3 / TC-F-T17-002
- 前置条件：
  - 1. 准备 8 组互不冲突的学号/校内邮箱/有效验证码
  - 2. TrainingStage 枚举：BACHELOR_1/2/3/4、MASTER_1/2/3、DOCTORATE
- 测试数据：gradeStage 依次取 8 值；其中 BACHELOR_4 的 graduationYear=2027（锁 2026-09-01 Asia/Shanghai）与 BACHELOR_1 的 graduationYear=2029 对照
- 步骤与预期结果（1:1）：
  - 步骤 1. 依次以 8 个 gradeStage 值调用 POST /api/students/register 提交合法注册请求
  - 预期 1. 8 次均返回 201 且 status=PENDING_REVIEW，无枚举拒绝
  - 步骤 2. 查询 8 条 Student 记录的 grade_stage、match_enabled、match_auto_enabled、match_enabled_at
  - 预期 2. 8 条记录 grade_stage 与入参一一对应；match_enabled=false、match_auto_enabled=false、match_enabled_at=NULL（gradeStage 仅 F12 展示，不作开关判据）
  - 步骤 3. 审核 BACHELOR_4 与 BACHELOR_1 两账号后调用 GET /api/students/me/match-status 对比
  - 预期 3. 两账号 matchEnabled 均为 false，均返回相同固定 hint，不因 BACHELOR_4 在毕业学年而由注册动作自动开启

#### TC-I-T17-003｜gradeStage 缺失、null、非法枚举或大小写不符返回 400，不默认写 BACHELOR_1

- API-ID / 方法路径：`API-1` · `POST /api/students/register`
- 模块 / 维度 / 优先级 / 类型：学生认证/注册接口（API-1） / 输入验证 / P1 / 接口场景
- 追溯：API-1 / AC-1 / TC-F-T17-003
- 前置条件：
  - 1. 准备未占用学号/邮箱与有效验证码，Student 表记录基线数量
- 测试数据：gradeStage 分别省略、null、"GRADE_9"、"bachelor_1"、123
- 步骤与预期结果（1:1）：
  - 步骤 1. 先省略 gradeStage，其余 9 字段合法提交 POST /api/students/register
  - 预期 1. 返回 400，Nest 默认错误体 {statusCode:400, message:[...], error:"Bad Request"}，message 含培养阶段必填提示
  - 步骤 2. 依次以 gradeStage=null、"GRADE_9"、"bachelor_1"、123 重复提交（每次换未占用学号）
  - 预期 2. 4 种非法输入均返回 400，message 含「培养阶段取值不正确」或对应字段级校验信息
  - 步骤 3. 查询 Student 表记录总数与对应学号
  - 预期 3. Student 表记录数不变，无账号落库，无 BACHELOR_1 默认值误写

#### TC-I-T17-004｜注册其余字段业务校验与重复提交返回 400，DTO 白名单外属性同样拒绝

- API-ID / 方法路径：`API-1` · `POST /api/students/register`
- 模块 / 维度 / 优先级 / 类型：学生认证/注册接口（API-1） / 异常场景 / P2 / 接口场景
- 追溯：API-1 / AC-1 / TC-F-T17-003
- 前置条件：
  - 1. 存在已注册学生 2023123456 / zhangming@university.edu.cn；准备错误/过期验证码
- 测试数据：重复学号、重复邮箱、非 .edu.cn 邮箱、错误验证码、graduationYear<=enrollmentYear、弱密码、附加非白名单属性 matchEnabled=true
- 步骤与预期结果（1:1）：
  - 步骤 1. 依次以重复学号、重复邮箱、非校内域邮箱、错误/过期验证码提交注册
  - 预期 1. 4 类请求均返回 400 及对应中文业务提示，无账号创建
  - 步骤 2. 依次以 graduationYear=2022（早于 enrollmentYear=2023）、弱密码（少于 8 位）提交注册
  - 预期 2. 两类请求均返回 400 及字段校验错误，无账号创建
  - 步骤 3. 在合法 10 字段之外附加 matchEnabled=true 提交注册，并核对 Student 表
  - 预期 3. 因全局 forbidNonWhitelisted:true 返回 400（message 含 property matchEnabled should not exist）；Student 无新增脏数据，matchEnabled 不可由注册请求预设


### 学生简历/基本信息接口（API-2、API-3、M1-R1）

覆盖矩阵：全量场景 2 / 边界场景 0 / 输入验证 2 / 异常场景 2

| 用例ID | 维度 | 优先级 | API-ID | 标题 | T1 对应 |
| --- | --- | --- | --- | --- | --- |
| TC-I-T17-005 | 全量场景 | P1 | API-2 / M1-R1 | GET basic-info 返回 BasicInfoView 11 字段含 gradeStage，与 M1-R1 GET resume.basicInfo 结构一致 | TC-F-T17-021 |
| TC-I-T17-006 | 异常场景 | P1 | API-2 | API-2 无学生档案返回 403「当前账号没有学生简历」，未登录 401、角色不符 403 | TC-F-T17-021 |
| TC-I-T17-007 | 全量场景 | P1 | API-3 / M1-R1 | PUT basic-info 含可选 gradeStage 返回完整 ResumeView（含 profileCompleteness），学号邮箱不变 | TC-F-T17-021 |
| TC-I-T17-008 | 输入验证 | P1 | API-3 | DTO 白名单 400：提交 studentNo / email 非白名单属性直接拒绝，不静默剥离、不落库 | TC-F-T17-022 |
| TC-I-T17-009 | 输入验证 | P2 | API-3 | 非法 gradeStage 返回 400；省略 gradeStage 时保留原值（可选更新语义） | TC-F-T17-022 |
| TC-I-T17-010 | 异常场景 | P2 | API-3 / M1-R1 | PUT basic-info 无学生档案 403、未登录 401、非 STUDENT 403；M1-R1 回归只读 | TC-F-T17-021, TC-F-T17-022 |

#### TC-I-T17-005｜GET basic-info 返回 BasicInfoView 11 字段含 gradeStage，与 M1-R1 GET resume.basicInfo 结构一致

- API-ID / 方法路径：`API-2 / M1-R1` · `GET /api/students/me/resume/basic-info`
- 模块 / 维度 / 优先级 / 类型：学生简历/基本信息接口（API-2、API-3、M1-R1） / 全量场景 / P1 / 接口场景
- 追溯：API-2 / M1-R1 / AC-4 / TC-F-T17-021
- 前置条件：
  - 1. 以已激活学生 S_PROFILE（STUDENT 角色）登录获取 JWT；库中 grade_stage=BACHELOR_3
- 测试数据：BasicInfoView：name/gender/studentNo/email/phone/major/degree/gradeStage/enrollmentYear/graduationYear/summary
- 步骤与预期结果（1:1）：
  - 步骤 1. 携带 STUDENT Bearer token 调用 GET /api/students/me/resume/basic-info
  - 预期 1. 返回 200，响应含 BasicInfoView 全部 11 字段，gradeStage=BACHELOR_3 且为 TrainingStage 8 值之一
  - 步骤 2. 调用 GET /api/students/me/resume（M1-R1）并比对响应 basicInfo 块
  - 预期 2. 两接口 basicInfo 字段集合、类型与取值完全一致；M1-R1 其余 6 组业务字段与 profileCompleteness 结构不变（共 8 键，纯增量，无 Breaking change）
  - 步骤 3. 核对字段类型、枚举与只读属性
  - 预期 3. studentNo/email 为只读展示字段；gender 为 MALE/FEMALE/OTHER/UNDISCLOSED 之一，时间/数值类型符合 openapi.json

#### TC-I-T17-006｜API-2 无学生档案返回 403「当前账号没有学生简历」，未登录 401、角色不符 403

- API-ID / 方法路径：`API-2` · `GET /api/students/me/resume/basic-info`
- 模块 / 维度 / 优先级 / 类型：学生简历/基本信息接口（API-2、API-3、M1-R1） / 异常场景 / P1 / 接口场景
- 追溯：API-2 / AC-4 / TC-F-T17-021
- 前置条件：
  - 1. 准备无学生档案的已登录账号 T_NO_PROFILE、ENTERPRISE 角色账号 E_AUTH
- 测试数据：缺失 Authorization / T_NO_PROFILE token / E_AUTH token
- 步骤与预期结果（1:1）：
  - 步骤 1. 不带 Authorization 调用 GET /api/students/me/resume/basic-info
  - 预期 1. 返回 401 {statusCode:401, message:"Unauthorized"}
  - 步骤 2. 以 T_NO_PROFILE 的 Bearer token 调用同一接口
  - 预期 2. 返回 403 {statusCode:403, message:"当前账号没有学生简历", error:"Forbidden"}（M1 getOwnedStudent() ForbiddenException 文案，非 404）
  - 步骤 3. 以 E_AUTH 的 Bearer token 调用同一接口
  - 预期 3. 返回 403（全局 JwtRolesGuard + @Roles('STUDENT') 双保险）

#### TC-I-T17-007｜PUT basic-info 含可选 gradeStage 返回完整 ResumeView（含 profileCompleteness），学号邮箱不变

- API-ID / 方法路径：`API-3 / M1-R1` · `PUT /api/students/me/resume/basic-info`
- 模块 / 维度 / 优先级 / 类型：学生简历/基本信息接口（API-2、API-3、M1-R1） / 全量场景 / P1 / 接口场景
- 追溯：API-3 / M1-R1 / AC-4 / TC-F-T17-021
- 前置条件：
  - 1. 以 S_PROFILE 登录，当前 grade_stage=BACHELOR_3、studentNo=2023123456、email=zhangming@university.edu.cn
- 测试数据：{ "gender": "MALE", "phone": "13800006688", "summary": "后端方向", "gradeStage": "BACHELOR_4" }
- 步骤与预期结果（1:1）：
  - 步骤 1. 携带 STUDENT Bearer token 调用 PUT /api/students/me/resume/basic-info 提交上述请求体
  - 预期 1. 返回 HTTP 200
  - 步骤 2. 核对响应结构与各字段值，并查询 Student 表
  - 预期 2. 响应为完整 ResumeView（basicInfo + 6 组业务字段 + profileCompleteness 共 8 键，见 openapi.json ResumeView），basicInfo.gradeStage=BACHELOR_4，gender/phone/summary 已更新，studentNo 与 email 与保存前一致
  - 步骤 3. 调用 GET /api/students/me/resume 复核持久化结果
  - 预期 3. Student.grade_stage=BACHELOR_4 且学号/邮箱未变化；GET /api/students/me/resume 与 PUT 响应一致，前端无需二次刷新

#### TC-I-T17-008｜DTO 白名单 400：提交 studentNo / email 非白名单属性直接拒绝，不静默剥离、不落库

- API-ID / 方法路径：`API-3` · `PUT /api/students/me/resume/basic-info`
- 模块 / 维度 / 优先级 / 类型：学生简历/基本信息接口（API-2、API-3、M1-R1） / 输入验证 / P1 / 接口场景
- 追溯：API-3 / AC-4 / TC-F-T17-022
- 前置条件：
  - 1. 以 S_PROFILE 登录，记录原 studentNo=2023123456、email=zhangming@university.edu.cn、gradeStage=BACHELOR_3
- 测试数据：请求体分别附加 "studentNo":"9999999999"、"email":"evil@university.edu.cn"、两者同时提交
- 步骤与预期结果（1:1）：
  - 步骤 1. 调用 PUT /api/students/me/resume/basic-info 提交 { "gradeStage": "BACHELOR_4", "studentNo": "9999999999" }
  - 预期 1. 返回 400，message 字符串数组含 property studentNo should not exist；全局 whitelist:true + forbidNonWhitelisted:true 生效，不是静默剥离
  - 步骤 2. 提交 { "gradeStage": "BACHELOR_4", "email": "evil@university.edu.cn" }
  - 预期 2. 返回 400，message 含 property email should not exist
  - 步骤 3. 同时提交 studentNo 与 email 两个非白名单属性，并查询 Student 表
  - 预期 3. 返回 400 且 message 同时含两项非白名单提示；Student 表 studentNo/email/grade_stage 均保持原值，无部分更新

#### TC-I-T17-009｜非法 gradeStage 返回 400；省略 gradeStage 时保留原值（可选更新语义）

- API-ID / 方法路径：`API-3` · `PUT /api/students/me/resume/basic-info`
- 模块 / 维度 / 优先级 / 类型：学生简历/基本信息接口（API-2、API-3、M1-R1） / 输入验证 / P2 / 接口场景
- 追溯：API-3 / AC-4 / TC-F-T17-022
- 前置条件：
  - 1. 以 S_PROFILE 登录，当前 grade_stage=BACHELOR_3
- 测试数据：gradeStage="UNKNOWN"/null/123；空对象 {}；仅 { "phone": "13800006688" }
- 步骤与预期结果（1:1）：
  - 步骤 1. 依次以 gradeStage="UNKNOWN"、null、123 调用 PUT basic-info
  - 预期 1. 3 次均返回 400 及 gradeStage 字段级校验错误，Student 表无任何字段被修改
  - 步骤 2. 调用 PUT basic-info 提交空对象 {}，再提交仅含 phone 的请求体
  - 预期 2. 两次均返回 200 且完整 ResumeView；空对象不修改任何字段，仅 phone 请求只更新 phone
  - 步骤 3. 查询 Student.grade_stage 与 phone
  - 预期 3. grade_stage 始终为 BACHELOR_3，phone=13800006688，证明 gradeStage 省略=不修改

#### TC-I-T17-010｜PUT basic-info 无学生档案 403、未登录 401、非 STUDENT 403；M1-R1 回归只读

- API-ID / 方法路径：`API-3 / M1-R1` · `PUT /api/students/me/resume/basic-info`
- 模块 / 维度 / 优先级 / 类型：学生简历/基本信息接口（API-2、API-3、M1-R1） / 异常场景 / P2 / 接口场景
- 追溯：API-3 / M1-R1 / AC-4 / TC-F-T17-021, TC-F-T17-022
- 前置条件：
  - 1. 准备 T_NO_PROFILE 与 E_AUTH 的 Bearer token；S_PROFILE 的 gradeStage=BACHELOR_3
- 测试数据：{ "gradeStage": "BACHELOR_4" }
- 步骤与预期结果（1:1）：
  - 步骤 1. 不带 token、以 T_NO_PROFILE、以 E_AUTH 分别调用 PUT basic-info
  - 预期 1. 依次返回 401、403（当前账号没有学生简历）、403（角色无权）
  - 步骤 2. 以 E_AUTH 调用 GET /api/students/me/resume（M1-R1）
  - 预期 2. 返回 403；M1-R1 保持 STUDENT 角色限定，不因 T17 响应增量放宽鉴权


### 匹配开关/状态接口（API-4、API-5）

覆盖矩阵：全量场景 5 / 边界场景 2 / 输入验证 1 / 异常场景 1

| 用例ID | 维度 | 优先级 | API-ID | 标题 | T1 对应 |
| --- | --- | --- | --- | --- | --- |
| TC-I-T17-011 | 全量场景 | P1 | API-4 | 未开启态 GET match-status 返回 9 字段完整视图与固定 hint，学年口径按 OP-1 计算 | TC-F-T17-019 |
| TC-I-T17-012 | 全量场景 | P1 | API-4 | API-4 调用即触发惰性兜底且重复调用幂等：仅首次开启与通知，hint 转 null | TC-F-T17-010, TC-F-T17-014 |
| TC-I-T17-013 | 边界场景 | P1 | API-4 | 学年跨自然年边界与 hint 双态：8-31/9-1 切换、毕业年份不符不开启、开启态 hint 一律 null | TC-F-T17-006, TC-F-T17-007, TC-F-T17-011 |
| TC-I-T17-014 | 异常场景 | P2 | API-4 | API-4 无学生档案 404、鉴权 401/403；DECISION-1 非 ACTIVE 或非对企业可见不触发兜底 | TC-F-T17-012 |
| TC-I-T17-015 | 全量场景 | P1 | API-5 | PUT match-enabled true 手动开启返回 MatchEnabledView，隐私档位不变并写审计与重算入队 | TC-F-T17-020 |
| TC-I-T17-016 | 全量场景 | P1 | API-5 | privacyHint 条件返回：仅开启且隐私非对企业可见时出现，关闭或已可见时字段缺省 | TC-F-T17-023 |
| TC-I-T17-017 | 全量场景 | P1 | API-5 | 毕业学年内关闭写 opt-out 标记且查重至多 1 条，后续 match-status 惰性兜底不重开 | TC-F-T17-024 |
| TC-I-T17-018 | 边界场景 | P1 | API-5 | SUG-5 对照：毕业学年前关闭不留 opt-out，进入毕业学年后仍自动开启恰一次；非毕业学年关闭无标记 | TC-F-T17-014, TC-F-T17-024 |
| TC-I-T17-019 | 输入验证 | P2 | API-5 | PUT match-enabled 非法 body（缺失、非布尔、非白名单属性）400，鉴权与无档案错误码正确 | TC-F-T17-024 |

#### TC-I-T17-011｜未开启态 GET match-status 返回 9 字段完整视图与固定 hint，学年口径按 OP-1 计算

- API-ID / 方法路径：`API-4` · `GET /api/students/me/match-status`
- 模块 / 维度 / 优先级 / 类型：匹配开关/状态接口（API-4、API-5） / 全量场景 / P1 / 接口场景
- 追溯：API-4 / AC-5 / TC-F-T17-019
- 前置条件：
  - 1. 测试时钟锁定 2026-09-01 00:00（Asia/Shanghai），Y=2026、targetGraduationYear=2027
  - 2. 造数 S_LOW（ACTIVE + VISIBLE_TO_ENTERPRISE + graduationYear=2029 + matchEnabled=false + gradeStage=BACHELOR_1）
- 测试数据：academicYear=2026；targetGraduationYear=2027；hint="进入毕业学年自动开启，可手动提前开启"
- 步骤与预期结果（1:1）：
  - 步骤 1. 以 S_LOW 的 STUDENT Bearer token 调用 GET /api/students/me/match-status
  - 预期 1. 返回 HTTP 200，响应体含 gradeStage/graduationYear/privacyLevel/matchEnabled/matchAutoEnabled/matchEnabledAt/academicYear/targetGraduationYear/hint 共 9 字段
  - 步骤 2. 逐字段核对 MatchStatusView 的类型与取值
  - 预期 2. gradeStage=BACHELOR_1、graduationYear=2029、privacyLevel=VISIBLE_TO_ENTERPRISE、matchEnabled=false、matchAutoEnabled=false、matchEnabledAt=null、academicYear=2026、targetGraduationYear=2027、hint="进入毕业学年自动开启，可手动提前开启"（单一确定文案，无二选一）

#### TC-I-T17-012｜API-4 调用即触发惰性兜底且重复调用幂等：仅首次开启与通知，hint 转 null

- API-ID / 方法路径：`API-4` · `GET /api/students/me/match-status`
- 模块 / 维度 / 优先级 / 类型：匹配开关/状态接口（API-4、API-5） / 全量场景 / P1 / 接口场景
- 追溯：API-4 / AC-3 / TC-F-T17-010, TC-F-T17-014
- 前置条件：
  - 1. 时钟锁定 2026-09-01 00:00（Asia/Shanghai），目标毕业年份=2027
  - 2. 造数 S_GRAD_LAZY（ACTIVE + VISIBLE_TO_ENTERPRISE + graduationYear=2027 + matchEnabled=false），测试前 notifications 无 eventKey=t17.graduation_auto_enable:2027 记录
- 测试数据：eventKey=t17.graduation_auto_enable:2027；连续调用 GET match-status 3 次
- 步骤与预期结果（1:1）：
  - 步骤 1. 第 1 次调用 GET /api/students/me/match-status，记录响应与 notifications/auditLog
  - 预期 1. 首次调用即完成惰性兜底返回 200：matchEnabled=true、matchAutoEnabled=true、matchEnabledAt 为 ISO-8601 UTC 字符串、hint=null；产生站内 IN_APP SENT 1 条 + 邮件事件 1 条，共用 metadata.eventKey=t17.graduation_auto_enable:2027
  - 步骤 2. 第 2、3 次连续调用 GET /api/students/me/match-status
  - 预期 2. 第 2、3 次返回 200 且 matchEnabled/matchAutoEnabled/matchEnabledAt/hint 与首次一致，hint 保持 null
  - 步骤 3. 查询 notifications、auditLog 与 Student 行字段
  - 预期 3. 事务内先按 userId + metadata.eventKey 查重再 CAS，通知总数恒为 1、auditLog(student.match.auto_enable) result='SUCCESS' 仅 1 条，无重复开启或重复通知

#### TC-I-T17-013｜学年跨自然年边界与 hint 双态：8-31/9-1 切换、毕业年份不符不开启、开启态 hint 一律 null

- API-ID / 方法路径：`API-4` · `GET /api/students/me/match-status`
- 模块 / 维度 / 优先级 / 类型：匹配开关/状态接口（API-4、API-5） / 边界场景 / P1 / 接口场景
- 追溯：API-4 / AC-3, AC-5 / TC-F-T17-006, TC-F-T17-007, TC-F-T17-011
- 前置条件：
  - 1. 造数 S_2026（graduationYear=2026）、S_2027（graduationYear=2027），均 ACTIVE + VISIBLE_TO_ENTERPRISE + matchEnabled=false
  - 2. 可注入时钟 2026-08-31 23:59 与 2026-09-01 00:00（Asia/Shanghai）
- 测试数据：T1=2026-08-31（Y=2025,target=2026）；T2=2026-09-01（Y=2026,target=2027）
- 步骤与预期结果（1:1）：
  - 步骤 1. 注入 T1，分别对 S_2026 与 S_2027 调用 GET /api/students/me/match-status
  - 预期 1. academicYear=2025、targetGraduationYear=2026；S_2026 自动开启（matchEnabled=true、hint=null），S_2027 不开启（matchEnabled=false、hint="进入毕业学年自动开启，可手动提前开启"）
  - 步骤 2. 注入 T2，分别对 S_2026 与 S_2027 调用 GET /api/students/me/match-status
  - 预期 2. academicYear=2026、targetGraduationYear=2027；S_2027 自动开启并 hint=null；S_2026 保持 matchEnabled=true、不因学年切换被静默关闭、不新增通知，跨学年 eventKey 换键隔离
  - 步骤 3. 对已自动开启的 S_2027 再次调用 GET match-status，核对 hint
  - 预期 3. 自动开启态与手动开启态的 hint 一律为 null（契约 v1.1 收敛口径，无二选一文案）

#### TC-I-T17-014｜API-4 无学生档案 404、鉴权 401/403；DECISION-1 非 ACTIVE 或非对企业可见不触发兜底

- API-ID / 方法路径：`API-4` · `GET /api/students/me/match-status`
- 模块 / 维度 / 优先级 / 类型：匹配开关/状态接口（API-4、API-5） / 异常场景 / P2 / 接口场景
- 追溯：API-4 / AC-3, AC-5 / TC-F-T17-012
- 前置条件：
  - 1. 时钟 2026-09-01（target=2027）
  - 2. 造数 S_PRIV_GRAD（ACTIVE + ADMIN_ONLY + graduationYear=2027）、S_INACTIVE（DISABLED + VISIBLE_TO_ENTERPRISE + graduationYear=2027，AccountStatus 合法枚举 PENDING_REVIEW/ACTIVE/REJECTED/DISABLED）与 T_NO_PROFILE
- 测试数据：404 message="学生档案不存在，请先完善学生认证资料"
- 步骤与预期结果（1:1）：
  - 步骤 1. 不带 token、以 T_NO_PROFILE、以 E_AUTH 分别调用 GET /api/students/me/match-status
  - 预期 1. 依次返回 401、404（学生档案不存在，请先完善学生认证资料）、403
  - 步骤 2. 以 S_PRIV_GRAD 与 S_INACTIVE 分别调用 GET /api/students/me/match-status
  - 预期 2. 两次均返回 200 且 matchEnabled=false、matchAutoEnabled=false；惰性兜底按资格单一事实源跳过
  - 步骤 3. 查询两名学生开关与 notifications（eventKey=t17.graduation_auto_enable:2027）
  - 预期 3. 两学生 match_enabled 保持 false、无自动开启站内/邮件通知、无 eventKey 账本写入（DECISION-1）

#### TC-I-T17-015｜PUT match-enabled true 手动开启返回 MatchEnabledView，隐私档位不变并写审计与重算入队

- API-ID / 方法路径：`API-5` · `PUT /api/students/me/match-enabled`
- 模块 / 维度 / 优先级 / 类型：匹配开关/状态接口（API-4、API-5） / 全量场景 / P1 / 接口场景
- 追溯：API-5 / AC-4 / TC-F-T17-020
- 前置条件：
  - 1. 造数 S_MANUAL（ACTIVE + VISIBLE_TO_ENTERPRISE + graduationYear=2029 + matchEnabled=false）
- 测试数据：{ "matchEnabled": true }
- 步骤与预期结果（1:1）：
  - 步骤 1. 携带 STUDENT Bearer token 调用 PUT /api/students/me/match-enabled 提交请求体
  - 预期 1. 返回 200 {matchEnabled:true, matchAutoEnabled:false, matchEnabledAt:<ISO-8601 UTC>}，因 privacyLevel=VISIBLE_TO_ENTERPRISE，privacyHint 字段缺省
  - 步骤 2. 核对响应字段与 privacyHint 是否缺省，并调用 GET /api/students/me/match-status
  - 预期 2. GET match-status 回显 matchEnabled=true、matchAutoEnabled=false、hint=null；privacyLevel 仍为 VISIBLE_TO_ENTERPRISE
  - 步骤 3. 查询 Student 表、auditLog 与匹配重算队列任务
  - 预期 3. Student.match_enabled=true、match_auto_enabled=false、match_enabled_at 非空；auditLog(student.match.manual_enable) result='SUCCESS'；匹配重算以稳定 jobId 入队

#### TC-I-T17-016｜privacyHint 条件返回：仅开启且隐私非对企业可见时出现，关闭或已可见时字段缺省

- API-ID / 方法路径：`API-5` · `PUT /api/students/me/match-enabled`
- 模块 / 维度 / 优先级 / 类型：匹配开关/状态接口（API-4、API-5） / 全量场景 / P1 / 接口场景
- 追溯：API-5 / AC-4 / TC-F-T17-023
- 前置条件：
  - 1. 造数 S_ADMIN（ACTIVE + ADMIN_ONLY + matchEnabled=false）与 S_PRIVATE（ACTIVE + PRIVATE + matchEnabled=false）
  - 2. 既有 S_MANUAL（ACTIVE + VISIBLE_TO_ENTERPRISE + matchEnabled=true）
- 测试数据：privacyLevel ∈ {ADMIN_ONLY, PRIVATE, VISIBLE_TO_ENTERPRISE}；matchEnabled ∈ {true, false}
- 步骤与预期结果（1:1）：
  - 步骤 1. 对 S_ADMIN 与 S_PRIVATE 分别调用 PUT match-enabled { "matchEnabled": true }
  - 预期 1. 两次均返回 200 且 privacyHint 为非空引导文案（S_ADMIN 如「当前隐私档位为「仅就业办可见」，参与企业双向匹配需切换为「对企业可见」」；S_PRIVATE 如「当前隐私档位为「仅自己可见」，参与企业双向匹配需切换为「对企业可见」」），同时 privacyLevel 仍为 ADMIN_ONLY / PRIVATE
  - 步骤 2. 对 S_MANUAL 调用 PUT match-enabled { "matchEnabled": false }，再调用 PUT match-enabled { "matchEnabled": true }
  - 预期 2. 关闭响应与随后开启响应均不含 privacyHint 字段（字段缺省而非 null），且 privacyLevel 保持 VISIBLE_TO_ENTERPRISE
  - 步骤 3. 调用 GET /api/students/me/privacy 核对隐私档位未被本接口改动
  - 预期 3. 隐私档位自始至终未由 PUT match-enabled 代改（OP-2 开关与隐私独立）

#### TC-I-T17-017｜毕业学年内关闭写 opt-out 标记且查重至多 1 条，后续 match-status 惰性兜底不重开

- API-ID / 方法路径：`API-5` · `PUT /api/students/me/match-enabled`
- 模块 / 维度 / 优先级 / 类型：匹配开关/状态接口（API-4、API-5） / 全量场景 / P1 / 接口场景
- 追溯：API-5 / AC-3, AC-4 / TC-F-T17-024
- 前置条件：
  - 1. 时钟锁定 2026-09-01 00:00（Asia/Shanghai，targetGraduationYear=2027）
  - 2. 造数 S_REVOKE（ACTIVE + VISIBLE_TO_ENTERPRISE + graduationYear=2027 + matchEnabled=true + matchAutoEnabled=true）
- 测试数据：eventKey=t17.graduation_auto_enable:2027；trigger='MANUAL_DISABLE_OPT_OUT'
- 步骤与预期结果（1:1）：
  - 步骤 1. 调用 PUT /api/students/me/match-enabled { "matchEnabled": false }，查询 notifications 与 auditLog
  - 预期 1. 返回 200 {matchEnabled:false, matchAutoEnabled:false, matchEnabledAt:<时间或null>}；写入 1 条 IN_APP SENT 的 opt-out 标记通知（metadata.eventKey=t17.graduation_auto_enable:2027、trigger='MANUAL_DISABLE_OPT_OUT'）与 auditLog(student.match.manual_disable)
  - 步骤 2. 毕业学年内连续 3 轮调用 PUT match-enabled true/false，再次关闭并重复调用 PUT false
  - 预期 2. 反复开关与重复关闭均返回 200，按 userId + metadata.eventKey + trigger 查重，opt-out 标记通知至多 1 条，不产生多条用户可见通知（SUG-6）
  - 步骤 3. 次日调用 GET /api/students/me/match-status 触发惰性兜底，并触发定时扫描
  - 预期 3. GET match-status 与定时扫描均命中同 eventKey 的 opt-out 标记返回 ALREADY_DECIDED，matchEnabled 保持 false、不重开、不新增自动开启通知
  - 步骤 4. 汇总核对通知表、开关状态与 auditLog
  - 预期 4. 通知总数与标记条数符合每学年至多 1 条；旧 match_results 经队列清理，企业侧不再可见

#### TC-I-T17-018｜SUG-5 对照：毕业学年前关闭不留 opt-out，进入毕业学年后仍自动开启恰一次；非毕业学年关闭无标记

- API-ID / 方法路径：`API-5` · `PUT /api/students/me/match-enabled`
- 模块 / 维度 / 优先级 / 类型：匹配开关/状态接口（API-4、API-5） / 边界场景 / P1 / 接口场景
- 追溯：API-5 / AC-3 / TC-F-T17-014, TC-F-T17-024
- 前置条件：
  - 1. 造数 S_PRE_CLOSE（ACTIVE + VISIBLE_TO_ENTERPRISE + graduationYear=2027 + matchEnabled=false）与 S_LOW_CLOSE（同条件但 graduationYear=2029）
  - 2. 可注入时钟 2026-08-15 与 2026-09-01（Asia/Shanghai，OP-1：Y = month>=9 ? year : year-1，targetGraduationYear=Y+1）
- 测试数据：2026-08-15 target=2026（≠2027，毕业学年前）；2026-09-01 target=2027（==2027，进入毕业学年）；eventKey=t17.graduation_auto_enable:2027
- 步骤与预期结果（1:1）：
  - 步骤 1. 注入 2026-08-15，对 S_PRE_CLOSE 调用 PUT match-enabled true 后再调用 false，查询 opt-out 标记通知
  - 预期 1. 两次 PUT 均 200；2026-08-15 的 target=2026 ≠ graduationYear=2027，关闭发生于毕业学年前，不写 trigger='MANUAL_DISABLE_OPT_OUT' 标记通知
  - 步骤 2. 注入 2026-09-01，调用 GET /api/students/me/match-status 触发 S_PRE_CLOSE 惰性兜底，核对开关与通知
  - 预期 2. 2026-09-01 的 target=2027 == graduationYear=2027，S_PRE_CLOSE 自动开启恰一次（matchEnabled=true、matchAutoEnabled=true），站内通知恰 1 条（+ 邮件事件 1 条），共用 eventKey=t17.graduation_auto_enable:2027（与 T1 v0.3 TC-F-T17-014/024 对照口径一致）
  - 步骤 3. 在 2026-09-01 对 S_LOW_CLOSE（graduationYear=2029）调用 PUT match-enabled true 后再调用 false，核对标记通知
  - 预期 3. S_LOW_CLOSE（graduationYear=2029 ≠ target=2027）非毕业学年关闭同样不留 opt-out 标记；仅按 graduationYear==targetGraduationYear 判定，无跨学年串扰

#### TC-I-T17-019｜PUT match-enabled 非法 body（缺失、非布尔、非白名单属性）400，鉴权与无档案错误码正确

- API-ID / 方法路径：`API-5` · `PUT /api/students/me/match-enabled`
- 模块 / 维度 / 优先级 / 类型：匹配开关/状态接口（API-4、API-5） / 输入验证 / P2 / 接口场景
- 追溯：API-5 / AC-3, AC-4 / TC-F-T17-024
- 前置条件：
  - 1. 准备 S_PROFILE、T_NO_PROFILE、E_AUTH 的 Bearer token
- 测试数据：{}、{matchEnabled:"true"}、{matchEnabled:1}、{matchEnabled:null}、{matchEnabled:true,privacyLevel:"PRIVATE"}
- 步骤与预期结果（1:1）：
  - 步骤 1. 不带 token、以 T_NO_PROFILE、以 E_AUTH 分别调用 PUT match-enabled { "matchEnabled": true }
  - 预期 1. 依次返回 401、404（学生档案不存在，请先完善学生认证资料）、403
  - 步骤 2. 以 S_PROFILE 依次提交上述 5 种非法请求体
  - 预期 2. 5 种请求均返回 400 且 message 为字段级错误数组（非白名单 privacyLevel 返回 property privacyLevel should not exist）
  - 步骤 3. 查询 S_PROFILE 的 match_enabled 与 privacy_level
  - 预期 3. 开关与隐私档位均保持原值，无部分更新


### 学生端匹配结果/双态 DTO（API-6、API-7）

覆盖矩阵：全量场景 5 / 边界场景 1 / 输入验证 0 / 异常场景 2

| 用例ID | 维度 | 优先级 | API-ID | 标题 | T1 对应 |
| --- | --- | --- | --- | --- | --- |
| TC-I-T17-020 | 全量场景 | P1 | API-6 | 未开启态双态 DTO：4 个匹配字段全 null + 顶层 matchEnabled:false/hint，仅 PUBLISHED 未过期岗位且不读 match_results | TC-F-T17-019 |
| TC-I-T17-021 | 边界场景 | P1 | API-6 | 未开启态 MATCH 排序降级为发布时间降序，TIME/SALARY 排序、筛选参数与分页保持 M1 口径 | TC-F-T17-019 |
| TC-I-T17-022 | 全量场景 | P1 | API-6 | 开启态 GET match/me/jobs 返回真实匹配分与 hint:null，经 API-5 开启后即时从双态切回 M1 结构 | TC-F-T17-020 |
| TC-I-T17-023 | 异常场景 | P2 | API-6 | API-6 空列表与分页越界仍返回正确顶层双态字段，鉴权/无档案返回 401/403/404 | TC-F-T17-019 |
| TC-I-T17-024 | 全量场景 | P1 | API-7 | 未开启态 GET match/me/jobs/:jobId 一律返回 404 且不查 match_results | TC-F-T17-019 |
| TC-I-T17-025 | 全量场景 | P1 | API-7 | 开启态 GET match/me/jobs/:jobId 返回原 M1 MatchDetailResponse，student 字段为 null | TC-F-T17-020 |
| TC-I-T17-026 | 异常场景 | P2 | API-7 | 开启态无匹配结果/岗位不在招/非法 jobId 返回 404/400，未登录 401、角色不符 403 | TC-F-T17-019, TC-F-T17-020 |
| TC-I-T17-036 | 全量场景 | P1 | API-6 | B-1 惰性兜底入口：毕业学年未开启态首次列表查询触发 CAS 自动开启并即时按开启态返回，重复查询不重复通知 | TC-F-T17-014, TC-F-T17-019, TC-F-T17-024 |

#### TC-I-T17-020｜未开启态双态 DTO：4 个匹配字段全 null + 顶层 matchEnabled:false/hint，仅 PUBLISHED 未过期岗位且不读 match_results

- API-ID / 方法路径：`API-6` · `GET /api/match/me/jobs`
- 模块 / 维度 / 优先级 / 类型：学生端匹配结果/双态 DTO（API-6、API-7） / 全量场景 / P1 / 接口场景
- 追溯：API-6 / AC-5 / TC-F-T17-019
- 前置条件：
  - 1. 造数 S_LOW_B（ACTIVE + VISIBLE_TO_ENTERPRISE + graduationYear=2029 + matchEnabled=false；锁时钟 2026-09-01 Asia/Shanghai，target=2027≠2029，属非毕业学年）
  - 2. 库中同时存在 PUBLISHED 未过期岗位 J_PUB、DRAFT 岗位 J_DRAFT、已过 deadline 岗位 J_EXPIRED；match_results 存有 S_LOW_B 的历史分数
  - 3. B-1 联动：GET /api/match/me/jobs 入口会触发 ensureAutoEnabledForUser，但 S_LOW_B 非毕业学年，兜底不翻转开关，未开启态 DTO 断言稳定
- 测试数据：默认 sort=MATCH, page=1, pageSize=10；hint="进入毕业学年自动开启，可手动提前开启"
- 步骤与预期结果（1:1）：
  - 步骤 1. 不先调用 match-status，直接以 S_LOW_B 调用 GET /api/match/me/jobs（默认参数）
  - 预期 1. 返回 HTTP 200（未开启不报错），顶层含 total/page/pageSize/matchEnabled:false/hint:"进入毕业学年自动开启，可手动提前开启"/items；列表入口 B-1 兜底执行后因非毕业学年不写 CAS、不新增通知
  - 步骤 2. 逐字段核对顶层与 items[]，并比对库内岗位状态
  - 预期 2. 每个 item 的 matchId/matchScore/reason/computedAt 均为 null，job 块（MatchedJobBrief）结构与 M1 不变；列表仅含 J_PUB，不含 J_DRAFT 与 J_EXPIRED（复用 publishedJobWhere）
  - 步骤 3. 检查 match_results 读取、B-1 兜底是否未翻转开关与接口日志
  - 预期 3. 未读、未计 match_results，历史分数不出现在响应中；total 与 publishedJobWhere 匹配的岗位总数一致；B-1 惰性兜底不产生自动开启通知

#### TC-I-T17-021｜未开启态 MATCH 排序降级为发布时间降序，TIME/SALARY 排序、筛选参数与分页保持 M1 口径

- API-ID / 方法路径：`API-6` · `GET /api/match/me/jobs`
- 模块 / 维度 / 优先级 / 类型：学生端匹配结果/双态 DTO（API-6、API-7） / 边界场景 / P1 / 接口场景
- 追溯：API-6 / AC-5 / TC-F-T17-019
- 前置条件：
  - 1. 沿用 S_LOW_B 与多条不同 publishedAt/deadline/salaryMin/city 的 PUBLISHED 岗位
- 测试数据：sort=MATCH|TIME|SALARY；page=1,pageSize=2；city/educationRequirement/employmentType/salaryMin 筛选；pageSize=50 与 pageSize=51
- 步骤与预期结果（1:1）：
  - 步骤 1. 以 sort=MATCH 调用 GET /api/match/me/jobs，核对返回顺序
  - 预期 1. MATCH 降级为 publishedAt desc, createdAt desc，与库中发布时间降序一致；所有 item 4 字段仍全 null、顶层 matchEnabled:false 与固定 hint 不变
  - 步骤 2. 分别以 sort=TIME、sort=SALARY 及 city/educationRequirement/employmentType/salaryMin/direction/sourceType 组合筛选调用
  - 预期 2. TIME/SALARY 排序口径同 M1，筛选条件逐项生效，未开启态不因筛选改变双态 DTO
  - 步骤 3. 以 page=1&pageSize=2、page=2&pageSize=2 与 pageSize=50、pageSize=51 分别调用
  - 预期 3. page/pageSize/total 与 M1 一致（page>=1，pageSize 1~50 默认 10）；pageSize=51 返回 400，message 含「每页条数不能超过 50」（`match-query.dto.ts:57 @Max(50)`，与契约通用约定一致）；分页 items 数量不超过 pageSize

#### TC-I-T17-022｜开启态 GET match/me/jobs 返回真实匹配分与 hint:null，经 API-5 开启后即时从双态切回 M1 结构

- API-ID / 方法路径：`API-6` · `GET /api/match/me/jobs`
- 模块 / 维度 / 优先级 / 类型：学生端匹配结果/双态 DTO（API-6、API-7） / 全量场景 / P1 / 接口场景
- 追溯：API-6 / AC-5 / TC-F-T17-020
- 前置条件：
  - 1. 沿用 S_LOW_B（matchEnabled=false）与 PUBLISHED 岗位，队列重算可用
- 测试数据：API-5 {matchEnabled:true} → API-6 sort=MATCH
- 步骤与预期结果（1:1）：
  - 步骤 1. 以 S_LOW_B 调用 PUT /api/students/me/match-enabled { "matchEnabled": true } 并等待重算入队完成
  - 预期 1. PUT 返回 200 且 matchEnabled=true
  - 步骤 2. 调用 GET /api/match/me/jobs?sort=MATCH，核对顶层与 items[]
  - 预期 2. 返回 200，顶层 matchEnabled:true、hint:null；items[].matchScore 为 0-100 数值，matchId/reason/computedAt 非空，按 matchScore 降序（同 M1 结构）
  - 步骤 3. 以 sort=TIME 再次调用，核对 hint 与匹配分
  - 预期 3. sort=TIME 时按发布时间排序但匹配分与 hint:null 口径不变，前端提示条消失、恢复匹配度展示

#### TC-I-T17-023｜API-6 空列表与分页越界仍返回正确顶层双态字段，鉴权/无档案返回 401/403/404

- API-ID / 方法路径：`API-6` · `GET /api/match/me/jobs`
- 模块 / 维度 / 优先级 / 类型：学生端匹配结果/双态 DTO（API-6、API-7） / 异常场景 / P2 / 接口场景
- 追溯：API-6 / AC-5 / TC-F-T17-019
- 前置条件：
  - 1. S_LOW_B（未开启）、T_NO_PROFILE、E_AUTH；环境中无满足筛选条件的 PUBLISHED 岗位
- 测试数据：city=不存在的城市；page=9999&pageSize=50
- 步骤与预期结果（1:1）：
  - 步骤 1. 不带 token、以 T_NO_PROFILE、以 E_AUTH 分别调用 GET /api/match/me/jobs
  - 预期 1. 依次返回 401、404（学生档案不存在，请先完善学生认证资料）、403
  - 步骤 2. 以 S_LOW_B 调用带无匹配筛选条件的 GET /api/match/me/jobs
  - 预期 2. 返回 200，total=0、items=[]，顶层 matchEnabled=false 与固定 hint 仍完整返回
  - 步骤 3. 以 S_LOW_B 调用 page=9999 的越界分页请求
  - 预期 3. 返回 200，items=[]、total 为实际总数、page=9999；不出现 500 或空指针

#### TC-I-T17-024｜未开启态 GET match/me/jobs/:jobId 一律返回 404 且不查 match_results

- API-ID / 方法路径：`API-7` · `GET /api/match/me/jobs/{jobId}`
- 模块 / 维度 / 优先级 / 类型：学生端匹配结果/双态 DTO（API-6、API-7） / 全量场景 / P1 / 接口场景
- 追溯：API-7 / AC-5 / TC-F-T17-019
- 前置条件：
  - 1. S_LOW_B（matchEnabled=false），库中 match_results 存在 S_LOW_B 与在招岗位 J_PUB 的历史明细
  - 2. 另有在招岗位 J_PUB_2 与过期岗位 J_EXPIRED
- 测试数据：jobId=J_PUB / J_PUB_2 / J_EXPIRED；404 message="匹配未开启，暂不提供匹配分析"
- 步骤与预期结果（1:1）：
  - 步骤 1. 以 S_LOW_B 调用 GET /api/match/me/jobs/{J_PUB}
  - 预期 1. 返回 404 {statusCode:404, message:"匹配未开启，暂不提供匹配分析", error:"Not Found"}，不返回历史分数或维度明细
  - 步骤 2. 分别以 J_PUB_2 与 J_EXPIRED 调用同一接口
  - 预期 2. 两次同样返回 404 且错误文案一致，不因岗位状态泄露历史匹配存在性
  - 步骤 3. 检查服务端日志与 match_results 查询记录
  - 预期 3. 未查询 match_results（短路于 matchEnabled=false 判定），无未捕获异常

#### TC-I-T17-025｜开启态 GET match/me/jobs/:jobId 返回原 M1 MatchDetailResponse，student 字段为 null

- API-ID / 方法路径：`API-7` · `GET /api/match/me/jobs/{jobId}`
- 模块 / 维度 / 优先级 / 类型：学生端匹配结果/双态 DTO（API-6、API-7） / 全量场景 / P1 / 接口场景
- 追溯：API-7 / AC-5 / TC-F-T17-020
- 前置条件：
  - 1. S_LOW_B 已通过 API-5 开启匹配并完成重算；存在 PUBLISHED 岗位 J_PUB
- 测试数据：jobId=J_PUB；dimensions 6 键：skill/educationMajor/location/salary/directionSemantic/experienceSemantic
- 步骤与预期结果（1:1）：
  - 步骤 1. 调用 PUT /api/students/me/match-enabled { "matchEnabled": true } 并等待重算完成
  - 预期 1. PUT 返回 200
  - 步骤 2. 以 S_LOW_B 调用 GET /api/match/me/jobs/{J_PUB}
  - 预期 2. 返回 200，含 matchId/matchScore/reason/computedAt/algorithmVersion/dimensions(6 键)/weights/semantic/job/student，结构与 M1 P14 一致
  - 步骤 3. 核对响应字段结构与学生视角脱敏
  - 预期 3. student 为 null（学生视角不暴露其他学生信息），dimensions 每键含 score/summary/matched/missing/cosine/source

#### TC-I-T17-026｜开启态无匹配结果/岗位不在招/非法 jobId 返回 404/400，未登录 401、角色不符 403

- API-ID / 方法路径：`API-7` · `GET /api/match/me/jobs/{jobId}`
- 模块 / 维度 / 优先级 / 类型：学生端匹配结果/双态 DTO（API-6、API-7） / 异常场景 / P2 / 接口场景
- 追溯：API-7 / AC-5 / TC-F-T17-019, TC-F-T17-020（D-04 契约 v1.2 补记）
- 前置条件：
  - 1. 已开启匹配的 S_ON；未登录态与 E_AUTH token；不存在 jobId 与非法字符串 "not-a-uuid"
- 测试数据：jobId=<不存在UUID> / not-a-uuid / 无匹配结果的 PUBLISHED 岗位 / 过期岗位
- 步骤与预期结果（1:1）：
  - 步骤 1. 不带 token、以 E_AUTH 分别调用 GET /api/match/me/jobs/{J_PUB}
  - 预期 1. 依次返回 401 与 403
  - 步骤 2. 以 S_ON 分别调用不存在 UUID、非法字符串、无匹配结果与过期岗位
  - 预期 2. 不存在 UUID、无匹配结果与过期岗位 3 类请求均返回 404 且为 Nest 默认错误格式 {statusCode:404, message, error:"Not Found"}；非法字符串 "not-a-uuid" 返回 400 且 message 数组含「岗位 ID 格式不正确」（M1 既有 MatchJobIdParamDto @IsUUID 口径，API 契约 v1.2 D-04 补记）；无 500 或堆栈泄露

#### TC-I-T17-036｜B-1 惰性兜底入口：毕业学年未开启态首次列表查询触发 CAS 自动开启并即时按开启态返回，重复查询不重复通知

- API-ID / 方法路径：`API-6` · `GET /api/match/me/jobs`
- 模块 / 维度 / 优先级 / 类型：学生端匹配结果/双态 DTO（API-6、API-7） / 全量场景 / P1 / 接口场景
- 追溯：API-6 / AC-3, AC-5 / TC-F-T17-014, TC-F-T17-019, TC-F-T17-024
- 前置条件：
  - 1. 时钟锁定 2026-09-01 00:00（Asia/Shanghai，targetGraduationYear=2027）
  - 2. 造数 S_GRAD_LIST（ACTIVE + VISIBLE_TO_ENTERPRISE + graduationYear=2027 + matchEnabled=false），测试前 notifications 无 eventKey=t17.graduation_auto_enable:2027 记录，且未调用 API-4 / approveStudent
  - 3. 库中存在 PUBLISHED 未过期岗位与 match_results 记录，队列重算可用
- 测试数据：eventKey=t17.graduation_auto_enable:2027；GET /api/match/me/jobs?sort=MATCH
- 步骤与预期结果（1:1）：
  - 步骤 1. 不先调用 GET /api/students/me/match-status，直接以 S_GRAD_LIST 首次调用 GET /api/match/me/jobs（默认参数）
  - 预期 1. 首次调用返回 200 而非未开启态 DTO：列表入口 B-1 惰性兜底执行 CAS 自动开启恰一次（matchEnabled=true、matchAutoEnabled=true、matchEnabledAt 非空），顶层 hint:null 且 4 个匹配字段不再全 null；站内通知恰 1 条 + 邮件事件 1 条，共用 eventKey=t17.graduation_auto_enable:2027，无 WARN 阻断查询
  - 步骤 2. 等待重算入队完成后再次调用同一接口，并调用 GET /api/students/me/match-status 核对开关与通知
  - 预期 2. 第二次调用与 API-4 均返回开启态（hint:null），重算完成后 items[].matchScore 为 0-100 数值、matchId/reason/computedAt 非空，按 matchScore 降序；站内通知仍恰 1 条，不重复开启
  - 步骤 3. 第三次调用 GET /api/match/me/jobs，核对 notifications 中 eventKey 记录数与 matchEnabledAt
  - 预期 3. 第三次调用不新增通知、不修改 matchEnabledAt（eventKey + CAS 幂等）；与 TC-I-T17-020 非毕业学年样本形成对照，证明兜底严格按毕业学年资格判定


### 企业端资格过滤/推荐列表（API-8、API-9）

覆盖矩阵：全量场景 3 / 边界场景 1 / 输入验证 0 / 异常场景 3

| 用例ID | 维度 | 优先级 | API-ID | 标题 | T1 对应 |
| --- | --- | --- | --- | --- | --- |
| TC-I-T17-027 | 全量场景 | P1 | API-8 | API-8 三条件资格过滤：仅 ACTIVE + VISIBLE_TO_ENTERPRISE + matchEnabled=true 出现在 items 与 total | TC-F-T17-009, TC-F-T17-016, TC-F-T17-017, TC-F-T17-018 |
| TC-I-T17-028 | 全量场景 | P1 | API-8 | API-5 开启/关闭开关后企业列表实时增删，隐私切回对企业可见且开关已开时也出现 | TC-F-T17-023, TC-F-T17-024, TC-F-T17-025 |
| TC-I-T17-029 | 边界场景 | P2 | API-8 | API-8 sort/分页/major/degree/city 筛选与空结果口径（total/page/pageSize 一致） | TC-F-T17-016, TC-F-T17-018 |
| TC-I-T17-030 | 异常场景 | P2 | API-8 | API-8 未发布/过期岗位 400，非本企业或不存在岗位 404，未登录 401、非 ENTERPRISE 403 | TC-F-T17-016 |
| TC-I-T17-031 | 全量场景 | P1 | API-9 | API-9 合规学生明细返回 200 MatchDetailResponse 且含 student 简要信息 | TC-F-T17-017, TC-F-T17-018 |
| TC-I-T17-032 | 异常场景 | P1 | API-9 | API-9 不合规三类学生与不存在学生返回同一 404，不泄露存在性（RISK-2） | TC-F-T17-018 |
| TC-I-T17-033 | 异常场景 | P2 | API-9 | API-9 非本企业岗位、非法 UUID 404；未登录 401、非 ENTERPRISE 403 | TC-F-T17-018 |

#### TC-I-T17-027｜API-8 三条件资格过滤：仅 ACTIVE + VISIBLE_TO_ENTERPRISE + matchEnabled=true 出现在 items 与 total

- API-ID / 方法路径：`API-8` · `GET /api/match/jobs/{jobId}/students`
- 模块 / 维度 / 优先级 / 类型：企业端资格过滤/推荐列表（API-8、API-9） / 全量场景 / P1 / 接口场景
- 追溯：API-8 / AC-2 / TC-F-T17-009, TC-F-T17-016, TC-F-T17-017, TC-F-T17-018
- 前置条件：
  - 1. 造数 5 类学生并关联岗位 J_PUB（所属企业 E_AUTH）：S_OK（ACTIVE+VISIBLE+true）、S_LOW（ACTIVE+VISIBLE+false）、S_PRIV（ACTIVE+ADMIN_ONLY+true）、S_FULL（ACTIVE+PRIVATE+true）、S_INACTIVE（非 ACTIVE+VISIBLE+true）
  - 2. 5 人均存在 M1 时期 match_results 记录
- 测试数据：jobId=J_PUB；sort=MATCH, page=1, pageSize=10
- 步骤与预期结果（1:1）：
  - 步骤 1. 以 E_AUTH 调用 GET /api/match/jobs/{J_PUB}/students
  - 预期 1. 返回 200
  - 步骤 2. 核对 items[].student.studentId 集合与 total
  - 预期 2. items 仅含 S_OK，total=1；S_LOW/S_PRIV/S_FULL/S_INACTIVE 均不出现在列表与 total 中（资格单一事实源三条件同时满足）
  - 步骤 3. 核对响应结构是否保持 M1 MatchedStudentList
  - 预期 3. 响应结构与 M1 一致（total/page/pageSize + items[].matchId/matchScore/reason/computedAt/student），无新增或删减字段

#### TC-I-T17-028｜API-5 开启/关闭开关后企业列表实时增删，隐私切回对企业可见且开关已开时也出现

- API-ID / 方法路径：`API-8` · `GET /api/match/jobs/{jobId}/students`
- 模块 / 维度 / 优先级 / 类型：企业端资格过滤/推荐列表（API-8、API-9） / 全量场景 / P1 / 接口场景
- 追溯：API-8 / AC-2, AC-4 / TC-F-T17-023, TC-F-T17-024, TC-F-T17-025
- 前置条件：
  - 1. E_AUTH 拥有岗位 J_PUB；S_SWITCH（ACTIVE + ADMIN_ONLY + matchEnabled=false）关联 J_PUB
- 测试数据：PUT match-enabled true/false；PUT /api/students/me/privacy {privacyLevel:"VISIBLE_TO_ENTERPRISE"}
- 步骤与预期结果（1:1）：
  - 步骤 1. 以 E_AUTH 调用 GET /api/match/jobs/{J_PUB}/students 记录基线
  - 预期 1. 基线不含 S_SWITCH
  - 步骤 2. 以 S_SWITCH 调用 PUT /api/students/me/match-enabled { "matchEnabled": true }，等待重算后刷新企业列表
  - 预期 2. 隐私仍为 ADMIN_ONLY，因三条件未全满足，企业列表仍不含 S_SWITCH，响应附 privacyHint
  - 步骤 3. 以 S_SWITCH 调用 PUT /api/students/me/privacy { "privacyLevel": "VISIBLE_TO_ENTERPRISE" }，再次刷新企业列表
  - 预期 3. 隐私变为 VISIBLE_TO_ENTERPRISE 且 matchEnabled=true，实时重算后 S_SWITCH 出现且 total 加 1
  - 步骤 4. 以 S_SWITCH 调用 PUT /api/students/me/match-enabled { "matchEnabled": false }，再次刷新企业列表
  - 预期 4. 关闭后 S_SWITCH 从列表移除且 total 恢复，旧 match_results 不越权展示

#### TC-I-T17-029｜API-8 sort/分页/major/degree/city 筛选与空结果口径（total/page/pageSize 一致）

- API-ID / 方法路径：`API-8` · `GET /api/match/jobs/{jobId}/students`
- 模块 / 维度 / 优先级 / 类型：企业端资格过滤/推荐列表（API-8、API-9） / 边界场景 / P2 / 接口场景
- 追溯：API-8 / AC-2 / TC-F-T17-016, TC-F-T17-018
- 前置条件：
  - 1. E_AUTH 岗位 J_PUB 下存在多名三条件合规学生（不同 major/degree/city/score）
- 测试数据：sort=MATCH|TIME；page=1&pageSize=2；major/degree=BACHELOR/city 筛选；无结果筛选条件
- 步骤与预期结果（1:1）：
  - 步骤 1. 以 sort=MATCH 与 sort=TIME 分别调用 API-8，核对顺序
  - 预期 1. 返回 200，MATCH 按 matchScore 降序、TIME 按更新时间/发布时间降序（同 M1），且全部 item 均满足三条件资格
  - 步骤 2. 以 page=1&pageSize=2、page=2&pageSize=2 及 major/degree/city 筛选分别调用
  - 预期 2. total 为筛选后合规学生总数，page/pageSize 与入参一致，items 数量不超过 pageSize 且无重复
  - 步骤 3. 以不存在的 major 调用 API-8
  - 预期 3. 返回 200，total=0、items=[]，不泄露不合规学生

#### TC-I-T17-030｜API-8 未发布/过期岗位 400，非本企业或不存在岗位 404，未登录 401、非 ENTERPRISE 403

- API-ID / 方法路径：`API-8` · `GET /api/match/jobs/{jobId}/students`
- 模块 / 维度 / 优先级 / 类型：企业端资格过滤/推荐列表（API-8、API-9） / 异常场景 / P2 / 接口场景
- 追溯：API-8 / AC-2 / TC-F-T17-016
- 前置条件：
  - 1. E_AUTH 拥有 J_PUB；E_OTHER 为另一企业账号；J_DRAFT 未发布、J_EXPIRED 已过期、J_NOT_EXIST 不存在
- 测试数据：jobId=J_DRAFT / J_EXPIRED / J_NOT_EXIST / J_PUB（以 E_OTHER 调用）
- 步骤与预期结果（1:1）：
  - 步骤 1. 不带 token、以 STUDENT 账号 S_OK 分别调用 GET /api/match/jobs/{J_PUB}/students
  - 预期 1. 依次返回 401 与 403
  - 步骤 2. 以 E_AUTH 分别调用 J_DRAFT 与 J_EXPIRED
  - 预期 2. 两次均返回 400（岗位未发布/已过期，同 M1 口径）
  - 步骤 3. 以 E_AUTH 调用 J_NOT_EXIST，以 E_OTHER 调用 J_PUB
  - 预期 3. 两次均返回 404（岗位不存在或非本企业岗位），不泄露他企业岗位与学生信息

#### TC-I-T17-031｜API-9 合规学生明细返回 200 MatchDetailResponse 且含 student 简要信息

- API-ID / 方法路径：`API-9` · `GET /api/match/jobs/{jobId}/students/{studentId}`
- 模块 / 维度 / 优先级 / 类型：企业端资格过滤/推荐列表（API-8、API-9） / 全量场景 / P1 / 接口场景
- 追溯：API-9 / AC-2 / TC-F-T17-017, TC-F-T17-018
- 前置条件：
  - 1. E_AUTH 拥有 J_PUB；S_OK 满足三条件且与 J_PUB 存在 match_results
- 测试数据：jobId=J_PUB；studentId=S_OK 的 studentId（UUID）
- 步骤与预期结果（1:1）：
  - 步骤 1. 以 E_AUTH 调用 GET /api/match/jobs/{J_PUB}/students/{S_OK.studentId}
  - 预期 1. 返回 HTTP 200
  - 步骤 2. 逐字段核对 MatchDetailResponse 与 student 简要信息
  - 预期 2. 响应含 matchId/matchScore/reason/computedAt/algorithmVersion/dimensions(6 键)/weights/semantic/job 与 student 简要信息（studentId/name/major/degree/graduationYear 等），与 M1 企业端明细一致

#### TC-I-T17-032｜API-9 不合规三类学生与不存在学生返回同一 404，不泄露存在性（RISK-2）

- API-ID / 方法路径：`API-9` · `GET /api/match/jobs/{jobId}/students/{studentId}`
- 模块 / 维度 / 优先级 / 类型：企业端资格过滤/推荐列表（API-8、API-9） / 异常场景 / P1 / 接口场景
- 追溯：API-9 / AC-2 / TC-F-T17-018
- 前置条件：
  - 1. E_AUTH 拥有 J_PUB；S_LOW（matchEnabled=false）、S_PRIV（ADMIN_ONLY）、S_INACTIVE（非 ACTIVE）、S_NOT_EXIST（不存在 UUID）均保留 M1 时期 match_results（针对存在者）
- 测试数据：404 message="未找到该学生的匹配结果"
- 步骤与预期结果（1:1）：
  - 步骤 1. 以 E_AUTH 分别调用 4 个 studentId 的 GET /api/match/jobs/{J_PUB}/students/{studentId}
  - 预期 1. 4 次均返回 404 {statusCode:404, message:"未找到该学生的匹配结果", error:"Not Found"}
  - 步骤 2. 比对 4 次响应体与状态码
  - 预期 2. 响应体完全一致，无法通过错误文案或状态码区分「不合规」与「不存在」，旧 match_results 不越权暴露（RISK-2 / API-9）

#### TC-I-T17-033｜API-9 非本企业岗位、非法 UUID 404；未登录 401、非 ENTERPRISE 403

- API-ID / 方法路径：`API-9` · `GET /api/match/jobs/{jobId}/students/{studentId}`
- 模块 / 维度 / 优先级 / 类型：企业端资格过滤/推荐列表（API-8、API-9） / 异常场景 / P2 / 接口场景
- 追溯：API-9 / AC-2 / TC-F-T17-018
- 前置条件：
  - 1. E_OTHER 为另一企业；S_OK 为合规学生；准备非法字符串 "not-a-uuid"
- 测试数据：jobId=J_PUB（E_OTHER）/ not-a-uuid；studentId=S_OK / not-a-uuid
- 步骤与预期结果（1:1）：
  - 步骤 1. 不带 token、以 S_OK（STUDENT 角色）分别调用 GET /api/match/jobs/{J_PUB}/students/{S_OK.studentId}
  - 预期 1. 依次返回 401 与 403
  - 步骤 2. 以 E_OTHER 调用 J_PUB 下 S_OK 明细，以 E_AUTH 调用非法 jobId/studentId
  - 预期 2. 3 次均返回 404 且错误体与 API-9 不合规口径一致，无堆栈泄露或越权明细


### 契约通用约定/鉴权与错误格式

覆盖矩阵：全量场景 1 / 边界场景 1 / 输入验证 0 / 异常场景 0

| 用例ID | 维度 | 优先级 | API-ID | 标题 | T1 对应 |
| --- | --- | --- | --- | --- | --- |
| TC-I-T17-034 | 全量场景 | P1 | 通用约定 | 全部受保护路由的 401/403 与 Nest 默认错误体 {statusCode,message,error?} 一致 | TC-F-T17-022, TC-F-T17-023 |
| TC-I-T17-035 | 边界场景 | P2 | 通用约定 | 学年口径、时区、ISO-8601 时间与分页通用约定跨接口一致 | TC-F-T17-006, TC-F-T17-007, TC-F-T17-008 |

#### TC-I-T17-034｜全部受保护路由的 401/403 与 Nest 默认错误体 {statusCode,message,error?} 一致

- API-ID / 方法路径：`通用约定` · `ALL 8 条受保护 /api 路由`
- 模块 / 维度 / 优先级 / 类型：契约通用约定/鉴权与错误格式 / 全量场景 / P1 / 接口场景
- 追溯：通用约定 / AC-2, AC-3, AC-4, AC-5 / TC-F-T17-022, TC-F-T17-023
- 前置条件：
  - 1. 准备 STUDENT token S_OK、ENTERPRISE token E_AUTH、无档案账号 T_NO_PROFILE
- 测试数据：覆盖 API-2~API-9 共 8 条受保护路由（API-1 为 @Public()）
- 步骤与预期结果（1:1）：
  - 步骤 1. 不带 Authorization 头依次请求 API-2~API-9
  - 预期 1. 8 条路由全部返回 401 {statusCode:401, message:"Unauthorized"}
  - 步骤 2. 以 S_OK 请求企业端 API-8/API-9，以 E_AUTH 请求学生端 API-2~API-7
  - 预期 2. 角色不符全部返回 403，全局 JwtRolesGuard + @Roles() 生效
  - 步骤 3. 对 API-3/API-5 提交非法字段触发 400，核对错误体结构
  - 预期 3. 400 时 message 为字符串数组（class-validator），业务错误 message 为中文文案；无自定义 Filter 导致的额外包装字段

#### TC-I-T17-035｜学年口径、时区、ISO-8601 时间与分页通用约定跨接口一致

- API-ID / 方法路径：`通用约定` · `ALL API-4 / API-6 / API-8`
- 模块 / 维度 / 优先级 / 类型：契约通用约定/鉴权与错误格式 / 边界场景 / P2 / 接口场景
- 追溯：通用约定 / AC-3, AC-5 / TC-F-T17-006, TC-F-T17-007, TC-F-T17-008
- 前置条件：
  - 1. 可注入时钟 2026-08-31 23:59 与 2026-09-01 00:00（Asia/Shanghai）
- 测试数据：Y = month>=9 ? year : year-1；targetGraduationYear=Y+1；page>=1 默认 1，pageSize 1~50 默认 10
- 步骤与预期结果（1:1）：
  - 步骤 1. 在两个边界时钟点分别调用 API-4 读取 academicYear/targetGraduationYear
  - 预期 1. 2026-08-31 得 academicYear=2025、targetGraduationYear=2026；2026-09-01 得 academicYear=2026、targetGraduationYear=2027（Asia/Shanghai，生产 academicYearStartMonth=9）
  - 步骤 2. 调用 API-4 读取 matchEnabledAt，调用 API-6 读取 items[].computedAt 与 job.publishedAt/deadline
  - 预期 2. 非空时间戳均为 ISO-8601 UTC 字符串（如 2026-12-27T04:27:42.000Z），未开启时为 null
  - 步骤 3. 以默认参数与显式 page/pageSize 调用 API-6 与 API-8 比对分页字段
  - 预期 3. 两接口均返回 total/page/pageSize，page 默认 1、pageSize 默认 10 且上限 50，与契约通用约定一致

## 待确认项

1. 本产物为 S3c 并行接口场景（只写用例、不执行）；无部署环境 URL 与 Apifox 项目凭据，接口自动化执行与 manifest 落库延后至 G3/T2。
2. `MULTICA.md §2` 与 Apifox 三 ID（project/environment/scenario）缺失，e2e 与接口自动化资产暂不落库；不影响本阶段接口用例定稿。
3. 契约 v1.1 已由 Leader 通用门禁 PASS + BackendReviewer 第 2/3 轮 PASS 收口；如后续实现阶段修订契约，须同步复核本接口用例并重新判门。

## 交付语

状态：待人工审核（S3c 接口用例 36 条已落主副本，未执行；XMind / 导入 JIRA：N/A）
XMind / 导入 JIRA：N/A（本工作区无 Jira 连接；不生成 XMind、不导入）
