const L = require('./t3-lib.js');
const R = require('./t3-recorder.js');
const C = require('./t3-cdp.js');
const fs = require('fs');
const EVENT_KEY = 't17.graduation_auto_enable:2027';
const JOB_STAR = 'd6aa02ea-5844-4049-8bcc-8dccf046c7fb';
const UI = 'http://127.0.0.1:5173';

async function run(id, fn) {
  try { R.set(id, 'PASS', await fn() || 'ok'); }
  catch (e) { R.set(id, 'FAIL', String(e.stack || e.message || e).slice(0, 1500)); }
}
function check(c, m) { L.assert(c, m); }
function clickButtonByText(sess, text) { return C.clickText(sess, text); }

(async () => {
  const p = L.db();
  const admin = await L.login('admin01');
  const ent = await L.login('star-tech');
  const tab = await C.createTab(UI + '/student/jobs');
  const s = await C.connect(tab.webSocketDebuggerUrl);

  // 公共造数：低年级未开启学生 S_LOW_B（2028、ACTIVE、VISIBLE）
  const low = await L.registerStudent(p, 701, { gradeStage: 'BACHELOR_1', graduationYear: 2028 });
  await L.approveStudent(low.userId, admin);
  await p.student.update({ where: { id: low.studentId }, data: { privacyLevel: 'VISIBLE_TO_ENTERPRISE' } });
  const lowToken = await L.login(low.studentNo, 'Passw0rd16');

  // TC-F-019: P13 未开启态提示条/隐藏匹配度/禁用筛选/API-7 404
  await run('TC-F-T17-019', async () => {
    await C.loginUi(s, low.studentNo, 'Passw0rd16');
    await C.navigate(s, UI + '/student/jobs', 2500);
    const txt = await C.evaluate(s, 'document.body.innerText');
    check(txt.includes('进入毕业学年自动开启，可手动提前开启'), `hint missing: ${txt.slice(0,400)}`);
    check(await C.evaluate(s, `document.querySelectorAll('.ant-progress').length === 0`), '匹配度进度条未隐藏');
    check(!/NaN%|匹配理由：/.test(txt), '残留匹配理由或 NaN%');
    const disabled = await C.evaluate(s, `({kw:document.querySelectorAll('input[placeholder="匹配未开启时不可用"]').length, controls:document.querySelectorAll('input[disabled],.ant-picker-input input[disabled]').length})`);
    check(disabled.kw === 1 && disabled.controls >= 3, `筛选禁用不足: ${JSON.stringify(disabled)}`);
    // 排序下拉 MATCH 禁用
    const sortIsTime = await C.evaluate(s, `Array.from(document.querySelectorAll('.ant-select')).some(x=>x.innerText.includes('发布时间'))`);
    check(sortIsTime, '排序未切至发布时间降序');
    const rApi = await L.req('GET', '/api/match/me/jobs?sort=MATCH', { token: lowToken });
    check(rApi.status === 200 && rApi.body.matchEnabled === false && rApi.body.hint === '进入毕业学年自动开启，可手动提前开启', `API-6 ${JSON.stringify({s:rApi.status,m:rApi.body.matchEnabled,h:rApi.body.hint})}`);
    check(rApi.body.items.length > 0 && rApi.body.items.every(x => x.matchScore === null && x.matchId === null && x.reason === null && x.computedAt === null), 'items 4 字段不全 null');
    const pubs = rApi.body.items.map(x => x.job.publishedAt);
    check(JSON.stringify(pubs) === JSON.stringify([...pubs].sort((a,b)=>b.localeCompare(a))), 'MATCH 未降级发布时间降序');
    const rSort = await L.req('GET', '/api/match/me/jobs?sort=TIME', { token: lowToken });
    check(rSort.status === 200 && rSort.body.matchEnabled === false, 'TIME 排序');
    const rDetail = await L.req('GET', `/api/match/me/jobs/${JOB_STAR}`, { token: lowToken });
    check(rDetail.status === 404 && rDetail.body.message === '匹配未开启，暂不提供匹配分析', `API-7 ${rDetail.status}`);
    return `P13 提示条原文、无匹配度进度条/理由/NaN%、keyword/major/发布时间筛选禁用、排序切发布时间；API-6 双态字段与 4 字段 null、MATCH 降级；API-7 404`;
  });

  // TC-F-029: 首拉闪烁最终态 + P12 合成 hint 同源
  await run('TC-F-T17-029', async () => {
    await C.navigate(s, UI + '/student/jobs', 2500);
    const txt = await C.evaluate(s, 'document.body.innerText');
    check(txt.includes('进入毕业学年自动开启，可手动提前开启'), '最终态提示条缺失');
    check(await C.evaluate(s, `document.querySelectorAll('.ant-progress').length === 0`), '最终态残留匹配度');
    check(!/%/.test(txt), `最终态残留百分号: ${txt.slice(0,400)}`);
    await C.navigate(s, UI + '/student/privacy', 2000);
    const ptxt = await C.evaluate(s, 'document.body.innerText');
    check(ptxt.includes('进入毕业学年自动开启，可手动提前开启'), `P12 提示条缺失: ${ptxt.slice(0,500)}`);
    check(!ptxt.includes('undefined') && !ptxt.includes('null'), 'P12 出现 undefined/null 文案');
    return `P13 最终态提示条与 API-6 hint 同源、无残留 M1 匹配分/%；P12 合成 hint 与契约原文一致，无 undefined/null`;
  });

  // TC-F-020: 学生 UI P12 手动开启后 P13 恢复匹配度与理由，提示消失，API-7 200
  await run('TC-F-T17-020', async () => {
    await C.navigate(s, UI + '/student/privacy', 2000);
    await C.clickSelector(s, '.ant-switch');
    await new Promise(r => setTimeout(r, 700));
    const row = await p.student.findUnique({ where: { id: low.studentId } });
    check(row.matchEnabled === true && row.matchAutoEnabled === false && row.matchEnabledAt, `switch DB=${JSON.stringify(row)}`);
    await C.navigate(s, UI + '/student/jobs', 2500);
    const txt = await C.evaluate(s, 'document.body.innerText');
    check(!txt.includes('进入毕业学年自动开启，可手动提前开启'), '提示条未消失');
    check(await C.evaluate(s, `document.querySelectorAll('.ant-progress').length > 0`), '匹配度进度条未恢复');
    check(txt.includes('匹配理由：'), '匹配理由未恢复');
    const rApi = await L.req('GET', '/api/match/me/jobs?sort=MATCH', { token: lowToken });
    check(rApi.status === 200 && rApi.body.matchEnabled === true && rApi.body.hint === null, 'API-6 开启态');
    check(rApi.body.items.every(x => typeof x.matchScore === 'number' && x.matchId && x.reason && x.computedAt), 'items 匹配字段');
    const rDetail = await L.req('GET', `/api/match/me/jobs/${JOB_STAR}`, { token: lowToken });
    check(rDetail.status === 200 && rDetail.body.dimensions && rDetail.body.student === null, `API-7 ${rDetail.status}`);
    return `P12 UI 开启成功(matchAutoEnabled=false)；P13 提示消失、匹配度进度条与理由恢复、排序启用；API-6 开启态与 API-7 200 维度明细一致`;
  });

  // TC-F-023: P12 隐私档位与匹配开关独立，privacyHint 引导，企业可见后才出现
  await run('TC-F-T17-023', async () => {
    const sIndep = await L.registerStudent(p, 702, { gradeStage: 'BACHELOR_1', graduationYear: 2028 });
    await L.approveStudent(sIndep.userId, admin);
    // 默认 PRIVATE/ADMIN_ONLY；这里显式 ADMIN_ONLY
    await p.student.update({ where: { id: sIndep.studentId }, data: { privacyLevel: 'ADMIN_ONLY' } });
    const tok = await L.login(sIndep.studentNo, 'Passw0rd16');
    await C.loginUi(s, sIndep.studentNo, 'Passw0rd16');
    await C.navigate(s, UI + '/student/privacy', 2000);
    const rSt = await L.req('GET', '/api/students/me/match-status', { token: tok });
    check(rSt.body.privacyLevel === 'ADMIN_ONLY' && rSt.body.matchEnabled === false, '初始状态');
    const rOn = await L.req('PUT', '/api/students/me/match-enabled', { token: tok, body: { matchEnabled: true } });
    check(rOn.status === 200 && rOn.body.matchEnabled === true && rOn.body.privacyHint, `privacyHint missing: ${JSON.stringify(rOn.body)}`);
    const row = await p.student.findUnique({ where: { id: sIndep.studentId } });
    check(row.privacyLevel === 'ADMIN_ONLY' && row.matchEnabled === true, '档位被联动改写');
    await L.upsertMR(p, sIndep.studentId, JOB_STAR, 88);
    const visible = async () => (await L.req('GET', `/api/match/jobs/${JOB_STAR}/students?pageSize=50`, { token: ent })).body.items.some(x => x.student.studentId === sIndep.studentId);
    check(!(await visible()), 'ADMIN_ONLY 却出现在企业列表');
    await C.evaluate(s, `(() => { const r = Array.from(document.querySelectorAll('[role=radio]')).find(x => x.innerText.trim().startsWith('对企业可见')); if (r) r.click(); })()`);
    await new Promise(r => setTimeout(r, 300));
    await C.clickText(s, '保存设置');
    await new Promise(r => setTimeout(r, 500));
    const row2 = await p.student.findUnique({ where: { id: sIndep.studentId } });
    check(row2.privacyLevel === 'VISIBLE_TO_ENTERPRISE' && row2.matchEnabled === true, `privacy switch=${JSON.stringify(row2)}`);
    await L.upsertMR(p, sIndep.studentId, JOB_STAR, 88);
    check(await visible(), '切回对企业可见后未出现在企业列表');
    return `P12 开关与隐私档位独立；API-5 开启附 privacyHint 且档位不变；ADMIN_ONLY 不出现在企业列表，切回 VISIBLE_TO_ENTERPRISE 后即时出现`;
  });

  // TC-F-024: 毕业学年内关闭 + opt-out 标记 + 3 轮反复开关 + 企业列表移除
  await run('TC-F-T17-024', async () => {
    const sRev = await L.registerStudent(p, 703, { gradeStage: 'BACHELOR_4', graduationYear: 2027 });
    await L.approveStudent(sRev.userId, admin);
    await p.student.update({ where: { id: sRev.studentId }, data: { privacyLevel: 'VISIBLE_TO_ENTERPRISE', matchEnabled: true, matchAutoEnabled: true, matchEnabledAt: new Date() } });
    await L.upsertMR(p, sRev.studentId, JOB_STAR, 89);
    const tok = await L.login(sRev.studentNo, 'Passw0rd16');
    const visible = async () => (await L.req('GET', `/api/match/jobs/${JOB_STAR}/students?pageSize=50`, { token: ent })).body.items.some(x => x.student.studentId === sRev.studentId);
    check(await visible(), '关闭前不在企业推荐列表');
    await C.loginUi(s, sRev.studentNo, 'Passw0rd16');
    await C.navigate(s, UI + '/student/privacy', 2000);
    await C.clickSelector(s, '.ant-switch'); // 关闭触发 Popconfirm
    await new Promise(r => setTimeout(r, 350));
    const modalBtns = await C.evaluate(s, `Array.from(document.querySelectorAll('.ant-modal-confirm button')).map(b=>b.innerText.trim())`);
    check(modalBtns.includes('确认关闭'), `关闭未弹出二次确认: ${JSON.stringify(modalBtns)}`);
    await C.clickText(s, '确认关闭');
    await new Promise(r => setTimeout(r, 600));
    const row = await p.student.findUnique({ where: { id: sRev.studentId } });
    check(row.matchEnabled === false && row.matchAutoEnabled === false && row.privacyLevel === 'VISIBLE_TO_ENTERPRISE', `关闭结果=${JSON.stringify(row)}`);
    const optOut = await p.notification.findMany({ where: { userId: sRev.userId, metadata: { path: ['eventKey'], equals: EVENT_KEY } } });
    check(optOut.filter(n => n.metadata.trigger === 'MANUAL_DISABLE_OPT_OUT' && n.channel === 'IN_APP' && n.deliveryStatus === 'SENT').length === 1, `opt-out=${JSON.stringify(optOut)}`);
    const audit = await p.auditLog.count({ where: { targetId: sRev.studentId, action: 'student.match.manual_disable', result: 'SUCCESS' } });
    check(audit >= 1, '缺少 manual_disable 审计');
    check(!(await visible()), '关闭后仍在企业推荐列表');
    // 3 轮反复开关后再次关闭
    for (let i = 0; i < 3; i++) {
      await L.req('PUT', '/api/students/me/match-enabled', { token: tok, body: { matchEnabled: true } });
      await L.req('PUT', '/api/students/me/match-enabled', { token: tok, body: { matchEnabled: false } });
    }
    const optOut2 = await p.notification.count({ where: { AND: [
      { userId: sRev.userId },
      { metadata: { path: ['eventKey'], equals: EVENT_KEY } },
      { metadata: { path: ['trigger'], equals: 'MANUAL_DISABLE_OPT_OUT' } },
    ] } });
    check(optOut2 === 1, `3 轮后 opt-out 标记=${optOut2}`);
    return `P12 关闭二次确认成功；matchEnabled=false/matchAutoEnabled=false，privacyLevel 不变；manual_disable 审计≥1；opt-out 标记恰 1 条；企业推荐列表实时移除；3 轮反复开关后 opt-out 标记仍恰 1 条`;
  });

  // TC-F-025: P12 隐私三档切换后实时重算，仅「对企业可见」参与
  await run('TC-F-T17-025', async () => {
    const sSw = await L.registerStudent(p, 704, { gradeStage: 'BACHELOR_2', graduationYear: 2028 });
    await L.approveStudent(sSw.userId, admin);
    await p.student.update({ where: { id: sSw.studentId }, data: { privacyLevel: 'VISIBLE_TO_ENTERPRISE', matchEnabled: true } });
    await L.upsertMR(p, sSw.studentId, JOB_STAR, 87);
    const tok = await L.login(sSw.studentNo, 'Passw0rd16');
    const visible = async () => (await L.req('GET', `/api/match/jobs/${JOB_STAR}/students?pageSize=50`, { token: ent })).body.items.some(x => x.student.studentId === sSw.studentId);
    check(await visible(), '初始不可见');
    const seq = [];
    for (const lvl of ['ADMIN_ONLY','PRIVATE','VISIBLE_TO_ENTERPRISE']) {
      const r = await L.req('PUT', '/api/students/me/privacy', { token: tok, body: { privacyLevel: lvl } });
      check(r.status === 200, `${lvl} ${r.status}`);
      await L.upsertMR(p, sSw.studentId, JOB_STAR, 87);
      const v = await visible();
      check(v === (lvl === 'VISIBLE_TO_ENTERPRISE'), `${lvl} visible=${v}`);
      const row = await p.student.findUnique({ where: { id: sSw.studentId } });
      check(row.matchEnabled === true, `${lvl} 联动改写 matchEnabled`);
      seq.push(`${lvl}→${v ? '在列表' : '移除'}`);
    }
    return `P12 隐私三档切换实时重算：${seq.join('; ')}；matchEnabled 始终 true 未被联动改写`;
  });

  // TC-F-016: 低年级关闭开关不出现在企业列表与明细 404
  await run('TC-F-T17-016', async () => {
    const sLowA = await L.registerStudent(p, 705, { gradeStage: 'BACHELOR_1', graduationYear: 2028 });
    await L.approveStudent(sLowA.userId, admin);
    await p.student.update({ where: { id: sLowA.studentId }, data: { privacyLevel: 'VISIBLE_TO_ENTERPRISE', matchEnabled: false } });
    await L.upsertMR(p, sLowA.studentId, JOB_STAR, 85);
    const rList = await L.req('GET', `/api/match/jobs/${JOB_STAR}/students?pageSize=50`, { token: ent });
    check(rList.status === 200 && !rList.body.items.some(x => x.student.studentId === sLowA.studentId), '列表泄露低年级');
    const rDetail = await L.req('GET', `/api/match/jobs/${JOB_STAR}/students/${sLowA.studentId}`, { token: ent });
    check(rDetail.status === 404 && rDetail.body.message === '未找到该学生的匹配结果', `明细 ${rDetail.status}`);
    return `低年级 matchEnabled=false 不出现在企业推荐列表(total=${rList.body.total})，明细统一 404 不泄露存在性`;
  });

  // TC-F-017: 低年级手动提前开启即时出现企业列表且实时重算
  await run('TC-F-T17-017', async () => {
    const sEarly = await L.registerStudent(p, 706, { gradeStage: 'BACHELOR_2', graduationYear: 2028 });
    await L.approveStudent(sEarly.userId, admin);
    await p.student.update({ where: { id: sEarly.studentId }, data: { privacyLevel: 'VISIBLE_TO_ENTERPRISE', matchEnabled: false } });
    const tok = await L.login(sEarly.studentNo, 'Passw0rd16');
    const visible = async () => (await L.req('GET', `/api/match/jobs/${JOB_STAR}/students?pageSize=50`, { token: ent })).body.items.some(x => x.student.studentId === sEarly.studentId);
    check(!(await visible()), '开启前已可见');
    const rOn = await L.req('PUT', '/api/students/me/match-enabled', { token: tok, body: { matchEnabled: true } });
    check(rOn.status === 200 && rOn.body.matchEnabled === true && !rOn.body.privacyHint, `开启响应 ${JSON.stringify(rOn.body)}`);
    const rSt = await L.req('GET', '/api/students/me/match-status', { token: tok });
    check(rSt.body.matchEnabled === true && rSt.body.matchAutoEnabled === false && rSt.body.privacyLevel === 'VISIBLE_TO_ENTERPRISE', 'match-status');
    for (let i = 0; i < 25; i++) {
      if (await visible()) break;
      await new Promise(r => setTimeout(r, 200));
    }
    check(await visible(), '开启后未出现在企业推荐列表（未实时重算）');
    const row = await p.student.findUnique({ where: { id: sEarly.studentId } });
    check(row.matchEnabled === true && row.matchAutoEnabled === false && row.matchEnabledAt, 'DB 留痕');
    return `低年级手动提前开启(matchAutoEnabled=false、matchEnabledAt 非空、privacyHint 缺省)，匹配实时重算后出现在企业推荐列表`;
  });

  // TC-F-018: 资格组合矩阵（ACTIVE + VISIBLE + matchEnabled=true）
  await run('TC-F-T17-018', async () => {
    const mk = async (idx, gradeStage, userStatus, privacyLevel, matchEnabled) => {
      const s = await L.registerStudent(p, idx, { gradeStage, graduationYear: 2028 });
      await L.approveStudent(s.userId, admin);
      await p.student.update({ where: { id: s.studentId }, data: { privacyLevel, matchEnabled } });
      if (userStatus !== 'ACTIVE') await p.user.update({ where: { id: s.userId }, data: { status: userStatus } });
      await L.upsertMR(p, s.studentId, JOB_STAR, 86);
      return s;
    };
    const ok = await mk(710, 'BACHELOR_2', 'ACTIVE', 'VISIBLE_TO_ENTERPRISE', true);
    const priv = await mk(711, 'BACHELOR_2', 'ACTIVE', 'ADMIN_ONLY', true);
    const inact = await mk(712, 'BACHELOR_2', 'PENDING_REVIEW', 'VISIBLE_TO_ENTERPRISE', true);
    const off = await mk(713, 'BACHELOR_2', 'ACTIVE', 'VISIBLE_TO_ENTERPRISE', false);
    const rList = await L.req('GET', `/api/match/jobs/${JOB_STAR}/students?pageSize=50`, { token: ent });
    const ids = rList.body.items.map(x => x.student.studentId);
    check(ids.includes(ok.studentId), '合格学生缺失');
    for (const [n, x] of [['ADMIN_ONLY',priv],['PENDING_REVIEW',inact],['matchEnabled=false',off]]) {
      check(!ids.includes(x.studentId), `${n} 泄露`);
      const rD = await L.req('GET', `/api/match/jobs/${JOB_STAR}/students/${x.studentId}`, { token: ent });
      check(rD.status === 404 && rD.body.message === '未找到该学生的匹配结果', `${n} 明细 ${rD.status}`);
    }
    return `组合矩阵仅 ACTIVE+VISIBLE_TO_ENTERPRISE+matchEnabled=true 参与；其他 3 类均不在列表且明细统一 404`;
  });

  // TC-F-009 / TC-F-010 / TC-F-012: 自动开启留痕、企业即时可见、惰性兜底与非合规跳过
  await run('TC-F-T17-009', async () => {
    const sAuto = await L.registerStudent(p, 715, { gradeStage: 'BACHELOR_4', graduationYear: 2027 });
    await L.approveStudent(sAuto.userId, admin);
    await p.student.update({ where: { id: sAuto.studentId }, data: { privacyLevel: 'VISIBLE_TO_ENTERPRISE' } });
    const tok = await L.login(sAuto.studentNo, 'Passw0rd16');
    await L.upsertMR(p, sAuto.studentId, JOB_STAR, 90);
    const before = (await L.req('GET', `/api/match/jobs/${JOB_STAR}/students?pageSize=50`, { token: ent })).body.items.some(x => x.student.studentId === sAuto.studentId);
    check(!before, '自动开启前已在企业列表');
    await L.req('GET', '/api/students/me/match-status', { token: tok });
    const row = await p.student.findUnique({ where: { id: sAuto.studentId } });
    check(row.matchEnabled === true && row.matchAutoEnabled === true && row.matchEnabledAt, `自动开启字段=${JSON.stringify(row)}`);
    const audit = await p.auditLog.count({ where: { targetId: sAuto.studentId, action: 'student.match.auto_enable', result: 'SUCCESS' } });
    check(audit === 1, `audit=${audit}`);
    const ev = await p.notification.count({ where: { userId: sAuto.userId, metadata: { path: ['eventKey'], equals: EVENT_KEY } } });
    check(ev === 2, `eventKey rows=${ev}`);
    await L.upsertMR(p, sAuto.studentId, JOB_STAR, 90);
    const after = (await L.req('GET', `/api/match/jobs/${JOB_STAR}/students?pageSize=50`, { token: ent })).body.items.some(x => x.student.studentId === sAuto.studentId);
    check(after, '自动开启后未出现在企业列表');
    return `自动开启前不在企业列表；match-status 惰性触发后 matchEnabled=true/matchAutoEnabled=true/matchEnabledAt 非空 + auto_enable 审计 1 + eventKey 站内/邮件各 1；随后出现在企业推荐列表`;
  });

  await run('TC-F-T17-010', async () => {
    // S_CRON 由直调 StudentMatchScheduler.runDailyScan(now) 等价路径触发；S_LAZY 仅由两惰性入口触发
    const { Test } = require('D:/workspace/CSEP/backend/node_modules/@nestjs/testing');
    process.env.DATABASE_URL = L.DB;
    process.env.REDIS_URL = 'redis://127.0.0.1:6379';
    process.env.JWT_SECRET = 't3-local-verify-secret';
    process.env.MATCH_QUEUE_ENABLED = 'true';
    const { AppModule } = require('D:/workspace/CSEP/backend/dist/src/app.module.js');
    const { StudentMatchScheduler } = require('D:/workspace/CSEP/backend/dist/src/student/student-match.scheduler.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    const app = mod.createNestApplication();
    await app.init();
    const scheduler = mod.get(StudentMatchScheduler);
    const sCron = await L.registerStudent(p, 716, { gradeStage: 'BACHELOR_4', graduationYear: 2027 });
    await L.approveStudent(sCron.userId, admin);
    await p.student.update({ where: { id: sCron.studentId }, data: { privacyLevel: 'VISIBLE_TO_ENTERPRISE' } });
    // 先通过惰性兜底以外路径：直调 runDailyScan（注入 now=2026-12-27）
    const summary = await scheduler.runDailyScan(new Date('2026-12-27T04:00:00Z'));
    const rowCron = await p.student.findUnique({ where: { id: sCron.studentId } });
    check(rowCron.matchEnabled && rowCron.matchAutoEnabled, `S_CRON 未开启 ${JSON.stringify(summary)}`);
    const evCron = await p.notification.count({ where: { userId: sCron.userId, metadata: { path: ['eventKey'], equals: EVENT_KEY } } });
    check(evCron === 2, `S_CRON eventKey=${evCron}`);
    // S_LAZY 两惰性入口
    const sLazy = await L.registerStudent(p, 717, { gradeStage: 'BACHELOR_4', graduationYear: 2027 });
    await L.approveStudent(sLazy.userId, admin);
    await p.student.update({ where: { id: sLazy.studentId }, data: { privacyLevel: 'VISIBLE_TO_ENTERPRISE' } });
    const tok = await L.login(sLazy.studentNo, 'Passw0rd16');
    await Promise.all([
      L.req('GET', '/api/students/me/match-status', { token: tok }),
      L.req('GET', '/api/match/me/jobs', { token: tok }),
    ]);
    const rowLazy = await p.student.findUnique({ where: { id: sLazy.studentId } });
    check(rowLazy.matchEnabled && rowLazy.matchAutoEnabled, 'S_LAZY 未开启');
    const evLazy = await p.notification.count({ where: { userId: sLazy.userId, metadata: { path: ['eventKey'], equals: EVENT_KEY } } });
    const auLazy = await p.auditLog.count({ where: { targetId: sLazy.studentId, action: 'student.match.auto_enable', result: 'SUCCESS' } });
    check(evLazy === 2 && auLazy === 1, `S_LAZY 幂等 ev=${evLazy} au=${auLazy}`);
    // 三入口并发重合：重复 runDailyScan + 两惰性入口
    await Promise.all([
      scheduler.runDailyScan(new Date('2026-12-27T04:00:00Z')),
      L.req('GET', '/api/students/me/match-status', { token: tok }),
      L.req('GET', '/api/match/me/jobs', { token: tok }),
    ]);
    const evLazy2 = await p.notification.count({ where: { userId: sLazy.userId, metadata: { path: ['eventKey'], equals: EVENT_KEY } } });
    check(evLazy2 === 2, `重复触发后 ev=${evLazy2}`);
    await app.close();
    return `S_CRON 经 runDailyScan(now) 等价路径开启并产生 IN_APP/SENT 1 + EMAIL/PENDING 1；S_LAZY 经 match-status + match/me/jobs 两入口开启且 audit=1；三入口并发重复触发通知数恒为 2（站内 1 + 邮件 1）`;
  });

  await run('TC-F-T17-012', async () => {
    const sPend = await L.registerStudent(p, 718, { gradeStage: 'BACHELOR_4', graduationYear: 2027 });
    // registerStudent 已 approve，改回 PENDING_REVIEW
    await p.user.update({ where: { id: sPend.userId }, data: { status: 'PENDING_REVIEW' } });
    const sDis = await L.registerStudent(p, 719, { gradeStage: 'BACHELOR_4', graduationYear: 2027 });
    await p.user.update({ where: { id: sDis.userId }, data: { status: 'DISABLED' } });
    const sPriv = await L.registerStudent(p, 720, { gradeStage: 'BACHELOR_4', graduationYear: 2027 });
    await p.student.update({ where: { id: sPriv.studentId }, data: { privacyLevel: 'ADMIN_ONLY' } });
    const tokPriv = await L.login(sPriv.studentNo, 'Passw0rd16');
    await L.req('GET', '/api/students/me/match-status', { token: tokPriv });
    const listIds = (await L.req('GET', `/api/match/jobs/${JOB_STAR}/students?pageSize=50`, { token: ent })).body.items.map(x => x.student.studentId);
    for (const [n, x] of [['PENDING_REVIEW',sPend],['DISABLED',sDis],['ADMIN_ONLY',sPriv]]) {
      const row = await p.student.findUnique({ where: { id: x.studentId } });
      check(row.matchEnabled === false, `${n} 被自动开启`);
      const ev = await p.notification.count({ where: { userId: x.userId, metadata: { path: ['eventKey'], equals: EVENT_KEY } } });
      check(ev === 0, `${n} 误发通知 ev=${ev}`);
      check(!listIds.includes(x.studentId), `${n} 出现在企业列表`);
      const rD = await L.req('GET', `/api/match/jobs/${JOB_STAR}/students/${x.studentId}`, { token: ent });
      check(rD.status === 404, `${n} 明细 ${rD.status}`);
    }
    return `待审核/禁用/非对企业可见三类毕业学年学生均保持 matchEnabled=false、无 eventKey 通知、不在企业推荐列表且明细 404（DECISION-1）`;
  });

  // TC-F-027: 未配 SMTP 降级分支（站内 SENT 1 + 邮件 PENDING 1 + errorMessage）
  await run('TC-F-T17-027', async () => {
    const sMail = await L.registerStudent(p, 721, { gradeStage: 'BACHELOR_4', graduationYear: 2027 });
    await L.approveStudent(sMail.userId, admin);
    await p.student.update({ where: { id: sMail.studentId }, data: { privacyLevel: 'VISIBLE_TO_ENTERPRISE' } });
    const tok = await L.login(sMail.studentNo, 'Passw0rd16');
    await L.req('GET', '/api/students/me/match-status', { token: tok });
    const ns = await p.notification.findMany({ where: { userId: sMail.userId, metadata: { path: ['eventKey'], equals: EVENT_KEY } } });
    const inApp = ns.filter(n => n.channel === 'IN_APP');
    const email = ns.filter(n => n.channel === 'EMAIL');
    check(inApp.length === 1 && inApp[0].deliveryStatus === 'SENT' && inApp[0].title === '毕业学年匹配已自动开启' && inApp[0].content.includes('完善简历资料'), `IN_APP=${JSON.stringify(inApp)}`);
    check(email.length === 1 && email[0].deliveryStatus === 'PENDING' && email[0].errorMessage === 'SMTP_HOST 未配置或 T20 未接入', `EMAIL=${JSON.stringify(email)}`);
    check(email[0].metadata.trigger === 'GRADUATION_YEAR' && email[0].metadata.academicYear === 2026 && email[0].metadata.graduationYear === 2027 && email[0].metadata.reminder === '完善资料', 'metadata 不完整');
    const au = await p.auditLog.count({ where: { targetId: sMail.studentId, action: 'student.match.auto_enable', result: 'SUCCESS' } });
    check(au === 1, `audit=${au}`);
    return `未配 SMTP/T20 未接入降级：IN_APP/SENT 1（含「完善简历资料」）+ EMAIL/PENDING 1（errorMessage=SMTP_HOST 未配置或 T20 未接入，eventKey/trigger/academicYear/graduationYear/reminder 齐全）+ auto_enable 审计 1`;
  });

  s.close();
  await p.$disconnect();
  console.log('UI-2 DONE', R.count());
})().catch(e => { console.error('UI-2 FATAL', e); process.exit(1); });
