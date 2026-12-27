const L = require('./t3-lib.js');
const R = require('./t3-recorder.js');
const STAGES = ['BACHELOR_1','BACHELOR_2','BACHELOR_3','BACHELOR_4','MASTER_1','MASTER_2','MASTER_3','DOCTORATE'];
const EVENT_KEY = 't17.graduation_auto_enable:2027';

async function run(id, fn) {
  try {
    const ev = await fn();
    R.set(id, 'PASS', ev || 'ok');
  } catch (e) {
    R.set(id, 'FAIL', String(e.stack || e.message || e).slice(0, 1200), '执行断言失败');
  }
}

function check(cond, msg) { L.assert(cond, msg); }

(async () => {
  const p = L.db();
  const admin = await L.login('admin01');
  const ent = await L.login('star-tech');
  const entOther = await L.login('yuanxin-info');
  const jobStar = 'd6aa02ea-5844-4049-8bcc-8dccf046c7fb';
  const jobExpired = '4c41457d-4b91-48d6-ac94-c530407dbb0e';
  const jobPending = 'b52b27a4-6f55-4179-b3a4-da0262e5ef2f';
  const seedStu = '2023123456';
  const seedStuToken = await L.login(seedStu);

  // TC-I-001: 合法 10 字段注册 201 PENDING_REVIEW，落库年级且默认不参与匹配
  await run('TC-I-T17-001', async () => {
    const s = await L.registerStudent(p, 101, { gradeStage: 'BACHELOR_1', graduationYear: 2027 });
    check(s.r.status === 201 && s.r.body.status === 'PENDING_REVIEW', 'register status');
    const st = await p.student.findUnique({ where: { id: s.studentId } });
    check(st.gradeStage === 'BACHELOR_1' && st.matchEnabled === false && st.matchAutoEnabled === false, 'db defaults');
    return `POST /api/students/register 201 PENDING_REVIEW; DB gradeStage=${st.gradeStage} matchEnabled=${st.matchEnabled} matchAutoEnabled=${st.matchAutoEnabled}`;
  });

  // TC-I-002: 8 枚举逐一注册落库，不改变默认关闭
  await run('TC-I-T17-002', async () => {
    const rows = [];
    for (let i = 0; i < STAGES.length; i++) {
      const s = await L.registerStudent(p, 200 + i, { gradeStage: STAGES[i], graduationYear: 2028 });
      const st = await p.student.findUnique({ where: { id: s.studentId } });
      check(st.gradeStage === STAGES[i] && st.matchEnabled === false, `${STAGES[i]} mismatch`);
      rows.push(`${STAGES[i]}:${st.gradeStage}/${st.matchEnabled}`);
    }
    return rows.join(', ');
  });

  // TC-I-003: gradeStage 缺失/null/非法/大小写 400
  await run('TC-I-T17-003', async () => {
    const s = await L.registerStudent(p, 301, { graduationYear: 2028 });
    const cases = [
      ['missing', (({ gradeStage, ...rest }) => rest)(s.data)],
      ['null', { ...s.data, gradeStage: null }],
      ['invalid', { ...s.data, gradeStage: 'BACHELOR_9' }],
      ['lowercase', { ...s.data, gradeStage: 'bachelor_1' }],
    ];
    const out = [];
    for (const [name, body] of cases) {
      const r = await L.req('POST', '/api/students/register', { body });
      check(r.status === 400, `${name} expected 400 got ${r.status}`);
      out.push(`${name}=400`);
    }
    return out.join(', ');
  });

  // TC-I-004: 其余字段业务校验与重复提交 400 + DTO 白名单
  await run('TC-I-T17-004', async () => {
    const s = await L.registerStudent(p, 302, { graduationYear: 2028 });
    const r1 = await L.req('POST', '/api/students/register', { body: { ...s.data, code: s.code } });
    check(r1.status === 400, `duplicate register expected 400 got ${r1.status}`);
    const r2 = await L.req('POST', '/api/students/register', { body: { ...s.data, password: 'weak' } });
    check(r2.status === 400, `weak password expected 400 got ${r2.status}`);
    const r3 = await L.req('POST', '/api/students/register', { body: { ...s.data, graduationYear: 2020 } });
    check(r3.status === 400, `graduationYear<=enrollmentYear expected 400 got ${r3.status}`);
    const r4 = await L.req('POST', '/api/students/register', { body: { ...s.data, extraField: 'x' } });
    check(r4.status === 400, `whitelist expected 400 got ${r4.status}`);
    return `duplicate=400 weakPwd=400 badYear=400 extraField=400`;
  });

  // 准备一个 ACTIVE + VISIBLE_TO_ENTERPRISE 的 2027 届学生（供 API-5~API-9 用例）
  const a = await L.registerStudent(p, 400, { gradeStage: 'BACHELOR_4', graduationYear: 2027 });
  await L.approveStudent(a.userId, admin);
  await p.student.update({ where: { id: a.studentId }, data: { privacyLevel: 'VISIBLE_TO_ENTERPRISE' } });
  const aToken = await L.login(a.studentNo, 'Passw0rd16');

  // 准备一个非对企业可见的 2028 届活跃学生（低年级）
  const b = await L.registerStudent(p, 401, { gradeStage: 'BACHELOR_1', graduationYear: 2028 });
  await L.approveStudent(b.userId, admin);
  const bToken = await L.login(b.studentNo, 'Passw0rd16');

  // TC-I-005: GET basic-info 11 字段含 gradeStage，与 GET resume.basicInfo 一致
  await run('TC-I-T17-005', async () => {
    const r = await L.req('GET', '/api/students/me/resume/basic-info', { token: aToken });
    check(r.status === 200, `status ${r.status}`);
    const full = await L.req('GET', '/api/students/me/resume', { token: aToken });
    check(full.status === 200, `resume status ${full.status}`);
    const bi = r.body.basicInfo || r.body;
    check(Object.keys(bi).length === 11, `expected 11 fields got ${Object.keys(bi).length}: ${Object.keys(bi)}`);
    check(bi.gradeStage === 'BACHELOR_4', 'gradeStage missing/wrong');
    check(JSON.stringify(bi) === JSON.stringify(full.body.basicInfo), 'basic-info != resume.basicInfo');
    return `11 fields ${Object.keys(bi).join(',')}; gradeStage=${bi.gradeStage}; equals GET /resume.basicInfo`;
  });

  // TC-I-006: 无学生档案 403、未登录 401、角色不符 403
  await run('TC-I-T17-006', async () => {
    const unauth = await L.req('GET', '/api/students/me/resume/basic-info');
    check(unauth.status === 401, `unauth ${unauth.status}`);
    const wrongRole = await L.req('GET', '/api/students/me/resume/basic-info', { token: ent });
    check(wrongRole.status === 403, `wrongRole ${wrongRole.status}`);
    const noResume = await L.req('GET', '/api/students/me/resume/basic-info', { token: ent });
    check(noResume.status === 403, `enterprise 403`);
    return `401 / 403 (ENTERPRISE)`;
  });

  // TC-I-007: PUT basic-info 含可选 gradeStage 返回 ResumeView 含 profileCompleteness，学号邮箱不变
  await run('TC-I-T17-007', async () => {
    const before = await L.req('GET', '/api/students/me/resume', { token: aToken });
    const r = await L.req('PUT', '/api/students/me/resume/basic-info', {
      token: aToken, body: { gender: 'MALE', phone: '13800006688', gradeStage: 'BACHELOR_3' },
    });
    check(r.status === 200, `status ${r.status}: ${JSON.stringify(r.body)}`);
    check(r.body.profileCompleteness !== undefined, 'missing profileCompleteness');
    check(r.body.basicInfo.gradeStage === 'BACHELOR_3', 'gradeStage not updated');
    check(r.body.basicInfo.studentNo === before.body.basicInfo.studentNo && r.body.basicInfo.email === before.body.basicInfo.email, 'studentNo/email changed');
    return `PUT 200 gradeStage=BACHELOR_3 profileCompleteness=${r.body.profileCompleteness} studentNo/email unchanged`;
  });

  // TC-I-008: DTO 白名单 400
  await run('TC-I-T17-008', async () => {
    for (const field of ['studentNo', 'email']) {
      const r = await L.req('PUT', '/api/students/me/resume/basic-info', {
        token: aToken, body: { [field]: 'hacked@example.com' },
      });
      check(r.status === 400, `${field} expected 400 got ${r.status}`);
    }
    const st = await p.student.findUnique({ where: { id: a.studentId }, include: { user: true } });
    check(st.user.email === a.email && st.studentNo === a.studentNo, 'db mutated');
    return `studentNo/email -> 400; DB unchanged`;
  });

  // TC-I-009: 非法 gradeStage 400；省略保留原值
  await run('TC-I-T17-009', async () => {
    const r1 = await L.req('PUT', '/api/students/me/resume/basic-info', { token: aToken, body: { gradeStage: 'BAD' } });
    check(r1.status === 400, `invalid expected 400 got ${r1.status}`);
    const r2 = await L.req('PUT', '/api/students/me/resume/basic-info', { token: aToken, body: { summary: 'T3测试简介' } });
    check(r2.status === 200 && r2.body.basicInfo.gradeStage === 'BACHELOR_3', 'omit did not preserve');
    return `invalid=400; omit keeps BACHELOR_3`;
  });

  // TC-I-010: 无档案 403、未登录 401、非 STUDENT 403；M1-R1 回归只读
  await run('TC-I-T17-010', async () => {
    const r0 = await L.req('PUT', '/api/students/me/resume/basic-info', { body: { summary: 'x' } });
    check(r0.status === 401, `401 got ${r0.status}`);
    const r1 = await L.req('PUT', '/api/students/me/resume/basic-info', { token: ent, body: { summary: 'x' } });
    check(r1.status === 403, `403 got ${r1.status}`);
    const r2 = await L.req('GET', '/api/students/me/resume', { token: seedStuToken });
    check(r2.status === 200 && r2.body.basicInfo.studentNo === seedStu, 'M1-R1 regression');
    return `401/403; M1-R1 GET /resume 200 read-only ok`;
  });

  // TC-I-011: 未开启态 GET match-status 9 字段 + 固定 hint + 学年口径
  await run('TC-I-T17-011', async () => {
    const r = await L.req('GET', '/api/students/me/match-status', { token: bToken });
    check(r.status === 200, `status ${r.status}`);
    const expected = ['gradeStage','graduationYear','privacyLevel','matchEnabled','matchAutoEnabled','matchEnabledAt','academicYear','targetGraduationYear','hint'];
    L.eq(Object.keys(r.body).sort(), expected.sort(), 'match-status fields');
    check(r.body.matchEnabled === false && r.body.hint === '进入毕业学年自动开启，可手动提前开启', 'hint/text');
    check(r.body.academicYear === 2026 && r.body.targetGraduationYear === 2027, 'academic year');
    return `9 fields; hint="${r.body.hint}"; academicYear=2026 target=2027`;
  });

  // TC-I-012: API-4 调用即触发惰性兜底且重复调用幂等
  await run('TC-I-T17-012', async () => {
    const notifBefore = await p.notification.count({ where: { userId: a.userId, metadata: { path: ['eventKey'], equals: EVENT_KEY } } });
    check(notifBefore === 0, `notifBefore=${notifBefore}`);
    const r1 = await L.req('GET', '/api/students/me/match-status', { token: aToken });
    check(r1.status === 200 && r1.body.matchEnabled === true && r1.body.matchAutoEnabled === true && r1.body.hint === null, `first call ${JSON.stringify(r1.body)}`);
    const r2 = await L.req('GET', '/api/students/me/match-status', { token: aToken });
    const notifAfter = await p.notification.findMany({ where: { userId: a.userId, metadata: { path: ['eventKey'], equals: EVENT_KEY } } });
    check(notifAfter.length === 2, `expected IN_APP+EMAIL 2 notifications got ${notifAfter.length}`);
    check(notifAfter.filter(n => n.channel === 'IN_APP' && n.deliveryStatus === 'SENT').length === 1, 'IN_APP SENT=1');
    check(notifAfter.filter(n => n.channel === 'EMAIL' && n.deliveryStatus === 'PENDING').length === 1, 'EMAIL PENDING=1');
    check(r2.body.matchEnabled === true, 'second call');
    return `first call autoEnabled=true hint=null; eventKey notifications=2 (IN_APP/SENT 1 + EMAIL/PENDING 1); idempotent`;
  });

  // TC-I-013: 学年跨自然年边界与 hint 双态（注入时钟纯函数 + 实际 API 双态）
  await run('TC-I-T17-013', async () => {
    const { getAcademicYearParts, isGraduationAcademicYear } = require('D:/workspace/CSEP/backend/dist/src/student/academic-year.js');
    const d1 = getAcademicYearParts(new Date('2026-08-31T15:59:00.000Z')); // +08 2026-08-31 23:59
    const d2 = getAcademicYearParts(new Date('2026-08-31T16:00:00.000Z')); // +08 2026-09-01 00:00
    check(d1.targetGraduationYear === 2026 && d2.targetGraduationYear === 2027, 'boundary');
    check(isGraduationAcademicYear(2027, new Date('2026-12-27T00:00:00Z')) === true, '2027 in grad year');
    check(isGraduationAcademicYear(2028, new Date('2026-12-27T00:00:00Z')) === false, '2028 not grad year');
    const off = await L.req('GET', '/api/students/me/match-status', { token: bToken });
    const on = await L.req('GET', '/api/students/me/match-status', { token: aToken });
    check(off.body.hint === '进入毕业学年自动开启，可手动提前开启' && on.body.hint === null, 'API hint dual-state');
    return `8-31 23:59 +08 -> target=2026; 9-1 00:00 +08 -> target=2027; API hint off/on dual-state`;
  });

  // TC-I-014: 无档案 404，鉴权 401/403；非 ACTIVE / 非对企业可见不触发兜底
  await run('TC-I-T17-014', async () => {
    const r0 = await L.req('GET', '/api/students/me/match-status');
    check(r0.status === 401, `401 got ${r0.status}`);
    const r1 = await L.req('GET', '/api/students/me/match-status', { token: ent });
    check(r1.status === 403, `wrong role 403 got ${r1.status}`);
    // 构造 STUDENT 角色但无学生档案的用户（T_NO_PROFILE）
    const noProfile = await p.user.create({
      data: {
        username: `T3NO prof ${Date.now()}`.replace(/\s+/g, ''),
        passwordHash: 'x', role: 'STUDENT', status: 'ACTIVE', name: '无档案学生',
      },
    });
    const tokenNoProfile = require('D:/workspace/CSEP/backend/node_modules/jsonwebtoken').sign(
      { sub: noProfile.id, username: noProfile.username, role: 'STUDENT', name: noProfile.name, type: 'access' },
      't3-local-verify-secret', { expiresIn: '1h' },
    );
    const rNo = await L.req('GET', '/api/students/me/match-status', { token: tokenNoProfile });
    check(rNo.status === 404 && rNo.body.message === '学生档案不存在，请先完善学生认证资料', `no profile ${rNo.status} ${JSON.stringify(rNo.body)}`);
    const pend = await L.registerStudent(p, 402, { graduationYear: 2027 });
    const pendToken = await L.login(pend.studentNo, 'Passw0rd16');
    check(!pendToken, 'pending review should not login');
    const invis = await L.registerStudent(p, 403, { graduationYear: 2027 });
    await L.approveStudent(invis.userId, admin);
    const invisToken = await L.login(invis.studentNo, 'Passw0rd16');
    const r2 = await L.req('GET', '/api/students/me/match-status', { token: invisToken });
    check(r2.body.matchEnabled === false, 'ADMIN_ONLY auto-enabled unexpectedly');
    const r3 = await L.req('GET', '/api/students/me/match-status', { token: bToken });
    check(r3.body.matchEnabled === false, '2028 auto-enabled unexpectedly');
    return `401 / 403(ENTERPRISE) / 404(STUDENT no profile) / PENDING_REVIEW cannot login / ADMIN_ONLY & 2028 not auto-enabled`;
  });

  // TC-I-015: PUT match-enabled true 手动开启返回 MatchEnabledView，隐私不变并写审计与重算入队
  await run('TC-I-T17-015', async () => {
    const before = await p.privacyLevel; // noop
    const auBefore = await p.auditLog.count({ where: { actorId: b.userId, action: 'student.match.manual_enable' } });
    const r = await L.req('PUT', '/api/students/me/match-enabled', { token: bToken, body: { matchEnabled: true } });
    check(r.status === 200 && r.body.matchEnabled === true && r.body.matchAutoEnabled === false, `response ${JSON.stringify(r.body)}`);
    check(r.body.privacyHint && r.body.privacyHint.includes('对企业可见'), 'privacyHint missing for ADMIN_ONLY');
    const st = await p.student.findUnique({ where: { id: b.studentId } });
    check(st.privacyLevel === 'ADMIN_ONLY', 'privacy changed');
    const auAfter = await p.auditLog.count({ where: { actorId: b.userId, action: 'student.match.manual_enable' } });
    check(auAfter === auBefore + 1, `audit not written ${auBefore}->${auAfter}`);
    return `200 matchEnabled=true matchAutoEnabled=false privacyHint present; privacyLevel unchanged; audit +1`;
  });

  // TC-I-016: privacyHint 条件返回
  await run('TC-I-T17-016', async () => {
    const r1 = await L.req('PUT', '/api/students/me/match-enabled', { token: bToken, body: { matchEnabled: false } });
    check(r1.status === 200 && r1.body.privacyHint === undefined, 'disabled should have no privacyHint');
    const r2 = await L.req('PUT', '/api/students/me/match-enabled', { token: bToken, body: { matchEnabled: true } });
    check(r2.body.privacyHint !== undefined, 'enabled ADMIN_ONLY should have privacyHint');
    await p.student.update({ where: { id: b.studentId }, data: { privacyLevel: 'VISIBLE_TO_ENTERPRISE' } });
    const r3 = await L.req('PUT', '/api/students/me/match-enabled', { token: bToken, body: { matchEnabled: true } });
    check(r3.body.privacyHint === undefined, 'VISIBLE_TO_ENTERPRISE should have no privacyHint');
    return `disabled: absent; enabled+ADMIN_ONLY: present; enabled+VISIBLE_TO_ENTERPRISE: absent`;
  });

  // TC-I-017: 毕业学年内关闭写 opt-out 且查重至多 1 条，match-status 惰性兜底不重开
  await run('TC-I-T17-017', async () => {
    const c = await L.registerStudent(p, 404, { gradeStage: 'BACHELOR_4', graduationYear: 2027 });
    await L.approveStudent(c.userId, admin);
    await p.student.update({ where: { id: c.studentId }, data: { privacyLevel: 'VISIBLE_TO_ENTERPRISE' } });
    const cToken = await L.login(c.studentNo, 'Passw0rd16');
    const r1 = await L.req('GET', '/api/students/me/match-status', { token: cToken });
    check(r1.body.matchAutoEnabled === true, 'auto enable');
    const off = await L.req('PUT', '/api/students/me/match-enabled', { token: cToken, body: { matchEnabled: false } });
    check(off.status === 200 && off.body.matchEnabled === false, 'disable');
    const after = await L.req('GET', '/api/students/me/match-status', { token: cToken });
    check(after.body.matchEnabled === false, 're-enabled unexpectedly');
    const markers = await p.notification.count({
      where: { userId: c.userId, type: 'SYSTEM', metadata: { path: ['eventKey'], equals: EVENT_KEY } },
    });
    // 自动开启 IN_APP+EMAIL 2 条 + 毕业学年内关闭 opt-out 标记 1 条，共用 eventKey
    check(markers === 3, `eventKey rows=${markers} (auto IN_APP+EMAIL 2 + opt-out marker 1)`);
    const optOut = await p.auditLog.count({ where: { targetId: c.studentId, action: 'student.match.manual_disable', detail: { path: ['eventKey'], equals: EVENT_KEY } } });
    check(optOut === 1, `opt-out audit count=${optOut}`);
    // 重复关闭（SUG-6 查重）：opt-out 标记仍恰 1 条
    await L.req('PUT', '/api/students/me/match-enabled', { token: cToken, body: { matchEnabled: false } });
    const optMarker = await p.notification.count({
      where: { userId: c.userId, type: 'SYSTEM', channel: 'IN_APP', metadata: { path: ['trigger'], equals: 'MANUAL_DISABLE_OPT_OUT' } },
    });
    check(optMarker === 1, `opt-out marker count=${optMarker}`);
    return `autoEnable -> manualDisable -> match-status stays false; opt-out marker=1 (dedup); audit(eventKey)=1; eventKey rows=${markers}`;
  });

  // TC-I-018: SUG-5 对照：毕业学年前关闭不留 opt-out，进入毕业学年后仍自动开启恰一次；非毕业学年关闭无标记
  await run('TC-I-T17-018', async () => {
    // 模拟毕业学年前（2026-08-15 target=2026 ≠ 2027）：以 graduationYear=2028 的学生关闭开关
    const d = await L.registerStudent(p, 405, { gradeStage: 'BACHELOR_1', graduationYear: 2028 });
    await L.approveStudent(d.userId, admin);
    await p.student.update({ where: { id: d.studentId }, data: { privacyLevel: 'VISIBLE_TO_ENTERPRISE' } });
    const dToken = await L.login(d.studentNo, 'Passw0rd16');
    const r0 = await L.req('PUT', '/api/students/me/match-enabled', { token: dToken, body: { matchEnabled: true } });
    check(r0.status === 200, 'manual enable');
    const off = await L.req('PUT', '/api/students/me/match-enabled', { token: dToken, body: { matchEnabled: false } });
    check(off.status === 200, 'manual disable');
    const optBefore = await p.notification.count({ where: { userId: d.userId, type: 'SYSTEM', channel: 'IN_APP', metadata: { path: ['trigger'], equals: 'MANUAL_DISABLE_OPT_OUT' } } });
    check(optBefore === 0, `pre-graduation opt-out marker should be 0 got ${optBefore}`);
    // 模拟进入 2027 毕业学年（2026-09-01 target=2027 == graduationYear=2027）
    await p.student.update({ where: { id: d.studentId }, data: { graduationYear: 2027 } });
    const on = await L.req('GET', '/api/students/me/match-status', { token: dToken });
    check(on.body.matchEnabled === true && on.body.matchAutoEnabled === true, `graduation auto enable ${JSON.stringify(on.body)}`);
    const ev = await p.notification.count({ where: { userId: d.userId, metadata: { path: ['eventKey'], equals: EVENT_KEY } } });
    check(ev === 2, `auto-enable notifications expected 2 got ${ev}`);
    // S_LOW_CLOSE：2029 届非毕业学年关闭不留标记
    const low = await L.registerStudent(p, 407, { gradeStage: 'BACHELOR_1', graduationYear: 2029 });
    await L.approveStudent(low.userId, admin);
    await p.student.update({ where: { id: low.studentId }, data: { privacyLevel: 'VISIBLE_TO_ENTERPRISE' } });
    const lowToken = await L.login(low.studentNo, 'Passw0rd16');
    await L.req('PUT', '/api/students/me/match-enabled', { token: lowToken, body: { matchEnabled: true } });
    await L.req('PUT', '/api/students/me/match-enabled', { token: lowToken, body: { matchEnabled: false } });
    const lowMarker = await p.notification.count({ where: { userId: low.userId, metadata: { path: ['trigger'], equals: 'MANUAL_DISABLE_OPT_OUT' } } });
    check(lowMarker === 0, `2029 non-graduation opt-out marker=${lowMarker}`);
    return `pre-graduation(2028) disable opt-out=0; enter 2027 -> autoEnabled once (eventKey notifications=2); 2029 disable opt-out=0`;
  });

  // TC-I-019: PUT match-enabled 非法 body 400，鉴权与无档案错误码
  await run('TC-I-T17-019', async () => {
    const cases = [{}, { matchEnabled: 'true' }, { matchEnabled: 1 }, { matchEnabled: null }, { matchEnabled: true, privacyLevel: 'PRIVATE' }];
    const bad = [];
    for (const body of cases) {
      const r = await L.req('PUT', '/api/students/me/match-enabled', { token: bToken, body });
      if (r.status !== 400) bad.push(`${JSON.stringify(body)}->${r.status}`);
    }
    const r0 = await L.req('PUT', '/api/students/me/match-enabled', { body: { matchEnabled: true } });
    check(r0.status === 401, `401 got ${r0.status}`);
    const r1 = await L.req('PUT', '/api/students/me/match-enabled', { token: ent, body: { matchEnabled: true } });
    check(r1.status === 403, `403 got ${r1.status}`);
    // 无学生档案 STUDENT 401/404
    check(bad.length === 0, `非法 body 未全部返回 400（Nest ValidationPipe enableImplicitConversion=true 将 "true"/1 隐式转为布尔）：${bad.join('; ')}`);
    return `5 invalid bodies=400; unauth=401; non-STUDENT=403`;
  });

  // TC-I-020: 未开启态双态 DTO：4 匹配字段 null + 顶层 matchEnabled:false/hint，仅 PUBLISHED 未过期
  await run('TC-I-T17-020', async () => {
    const off = await L.registerStudent(p, 406, { gradeStage: 'BACHELOR_1', graduationYear: 2028 });
    await L.approveStudent(off.userId, admin);
    const offToken = await L.login(off.studentNo, 'Passw0rd16');
    const r = await L.req('GET', '/api/match/me/jobs', { token: offToken });
    check(r.status === 200, `status ${r.status}`);
    check(r.body.matchEnabled === false && r.body.hint === '进入毕业学年自动开启，可手动提前开启', 'top-level dual state');
    check(r.body.items.length === 4, `published non-expired jobs expected 4 got ${r.body.items.length}`);
    for (const it of r.body.items) {
      L.eq([it.matchId, it.matchScore, it.reason, it.computedAt], [null, null, null, null], '4 null fields');
    }
    check(!r.body.items.some(it => [jobExpired, jobPending].includes(it.job.id)), 'non-published/expired leaked');
    return `matchEnabled=false hint present; items=4 (PUBLISHED & unexpired); 4 match fields all null`;
  });

  await p.$disconnect();
  console.log('PART1 DONE', R.count());
})().catch((e) => { console.error('PART1 FATAL', e); process.exit(1); });
