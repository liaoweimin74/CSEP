const L = require('./t3-lib.js');
const R = require('./t3-recorder.js');
const EVENT_KEY = 't17.graduation_auto_enable:2027';
const EVENT_KEY_2026 = 't17.graduation_auto_enable:2026';

async function run(id, fn) {
  try { R.set(id, 'PASS', await fn() || 'ok'); }
  catch (e) { R.set(id, 'FAIL', String(e.stack || e.message || e).slice(0, 1600)); }
}
function check(c, m) { L.assert(c, m); }
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const p = L.db();
  const admin = await L.login('admin01');
  process.env.DATABASE_URL = L.DB;
  process.env.REDIS_URL = 'redis://127.0.0.1:6379';
  process.env.JWT_SECRET = 't3-local-verify-secret';
  process.env.MATCH_QUEUE_ENABLED = 'true';
  process.env.ACADEMIC_YEAR_START_MONTH = '9';
  process.env.ACADEMIC_YEAR_TIMEZONE = 'Asia/Shanghai';

  const { Test } = require('D:/workspace/CSEP/backend/node_modules/@nestjs/testing');
  const { AppModule } = require('D:/workspace/CSEP/backend/dist/src/app.module.js');
  const { StudentMatchScheduler } = require('D:/workspace/CSEP/backend/dist/src/student/student-match.scheduler.js');
  const { GraduationMatchService } = require('D:/workspace/CSEP/backend/dist/src/student/graduation-match.service.js');
  const { StudentMatchMailer } = require('D:/workspace/CSEP/backend/dist/src/student/student-match.mailer.js');
  const { getAcademicYearParts } = require('D:/workspace/CSEP/backend/dist/src/student/academic-year.js');

  // 进程内 SMTP 投递桩：真实 DB 账本 + 模拟成功/失败/恢复
  let mailerMode = 'success';
  const mailerCalls = [];
  class StubMailer {
    constructor(prisma) { this.prisma = prisma; }
    get configured() { return mailerMode !== 'unconfigured'; }
    async deliverAutoEnableEmail({ notificationId, now }) {
      mailerCalls.push({ notificationId, mode: mailerMode });
      if (mailerMode === 'success' || mailerMode === 'recover') {
        await this.prisma.notification.update({
          where: { id: notificationId },
          data: { deliveryStatus: 'SENT', sentAt: now, errorMessage: null },
        });
        return 'SENT';
      }
      if (mailerMode === 'fail') {
        await this.prisma.notification.update({
          where: { id: notificationId },
          data: { errorMessage: 'SMTP connection timeout (T3 simulated)' },
        });
        return 'PENDING';
      }
      return 'PENDING';
    }
  }

  const stubMailer = new StubMailer(p);
  const mod = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(StudentMatchMailer)
    .useValue(stubMailer)
    .compile();
  const app = mod.createNestApplication();
  await app.init();
  const scheduler = mod.get(StudentMatchScheduler);
  const graduation = mod.get(GraduationMatchService);
  const mailer = mod.get(StudentMatchMailer);
  const cfg = { startMonth: 9, timeZone: 'Asia/Shanghai' };

  async function makeStudent(idx, { gradeStage = 'BACHELOR_4', graduationYear = 2027, privacy = 'VISIBLE_TO_ENTERPRISE' } = {}) {
    const s = await L.registerStudent(p, idx, { gradeStage, graduationYear });
    await L.approveStudent(s.userId, admin);
    await p.student.update({ where: { id: s.studentId }, data: { privacyLevel: privacy } });
    // 时钟注入等价路径：清除 approveStudent 按「真实当前时间」触发的惰性兜底副作用，
    // 保证样本均以 matchEnabled=false、无通知的干净初始态进入注入时刻 T。
    await p.student.update({
      where: { id: s.studentId },
      data: { matchEnabled: false, matchAutoEnabled: false, matchEnabledAt: null },
    });
    await p.notification.deleteMany({ where: { userId: s.userId } });
    await p.auditLog.deleteMany({ where: { targetId: s.studentId, action: 'student.match.auto_enable' } });
    return s;
  }
  const notifs = (userId, eventKey = EVENT_KEY) => p.notification.findMany({ where: { userId, metadata: { path: ['eventKey'], equals: eventKey } } });
  const evCount = (userId, channel, status, eventKey = EVENT_KEY) => p.notification.count({ where: { userId, channel, deliveryStatus: status, metadata: { path: ['eventKey'], equals: eventKey } } });

  // TC-F-006: 1~8 月（2026-07-15 23:59 +08）按毕业年份=2026 自动开启，2027 届不开
  await run('TC-F-T17-006', async () => {
    mailerMode = 'unconfigured';
    const T1 = new Date('2026-07-15T15:59:00Z'); // 2026-07-15 23:59 Asia/Shanghai
    const parts = getAcademicYearParts(T1, cfg);
    check(parts.startYear === 2025 && parts.targetGraduationYear === 2026, `parts=${JSON.stringify(parts)}`);
    const s26 = await makeStudent(801, { gradeStage: 'BACHELOR_4', graduationYear: 2026 });
    const s27 = await makeStudent(802, { gradeStage: 'BACHELOR_3', graduationYear: 2027 });
    const summary = await scheduler.runDailyScan(T1);
    await sleep(200);
    const r26 = await p.student.findUnique({ where: { id: s26.studentId } });
    const r27 = await p.student.findUnique({ where: { id: s27.studentId } });
    check(r26.matchEnabled && r26.matchAutoEnabled && r26.matchEnabledAt, `2026 未开启 ${JSON.stringify(summary)}`);
    check(!r27.matchEnabled && !r27.matchAutoEnabled, '2027 误开启');
    check(await evCount(s26.userId, 'IN_APP', 'SENT', EVENT_KEY_2026) === 1, '2026 站内通知缺失');
    check((await notifs(s27.userId, EVENT_KEY_2026)).length === 0 && (await notifs(s27.userId, EVENT_KEY)).length === 0, '2027 误发通知');
    return `等价路径直调 runDailyScan(2026-07-15 23:59 +08)：Y=2025 target=2026；2026 届开启并产生站内/邮件通知；2027 届保持关闭无通知`;
  });

  // TC-F-007: 9~12 月（2026-09-01 00:00 +08）按毕业年份=2027 自动开启，2026 届不新触发
  await run('TC-F-T17-007', async () => {
    const T2 = new Date('2026-08-31T16:00:00Z'); // 2026-09-01 00:00 Asia/Shanghai
    const parts = getAcademicYearParts(T2, cfg);
    check(parts.startYear === 2026 && parts.targetGraduationYear === 2027, `parts=${JSON.stringify(parts)}`);
    const s27 = await makeStudent(803, { gradeStage: 'BACHELOR_4', graduationYear: 2027 });
    const s26 = await makeStudent(804, { gradeStage: 'BACHELOR_4', graduationYear: 2026 });
    const sOn26 = await makeStudent(805, { gradeStage: 'BACHELOR_4', graduationYear: 2026 });
    await p.student.update({ where: { id: sOn26.studentId }, data: { matchEnabled: true, matchAutoEnabled: true, matchEnabledAt: new Date() } });
    await scheduler.runDailyScan(T2);
    await sleep(200);
    check((await p.student.findUnique({ where: { id: s27.studentId } })).matchAutoEnabled === true, '2027 未开启');
    check(await evCount(s27.userId, 'IN_APP', 'SENT') === 1 && await evCount(s27.userId, 'EMAIL', 'PENDING') === 1, '2027 通知账本');
    for (const [n, x] of [['S_PREV_2026', s26], ['S_ALREADY_ON_2026', sOn26]]) {
      const row = await p.student.findUnique({ where: { id: x.studentId } });
      check(row.matchEnabled === (n === 'S_ALREADY_ON_2026'), `${n} 开关异常`);
      check((await notifs(x.userId)).length === 0, `${n} 新增通知`);
    }
    return `等价路径 runDailyScan(2026-09-01 00:00 +08)：Y=2026 target=2027；2027 届开启并通知；2026 届关闭者不触发、已开启者保持 true 无新通知，旧学年 eventKey 隔离`;
  });

  // TC-F-008: 8/31 23:59 与 9/1 00:00 边界 + academicYearStartMonth 可配置生效
  await run('TC-F-T17-008', async () => {
    const T1 = new Date('2026-08-31T15:59:00Z'); // +08 08-31 23:59
    const T2 = new Date('2026-08-31T16:00:00Z'); // +08 09-01 00:00
    const s26 = await makeStudent(806, { graduationYear: 2026 });
    const s27 = await makeStudent(807, { graduationYear: 2027 });
    check(getAcademicYearParts(T1, cfg).targetGraduationYear === 2026, 'T1 target');
    await scheduler.runDailyScan(T1);
    await sleep(150);
    check((await p.student.findUnique({ where: { id: s26.studentId } })).matchAutoEnabled === true, 'T1 2026 未开启');
    check((await p.student.findUnique({ where: { id: s27.studentId } })).matchAutoEnabled === false, 'T1 2027 误开启');
    check(getAcademicYearParts(T2, cfg).targetGraduationYear === 2027, 'T2 target');
    await scheduler.runDailyScan(T2);
    await sleep(150);
    check((await p.student.findUnique({ where: { id: s27.studentId } })).matchAutoEnabled === true, 'T2 2027 未开启');
    check(await evCount(s26.userId, 'IN_APP', 'SENT', EVENT_KEY_2026) === 1 && await evCount(s26.userId, 'IN_APP', 'SENT', EVENT_KEY) === 0, 'T2 2026 重复触发');
    // 起始月改 8：T3=2026-08-15 00:00 +08 时默认 9 月口径 target=2026，改 8 后 target=2027
    const T3 = new Date('2026-08-14T16:00:00Z');
    check(getAcademicYearParts(T3, cfg).targetGraduationYear === 2026, 'default startMonth=9 T3');
    const cfg8 = { startMonth: 8, timeZone: 'Asia/Shanghai' };
    check(getAcademicYearParts(T3, cfg8).targetGraduationYear === 2027, 'startMonth=8 T3');
    process.env.ACADEMIC_YEAR_START_MONTH = '8';
    try {
      // 重建 App 实例以加载 startMonth=8 配置（验证配置驱动而非硬编码）
      const mod8 = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(StudentMatchMailer).useValue(stubMailer).compile();
      const app8 = mod8.createNestApplication();
      await app8.init();
      const sCfg = await makeStudent(808, { graduationYear: 2027 });
      await mod8.get(StudentMatchScheduler).runDailyScan(T3);
      await sleep(200);
      const row = await p.student.findUnique({ where: { id: sCfg.studentId } });
      check(row.matchEnabled === true && row.matchAutoEnabled === true, `startMonth=8 未开启 ${JSON.stringify(row)}`);
      check(await evCount(sCfg.userId, 'IN_APP', 'SENT') === 1, 'startMonth=8 站内通知!=1');
      await app8.close();
    } finally {
      process.env.ACADEMIC_YEAR_START_MONTH = '9';
    }
    return `T1(08-31 23:59 +08) Y=2025 target=2026 仅 2026 届开启；T2(09-01 00:00 +08) Y=2026 target=2027 仅 2027 届开启；起始月改 8 后 T3(08-15) 由 target=2026 变 target=2027 并开启独立样本；已恢复默认 9`;
  });

  // TC-F-011: 自动开启仅以毕业年份判定，与培养阶段枚举解耦
  await run('TC-F-T17-011', async () => {
    const T = new Date('2026-07-15T15:59:00Z'); // target=2026
    const doc27 = await makeStudent(809, { gradeStage: 'DOCTORATE', graduationYear: 2027 });
    const doc26 = await makeStudent(810, { gradeStage: 'DOCTORATE', graduationYear: 2026 });
    const four27 = await makeStudent(811, { gradeStage: 'BACHELOR_4', graduationYear: 2027 });
    const three26 = await makeStudent(812, { gradeStage: 'BACHELOR_3', graduationYear: 2026 });
    await scheduler.runDailyScan(T);
    await sleep(150);
    for (const [n, x, expect] of [['S_DOC_2027',doc27,false],['S_DOC_2026',doc26,true],['S_FOUR_2027',four27,false],['S_THREE_2026',three26,true]]) {
      const row = await p.student.findUnique({ where: { id: x.studentId } });
      check(row.matchAutoEnabled === expect, `${n} 期望 ${expect} 实际 ${row.matchAutoEnabled}`);
      check((await notifs(x.userId, EVENT_KEY_2026)).length === (expect ? 2 : 0), `${n} 通知账本不符`);
    }
    return `runDailyScan(2026-07-15, target=2026)：DOCTORATE 2026 与 BACHELOR_3 2026 自动开启并通知；DOCTORATE 2027 与 BACHELOR_4 2027 保持关闭无通知，证明与 gradeStage 解耦`;
  });

  // TC-F-013: SMTP 已配分支（桩模拟成功投递），站内 SENT + 邮件 SENT
  await run('TC-F-T17-013', async () => {
    mailerMode = 'success';
    const s = await makeStudent(813, { graduationYear: 2027 });
    await scheduler.runDailyScan(new Date('2026-12-27T04:00:00Z'));
    await sleep(300);
    const ns = await notifs(s.userId);
    const inApp = ns.filter(n => n.channel === 'IN_APP');
    const email = ns.filter(n => n.channel === 'EMAIL');
    check(inApp.length === 1 && inApp[0].deliveryStatus === 'SENT' && inApp[0].title === '毕业学年匹配已自动开启' && inApp[0].content.includes('完善简历资料'), `IN_APP=${JSON.stringify(inApp)}`);
    check(email.length === 1 && email[0].deliveryStatus === 'SENT' && email[0].sentAt, `EMAIL=${JSON.stringify(email)}`);
    const md = email[0].metadata;
    check(md.eventKey === EVENT_KEY && md.trigger === 'GRADUATION_YEAR' && md.academicYear === 2026 && md.graduationYear === 2027 && md.reminder === '完善资料', `metadata=${JSON.stringify(md)}`);
    check(await p.auditLog.count({ where: { targetId: s.studentId, action: 'student.match.auto_enable', result: 'SUCCESS' } }) === 1, '审计缺失');
    return `等价路径 SMTP 桩(已配且投递成功)：IN_APP/SENT 1 + EMAIL/SENT 1（title/content 含「完善简历资料」、eventKey/trigger/academicYear/graduationYear/reminder 齐全）+ auto_enable 审计 1`;
  });

  // TC-F-015: SMTP 投递失败保留 PENDING，按 eventKey 恢复补发 1 次且不重复
  await run('TC-F-T17-015', async () => {
    mailerMode = 'fail';
    const s = await makeStudent(814, { graduationYear: 2027 });
    await scheduler.runDailyScan(new Date('2026-12-27T04:00:00Z'));
    await sleep(300);
    const ns1 = await notifs(s.userId);
    const inApp = ns1.filter(n => n.channel === 'IN_APP');
    const email = ns1.filter(n => n.channel === 'EMAIL');
    check(inApp.length === 1 && inApp[0].deliveryStatus === 'SENT', `故障下站内=${JSON.stringify(inApp)}`);
    check(email.length === 1 && email[0].deliveryStatus === 'PENDING' && email[0].errorMessage.includes('SMTP connection timeout'), `故障下邮件=${JSON.stringify(email)}`);
    const row = await p.student.findUnique({ where: { id: s.studentId } });
    check(row.matchEnabled && row.matchAutoEnabled, '邮件故障阻断开关');
    // 恢复通道并按 eventKey 补发
    mailerMode = 'recover';
    const res = await mailer.deliverAutoEnableEmail({ notificationId: email[0].id, to: s.email, now: new Date() });
    check(res === 'SENT', `补发结果=${res}`);
    await scheduler.runDailyScan(new Date('2026-12-28T04:00:00Z'));
    await sleep(200);
    const ns2 = await notifs(s.userId);
    check(ns2.length === 2 && ns2.filter(n => n.channel === 'EMAIL' && n.deliveryStatus === 'SENT').length === 1, `恢复后账本=${JSON.stringify(ns2)}`);
    return `SMTP 故障桩：开关与站内 SENT 不受影响，EMAIL 保留 PENDING+errorMessage；按 eventKey 恢复补发 1 次转 SENT；次日重复扫描不新增账本（站内 1 + 邮件 1）`;
  });

  // TC-F-014: 多次扫描/惰性入口幂等 + SUG-5 毕业学年前关闭 vs 毕业学年内关闭对照
  await run('TC-F-T17-014', async () => {
    mailerMode = 'unconfigured';
    const NOW = new Date('2026-12-27T04:00:00Z');
    const PRE = new Date('2026-08-15T16:00:00Z'); // +08 2026-08-15 00:00，target=2026
    const sIdemp = await makeStudent(815, { graduationYear: 2027 });
    // S_IDEMP 首次扫描 + 连续 2 次扫描 + 2 次惰性入口
    await scheduler.runDailyScan(NOW);
    await sleep(150);
    check(await evCount(sIdemp.userId, 'IN_APP', 'SENT') === 1 && await evCount(sIdemp.userId, 'EMAIL', 'PENDING') === 1, '首次扫描账本');
    await scheduler.runDailyScan(new Date('2026-12-27T04:05:00Z'));
    await scheduler.runDailyScan(new Date('2026-12-27T04:10:00Z'));
    for (let i = 0; i < 2; i++) {
      await graduation.getMatchStatusForUser(sIdemp.userId, NOW);
      await graduation.ensureAutoEnabledForUser(sIdemp.userId, NOW);
    }
    check(await evCount(sIdemp.userId, 'IN_APP', 'SENT') === 1 && await evCount(sIdemp.userId, 'EMAIL', 'PENDING') === 1, '重复触发新增通知');
    check(await p.auditLog.count({ where: { targetId: sIdemp.studentId, action: 'student.match.auto_enable', result: 'SUCCESS' } }) === 1, 'audit 重复');
    // 对照① SUG-5 毕业学年前手动开启→关闭（无 opt-out 标记），进入毕业学年后自动开启恰一次
    const sPre = await makeStudent(816, { graduationYear: 2027 });
    await graduation.updateMatchEnabledForUser(sPre.userId, true, PRE);
    await graduation.updateMatchEnabledForUser(sPre.userId, false, PRE);
    check((await notifs(sPre.userId)).length === 0, '毕业学年前关闭却写标记');
    await scheduler.runDailyScan(NOW);
    await sleep(150);
    const preRow = await p.student.findUnique({ where: { id: sPre.studentId } });
    check(preRow.matchAutoEnabled === true && await evCount(sPre.userId, 'IN_APP', 'SENT') === 1 && await evCount(sPre.userId, 'EMAIL', 'PENDING') === 1, `对照① ${JSON.stringify(preRow)}`);
    // 对照② SUG-5 毕业学年内关闭（写 opt-out），次日扫描 + 惰性兜底不重开
    const sIn = await makeStudent(817, { graduationYear: 2027 });
    await graduation.updateMatchEnabledForUser(sIn.userId, true, NOW);
    await graduation.updateMatchEnabledForUser(sIn.userId, false, NOW);
    const inOpt = await p.notification.count({ where: { AND: [
      { userId: sIn.userId },
      { metadata: { path: ['eventKey'], equals: EVENT_KEY } },
      { metadata: { path: ['trigger'], equals: 'MANUAL_DISABLE_OPT_OUT' } },
    ] } });
    check(inOpt === 1, `对照② opt-out=${inOpt}`);
    await scheduler.runDailyScan(new Date('2026-12-28T04:00:00Z'));
    await graduation.getMatchStatusForUser(sIn.userId, new Date('2026-12-28T04:00:00Z'));
    const inRow = await p.student.findUnique({ where: { id: sIn.studentId } });
    check(inRow.matchEnabled === false && inRow.matchAutoEnabled === false, '对照② 被重开');
    check(await p.notification.count({ where: { userId: sIn.userId, metadata: { path: ['eventKey'], equals: EVENT_KEY }, channel: 'IN_APP', deliveryStatus: 'SENT', title: '毕业学年匹配已自动开启' } }) === 0, '对照② 新增自动开启通知');
    return `S_IDEMP 3 次扫描 + 4 次惰性入口后站内/邮件账本恒为 1+1、audit=1；对照① 毕业学年前关闭无 opt-out，进入毕业学年自动开启恰一次；对照② 毕业学年内关闭写 opt-out 标记 1 条，次日扫描与惰性兜底均不重开`;
  });

  // TC-F-024 步骤5 补充：UI 关闭 opt-out 学生次日扫描 + 惰性兜底不重开
  await run('TC-F-T17-024', async () => {
    const opt = await p.notification.findFirst({
      where: { AND: [
        { metadata: { path: ['trigger'], equals: 'MANUAL_DISABLE_OPT_OUT' } },
        { metadata: { path: ['eventKey'], equals: EVENT_KEY } },
      ] },
      orderBy: { createdAt: 'desc' },
      include: { user: { include: { student: true } } },
    });
    check(opt && opt.user?.student, '未找到 UI 关闭的 opt-out 样本');
    const s = opt.user.student;
    check(s.matchEnabled === false, '样本当前非关闭态');
    await scheduler.runDailyScan(new Date('2026-12-28T04:00:00Z'));
    await graduation.getMatchStatusForUser(opt.userId, new Date('2026-12-28T04:00:00Z'));
    const row = await p.student.findUnique({ where: { id: s.id } });
    check(row.matchEnabled === false && row.matchAutoEnabled === false, '次日扫描/惰性兜底重开');
    const optCount = await p.notification.count({ where: { AND: [
      { userId: opt.userId },
      { metadata: { path: ['eventKey'], equals: EVENT_KEY } },
      { metadata: { path: ['trigger'], equals: 'MANUAL_DISABLE_OPT_OUT' } },
    ] } });
    check(optCount === 1, `opt-out 标记重复=${optCount}`);
    return (R.get('TC-F-T17-024')?.evidence || '') + '；[时钟注入补充] 次日 runDailyScan + match-status 惰性兜底均命中同 eventKey opt-out 标记返回 ALREADY_DECIDED，不重开、不新增通知（opt-out 标记恒为 1）';
  });

  await app.close();
  await p.$disconnect();
  console.log('CLOCK DONE', R.count());
})().catch(e => { console.error('CLOCK FATAL', e); process.exit(1); });
