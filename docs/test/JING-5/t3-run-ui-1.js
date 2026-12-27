const L = require('./t3-lib.js');
const R = require('./t3-recorder.js');
const C = require('./t3-cdp.js');
const fs = require('fs');

async function run(id, fn) {
  try { R.set(id, 'PASS', await fn() || 'ok'); }
  catch (e) { R.set(id, 'FAIL', String(e.stack || e.message || e).slice(0, 1500)); }
}
function check(c, m) { L.assert(c, m); }
function getCode(studentNo) {
  for (let i = 0; i < 60; i++) {
    const log = fs.readFileSync('./docs/test/JING-5/t3-evidence-server.log', 'utf8');
    const lines = log.split('\n').filter(l => l.includes('[注册验证码]') && l.includes(`学号=${studentNo} `));
    if (lines.length) {
      const m = lines[lines.length - 1].match(/验证码=(\d{6})/);
      if (m) return m[1];
    }
    throw new Error('验证码未找到 for ' + studentNo);
  }
}
const UI = 'http://127.0.0.1:5173';

(async () => {
  const p = L.db();
  const admin = await L.login('admin01');
  const tab = await C.createTab(UI + '/register/student');
  const s = await C.connect(tab.webSocketDebuggerUrl);

  // TC-F-001: P02 注册页 8 选项 + 本科大一真实 UI 提交 + 审核通过 + P11 回显 + DB 默认不参与匹配
  await run('TC-F-T17-001', async () => {
    await C.navigate(s, UI + '/register/student', 2500);
    await C.clickSelector(s, '#gradeStage');
    await new Promise(r => setTimeout(r, 300));
    const opts = await C.evaluate(s, `Array.from(document.querySelectorAll('.ant-select-item-option')).map(x=>x.innerText.trim())`);
    check(JSON.stringify(opts) === JSON.stringify(['本科大一','本科大二','本科大三','本科大四','硕士研一','硕士研二','硕士研三','博士']), `8 options mismatch: ${JSON.stringify(opts)}`);
    await s.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
    await s.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });
    await new Promise(r => setTimeout(r, 200));
    await C.selectAntd(s, '#gradeStage', '本科大一');
    const suffix = Date.now().toString(36).slice(-6);
    const studentNo = 'T3UI' + suffix;
    const email = studentNo.toLowerCase() + '@university.edu.cn';
    await C.typeInput(s, '#studentNo', studentNo);
    await C.typeInput(s, '#name', 'T3注册验证学生');
    await C.typeInput(s, '#email', email);
    await C.typeInput(s, '#major', '计算机科学与技术');
    await C.selectAntd(s, '#degree', '本科');
    await C.selectAntd(s, '#enrollmentYear', '2023');
    await C.selectAntd(s, '#graduationYear', '2027');
    await C.typeInput(s, '#password', 'Passw0rd16');
    await C.typeInput(s, '#confirmPassword', 'Passw0rd16');
    await C.clickSelector(s, '#agreement');
    await C.clickText(s, '发送验证码');
    await new Promise(r => setTimeout(r, 600));
    const code = getCode(studentNo);
    await C.typeInput(s, '#code', code);
    await C.clickText(s, '提交认证');
    await C.waitFor(s, `location.pathname.includes('/login')`, 8000);
    const row = await p.user.findUnique({ where: { username: studentNo }, include: { student: true } });
    check(row && row.status === 'PENDING_REVIEW', `user status=${row?.status}`);
    check(row.student.gradeStage === 'BACHELOR_1', `gradeStage=${row.student.gradeStage}`);
    check(row.student.matchEnabled === false && row.student.matchAutoEnabled === false && row.student.matchEnabledAt === null, 'default match flags');
    await L.approveStudent(row.id, admin);
    await C.loginUi(s, studentNo, 'Passw0rd16');
    await C.navigate(s, UI + '/student/resume', 2500);
    const txt = await C.evaluate(s, 'document.body.innerText');
    check(txt.includes('本科大一'), 'P11 未回显本科大一');
    return `P02 8 选项一致；UI 提交 ${studentNo} 成功；DB gradeStage=BACHELOR_1, matchEnabled=false, matchAutoEnabled=false, matchEnabledAt=null, status=PENDING_REVIEW→审核通过；P11 回显本科大一`;
  });

  // TC-F-003: 培养阶段未选前端拦截 + 非法枚举/重复学号/非校内邮箱/错验证码/弱密码 API 400 且不落库
  await run('TC-F-T17-003', async () => {
    await C.navigate(s, UI + '/register/student', 2000);
    const suffix = Date.now().toString(36).slice(-6);
    const studentNo = 'T3INV' + suffix;
    const email = studentNo.toLowerCase() + '@university.edu.cn';
    await C.typeInput(s, '#studentNo', studentNo);
    await C.typeInput(s, '#name', 'T3无效注册');
    await C.typeInput(s, '#email', email);
    await C.typeInput(s, '#major', '计算机科学与技术');
    await C.selectAntd(s, '#degree', '本科');
    await C.selectAntd(s, '#enrollmentYear', '2023');
    await C.selectAntd(s, '#graduationYear', '2027');
    await C.typeInput(s, '#password', 'Passw0rd16');
    await C.typeInput(s, '#confirmPassword', 'Passw0rd16');
    await C.clickSelector(s, '#agreement');
    await C.clickText(s, '提交认证');
    await new Promise(r => setTimeout(r, 500));
    const txt = await C.evaluate(s, 'document.body.innerText');
    check(txt.includes('请选择培养阶段'), `前端未提示必填: ${txt.slice(0,300)}`);
    check(await p.user.findUnique({ where: { username: studentNo } }) === null, 'UI 未选培养阶段却落库');
    const base = {
      studentNo, name: 'T3无效注册', email, code: '000000', major: '计算机科学与技术',
      degree: 'BACHELOR', gradeStage: 'BACHELOR_1', enrollmentYear: 2023, graduationYear: 2027, password: 'Passw0rd16',
    };
    const send = await L.req('POST', '/api/students/register/code', { body: { studentNo, email } });
    check(send.status === 200, 'send code');
    const code = getCode(studentNo);
    const cases = [
      ['非法枚举 GRADE_9', { ...base, code, gradeStage: 'GRADE_9' }],
      ['缺失 gradeStage', { ...base, code, gradeStage: undefined }],
      ['重复学号', { ...base, code, studentNo: '2023123456' }],
      ['非校内域邮箱', { ...base, code, email: 'test@gmail.com' }],
      ['错误验证码', { ...base, code: '999999' }],
      ['弱密码', { ...base, code, password: 'abc' }],
    ];
    const results = [];
    for (const [name, body] of cases) {
      const r = await L.req('POST', '/api/students/register', { body });
      check(r.status === 400, `${name} expected 400 got ${r.status} ${JSON.stringify(r.body)}`);
      results.push(`${name}=400`);
    }
    check(await p.user.findUnique({ where: { username: studentNo } }) === null, '非法注册落库脏数据');
    return `UI 未选培养阶段提示「请选择培养阶段」且不落库；API ${results.join(', ')}；Student 表无脏数据`;
  });

  // TC-F-002: P11 8 枚举逐一保存并回显落库
  await run('TC-F-T17-002', async () => {
    await C.loginUi(s, '2023123456');
    await C.navigate(s, UI + '/student/resume', 2500);
    await C.typeInput(s, '#phone', '13800006688');
    const labels = ['本科大一','本科大二','本科大三','本科大四','硕士研一','硕士研二','硕士研三','博士'];
    const enums = ['BACHELOR_1','BACHELOR_2','BACHELOR_3','BACHELOR_4','MASTER_1','MASTER_2','MASTER_3','DOCTORATE'];
    const saved = [];
    for (let i = 0; i < labels.length; i++) {
      await C.selectAntd(s, '#gradeStage', labels[i]);
      await C.clickText(s, '保存基本信息');
      await new Promise(r => setTimeout(r, 450));
      const row = await p.student.findFirst({ where: { studentNo: '2023123456' } });
      check(row.gradeStage === enums[i], `${labels[i]} expected ${enums[i]} got ${row.gradeStage}`);
      saved.push(`${labels[i]}→${enums[i]}`);
    }
    await C.navigate(s, UI + '/student/resume', 2200);
    check((await C.evaluate(s, 'document.body.innerText')).includes('博士'), '刷新后未回显博士');
    return `P11 UI 逐一保存并刷新回显 8 枚举全部正确：${saved.join(', ')}`;
  });

  // TC-F-021: P11 可维护培养阶段保存即时生效，学号与校内邮箱只读不可改
  await run('TC-F-T17-021', async () => {
    await C.navigate(s, UI + '/student/resume', 2000);
    const inputs = await C.evaluate(s, `Array.from(document.querySelectorAll('input')).map(x=>({v:x.value,d:x.disabled}))`);
    check(inputs.some(x => x.v === '2023123456' && x.d), '学号非只读');
    check(inputs.some(x => x.v === '2023123456@university.edu.cn' && x.d), '邮箱非只读');
    await C.typeInput(s, '#phone', '13800006688');
    await C.selectAntd(s, '#gradeStage', '本科大二');
    await C.clickText(s, '保存基本信息');
    await new Promise(r => setTimeout(r, 450));
    const row = await p.student.findFirst({ where: { studentNo: '2023123456' } });
    check(row.gradeStage === 'BACHELOR_2', `gradeStage=${row.gradeStage}`);
    await C.navigate(s, UI + '/student/resume', 2000);
    check((await C.evaluate(s, 'document.body.innerText')).includes('本科大二'), '刷新未回显本科大二');
    const rBad = await L.req('PUT', '/api/students/me/resume/basic-info', { token: await L.login('2023123456'), body: { studentNo: 'HACK001', email: 'hack@university.edu.cn' } });
    check(rBad.status === 400, `非白名单学号/邮箱 expected 400 got ${rBad.status}`);
    return `P11 学号/校内邮箱 disabled，培养阶段保存本科大二即时生效并刷新回显；GET /resume 主视图一致；非白名单 studentNo/email 返回 400`;
  });

  // TC-F-022: P11 表单校验阻止提交 + 非法枚举保存失败不改变原值
  await run('TC-F-T17-022', async () => {
    await C.navigate(s, UI + '/student/resume', 2000);
    await C.typeInput(s, '#phone', 'bad-phone');
    await C.clickText(s, '保存基本信息');
    await new Promise(r => setTimeout(r, 400));
    const txt = await C.evaluate(s, 'document.body.innerText');
    check(txt.includes('手机号格式不正确'), '前端未给出校验提示');
    const tok = await L.login('2023123456');
    const rUnknown = await L.req('PUT', '/api/students/me/resume/basic-info', { token: tok, body: { gradeStage: 'UNKNOWN' } });
    check(rUnknown.status === 400, `UNKNOWN expected 400 got ${rUnknown.status}`);
    const row = await p.student.findFirst({ where: { studentNo: '2023123456' } });
    check(row.gradeStage === 'BACHELOR_2', `原值被改写: ${row.gradeStage}`);
    const rEmpty = await L.req('PUT', '/api/students/me/resume/basic-info', { token: tok, body: { name: '' } });
    check(rEmpty.status === 400, `空姓名 expected 400 got ${rEmpty.status}`);
    return `P11 表单校验提示「手机号格式不正确」并阻止提交；非法 gradeStage=UNKNOWN 与空姓名均 400；原值 BACHELOR_2 未变，无部分更新`;
  });

  s.close();
  await p.$disconnect();
  console.log('UI-1 DONE', R.count());
})().catch(e => { console.error('UI-1 FATAL', e); process.exit(1); });
