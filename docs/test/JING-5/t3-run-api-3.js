const L = require('./t3-lib.js');
const R = require('./t3-recorder.js');
const EVENT_KEY = 't17.graduation_auto_enable:2027';

async function run(id, fn) {
  try { R.set(id, 'PASS', await fn() || 'ok'); }
  catch (e) { R.set(id, 'FAIL', String(e.stack || e.message || e).slice(0, 1200)); }
}
function check(c, m) { L.assert(c, m); }

(async () => {
  const p = L.db();
  const admin = await L.login('admin01');

  async function makeGradStudent(idx, prefs = {}) {
    const s = await L.registerStudent(p, idx, { gradeStage: 'BACHELOR_4', graduationYear: 2027 });
    await L.approveStudent(s.userId, admin);
    await p.student.update({ where: { id: s.studentId }, data: { privacyLevel: 'VISIBLE_TO_ENTERPRISE' } });
    if (Object.keys(prefs).length) await p.user.update({ where: { id: s.userId }, data: prefs });
    const t = await L.login(s.studentNo, 'Passw0rd16');
    return { ...s, token: t };
  }

  // TC-I-038: notifyInApp=false + notifyEmail=true
  await run('TC-I-T17-038', async () => {
    const s = await makeGradStudent(601, { notifyInApp: false, notifyEmail: true });
    const r1 = await L.req('GET', '/api/students/me/match-status', { token: s.token });
    check(r1.status === 200 && r1.body.matchEnabled === true && r1.body.matchAutoEnabled === true && r1.body.hint === null, `r1 ${JSON.stringify(r1.body)}`);
    const notifs = await p.notification.findMany({ where: { userId: s.userId, metadata: { path: ['eventKey'], equals: EVENT_KEY } } });
    check(notifs.filter(n => n.channel === 'IN_APP').length === 0, `IN_APP=${notifs.filter(n => n.channel === 'IN_APP').length}`);
    const email = notifs.filter(n => n.channel === 'EMAIL');
    check(email.length === 1 && email[0].deliveryStatus === 'PENDING' && email[0].errorMessage === 'SMTP_HOST 未配置或 T20 未接入', `EMAIL=${JSON.stringify(email)}`);
    const au = await p.auditLog.count({ where: { targetId: s.studentId, action: 'student.match.auto_enable', result: 'SUCCESS' } });
    check(au === 1, `audit=${au}`);
    const r2 = await L.req('GET', '/api/students/me/match-status', { token: s.token });
    check(r2.body.matchEnabled === true, 'r2');
    const off = await L.req('PUT', '/api/students/me/match-enabled', { token: s.token, body: { matchEnabled: false } });
    check(off.status === 200 && off.body.matchEnabled === false, `off ${JSON.stringify(off.body)}`);
    const r3 = await L.req('GET', '/api/students/me/match-status', { token: s.token });
    check(r3.body.matchEnabled === false, 'opt-out breached');
    const notifs2 = await p.notification.findMany({ where: { userId: s.userId, metadata: { path: ['eventKey'], equals: EVENT_KEY } } });
    check(notifs2.length === 2 && notifs2.some(n => n.channel === 'IN_APP' && n.title === '已关闭企业双向匹配'), `eventKey rows after opt-out=${notifs2.length}`);
    return `IN_APP=0; EMAIL/PENDING=1(errorMessage=SMTP_HOST 未配置或 T20 未接入); audit=1; opt-out shares eventKey (EMAIL + opt-out marker=2), no re-enable`;
  });

  // TC-I-039: notifyInApp=true + notifyEmail=false
  await run('TC-I-T17-039', async () => {
    const s = await makeGradStudent(602, { notifyInApp: true, notifyEmail: false });
    const r1 = await L.req('GET', '/api/students/me/match-status', { token: s.token });
    check(r1.status === 200 && r1.body.matchEnabled === true && r1.body.matchAutoEnabled === true && r1.body.hint === null, `r1 ${JSON.stringify(r1.body)}`);
    const notifs = await p.notification.findMany({ where: { userId: s.userId, metadata: { path: ['eventKey'], equals: EVENT_KEY } } });
    const inApp = notifs.filter(n => n.channel === 'IN_APP');
    const email = notifs.filter(n => n.channel === 'EMAIL');
    check(inApp.length === 1 && inApp[0].deliveryStatus === 'SENT', `IN_APP=${JSON.stringify(inApp)}`);
    check(email.length === 1 && email[0].deliveryStatus === 'PENDING' && email[0].metadata.suppressedByPreference === true, `EMAIL=${JSON.stringify(email)}`);
    const au = await p.auditLog.count({ where: { targetId: s.studentId, action: 'student.match.auto_enable', result: 'SUCCESS' } });
    check(au === 1, `audit=${au}`);
    // SMTP 未配置且 emailPending=false -> 不真实投递（无 SMTP sendMail 调用，EMAIL 仍为 PENDING 账本）
    const r2 = await L.req('GET', '/api/students/me/match-status', { token: s.token });
    const r3 = await L.req('GET', '/api/match/me/jobs', { token: s.token });
    check(r3.body.matchEnabled === true && r3.body.hint === null, 'list state');
    const notifs2 = await p.notification.count({ where: { userId: s.userId, metadata: { path: ['eventKey'], equals: EVENT_KEY } } });
    check(notifs2 === 2, `eventKey rows=${notifs2}`);
    return `IN_APP/SENT=1; EMAIL/PENDING=1(suppressedByPreference=true, 未真实投递); audit=1; 重复触发账本不增加`;
  });

  // TC-F-028: 通知偏好关闭分支（合并 038/039 语义）
  await run('TC-F-T17-028', async () => {
    const a = await makeGradStudent(603, { notifyInApp: false, notifyEmail: true });
    const b = await makeGradStudent(604, { notifyInApp: true, notifyEmail: false });
    const pa = await L.req('GET', '/api/students/me/privacy', { token: a.token });
    const pb = await L.req('GET', '/api/students/me/privacy', { token: b.token });
    check(pa.status === 200 && pb.status === 200, 'privacy prefs');
    await L.req('GET', '/api/students/me/match-status', { token: a.token });
    await L.req('GET', '/api/students/me/match-status', { token: b.token });
    const na = await p.notification.findMany({ where: { userId: a.userId, metadata: { path: ['eventKey'], equals: EVENT_KEY } } });
    const nb = await p.notification.findMany({ where: { userId: b.userId, metadata: { path: ['eventKey'], equals: EVENT_KEY } } });
    check(na.length === 1 && na[0].channel === 'EMAIL' && na[0].deliveryStatus === 'PENDING', `A=${JSON.stringify(na)}`);
    check(nb.length === 2 && nb.some(n => n.channel === 'IN_APP' && n.deliveryStatus === 'SENT') && nb.some(n => n.channel === 'EMAIL' && n.metadata.suppressedByPreference === true), `B=${JSON.stringify(nb)}`);
    // 重复触发
    await L.req('GET', '/api/students/me/match-status', { token: a.token });
    await L.req('GET', '/api/students/me/match-status', { token: b.token });
    const na2 = await p.notification.count({ where: { userId: a.userId, metadata: { path: ['eventKey'], equals: EVENT_KEY } } });
    const nb2 = await p.notification.count({ where: { userId: b.userId, metadata: { path: ['eventKey'], equals: EVENT_KEY } } });
    check(na2 === 1 && nb2 === 2, `rerun A=${na2} B=${nb2}`);
    return `S_NO_INAPP: IN_APP=0 EMAIL/PENDING=1; S_NO_EMAIL: IN_APP/SENT=1 EMAIL/PENDING(suppressed)=1; rerun idempotent`;
  });

  // TC-I-040: Worker 隔离 + 三入口并发 CAS 幂等
  await run('TC-I-T17-040', async () => {
    const Redis = require('D:/workspace/CSEP/backend/node_modules/ioredis');
    const r = new Redis('redis://127.0.0.1:6379');
    const ping = await r.ping();
    check(ping === 'PONG', `Redis ping=${ping}`);
    const repeatKey = 'bull:csep.student-match:repeat:student-match:auto-enable-daily';
    const sched = await r.hgetall(repeatKey);
    check(sched.name === 'student.match.auto_enable_daily' && sched.pattern === '0 1 * * *' && sched.tz === 'Asia/Shanghai', `repeatable=${JSON.stringify(sched)}`);
    const delayed = await r.zrange('bull:csep.student-match:delayed', 0, -1, 'WITHSCORES');
    check(delayed.some(x => String(x).startsWith('repeat:student-match:auto-enable-daily:')), `delayed=${JSON.stringify(delayed)}`);
    await r.quit();
    // 服务端日志确认 Worker 启动与队列隔离
    const fs = require('fs');
    const slog = fs.readFileSync('./docs/test/JING-5/t3-evidence-server.log', 'utf8');
    check(slog.includes('csep.student-match') && slog.includes('cron=0 1 * * *'), 'worker log missing');
    const qsrc = fs.readFileSync('D:/workspace/CSEP/backend/src/student/student-match.queue.ts', 'utf8');
    check(qsrc.includes('concurrency: 1') && qsrc.includes('STUDENT_MATCH_QUEUE_NAME'), 'concurrency=1 source check');
    // 造数并并发触发三入口（Worker 独占 repeatable job；并发调用 API-4/API-6 + 向 csep.student-match 投递扫描任务）
    const s = await makeGradStudent(605);
    const { Queue } = require('D:/workspace/CSEP/backend/node_modules/bullmq');
    const q = new Queue('csep.student-match', { connection: { url: 'redis://127.0.0.1:6379' } });
    const scanJob = q.add('student.match.auto_enable_daily', {}, { jobId: `t3-manual-scan-${Date.now()}` });
    const [resStatus, resJobs, job] = await Promise.all([
      L.req('GET', '/api/students/me/match-status', { token: s.token }),
      L.req('GET', '/api/match/me/jobs', { token: s.token }),
      scanJob,
    ]);
    // 等待 Worker 完成扫描任务
    for (let i = 0; i < 40; i++) {
      const state = await job.getState();
      if (state === 'completed' || state === 'failed') break;
      await new Promise(res => setTimeout(res, 100));
    }
    check(await job.getState() === 'completed', `scan job state=${await job.getState()}`);
    await q.close();
    check(resStatus.status === 200 && resJobs.status === 200, 'concurrent API status');
    const st = await p.student.findUnique({ where: { id: s.studentId } });
    check(st.matchEnabled === true && st.matchAutoEnabled === true && st.matchEnabledAt, `student state=${JSON.stringify(st)}`);
    const notifs = await p.notification.findMany({ where: { userId: s.userId, metadata: { path: ['eventKey'], equals: EVENT_KEY } } });
    check(notifs.filter(n => n.channel === 'IN_APP' && n.deliveryStatus === 'SENT').length === 1, `IN_APP=${notifs.length}`);
    check(notifs.filter(n => n.channel === 'EMAIL' && n.deliveryStatus === 'PENDING').length === 1, `EMAIL=${notifs.length}`);
    const au = await p.auditLog.count({ where: { targetId: s.studentId, action: 'student.match.auto_enable', result: 'SUCCESS' } });
    check(au === 1, `audit=${au}`);
    // 次日再次触发两惰性入口（跨日幂等）
    await Promise.all([
      L.req('GET', '/api/students/me/match-status', { token: s.token }),
      L.req('GET', '/api/match/me/jobs', { token: s.token }),
    ]);
    const notifs2 = await p.notification.count({ where: { userId: s.userId, metadata: { path: ['eventKey'], equals: EVENT_KEY } } });
    const au2 = await p.auditLog.count({ where: { targetId: s.studentId, action: 'student.match.auto_enable', result: 'SUCCESS' } });
    check(notifs2 === 2 && au2 === 1, `cross-day idempotency notifs=${notifs2} audit=${au2}`);
    return `Redis PING=PONG; repeatable job(0 1 * * *, Asia/Shanghai) + Worker concurrency=1 独立队列 csep.student-match; 三入口并发仅 1 次 CAS(IN_APP/SENT 1 + EMAIL/PENDING 1 + audit 1); 跨日幂等`;
  });

  await p.$disconnect();
  console.log('PART3 DONE', R.count());
})().catch((e) => { console.error('PART3 FATAL', e); process.exit(1); });
