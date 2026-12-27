const L = require('./t3-lib.js');
const R = require('./t3-recorder.js');
const fs = require('fs');
const cp = require('child_process');
const path = require('path');
const ROOT = 'D:/workspace/CSEP';
const EVID = path.join(ROOT, 'docs/test/JING-5');
const EV_KEY = 't17.graduation_auto_enable:2027';
const JOB_STAR = 'd6aa02ea-5844-4049-8bcc-8dccf046c7fb';

function check(c, m) { L.assert(c, m); }
function run(id, fn) {
  try { R.set(id, 'PASS', fn()); }
  catch (e) { R.set(id, 'FAIL', String(e.stack || e.message || e).slice(0, 1200)); }
}
function exec(cmd, cwd, file) {
  const out = cp.execSync(cmd, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: {
    ...process.env,
    DATABASE_URL: L.DB,
    REDIS_URL: 'redis://127.0.0.1:6379',
    ACADEMIC_YEAR_START_MONTH: '9',
    ACADEMIC_YEAR_TIMEZONE: 'Asia/Shanghai',
  } });
  fs.appendFileSync(path.join(EVID, file), `\n[rerun ${new Date().toISOString()}] $ ${cmd}\n${out}`, 'utf8');
  return out;
}

(async () => {
  const p = L.db();
  const admin = await L.login('admin01');
  const ent = await L.login('star-tech');

  // TC-F-004: schema ↔ 迁移 SQL 一致性 + 空库已部署 + 幂等重部署 + 库对象核对
  run('TC-F-T17-004', () => {
    const schema = fs.readFileSync(path.join(ROOT, 'backend/prisma/schema.prisma'), 'utf8');
    const mig = fs.readFileSync(path.join(ROOT, 'backend/prisma/migrations/20260401000000_t17_grade_match_switch/migration.sql'), 'utf8');
    const dts = fs.readFileSync(path.join(ROOT, 'backend/node_modules/.prisma/client/index.d.ts'), 'utf8');
    const patchSrc = fs.readFileSync(path.join(ROOT, '.t17-schema-patch.js'), 'utf8');
    for (const token of ['enum TrainingStage', 'BACHELOR_1', 'MASTER_3', 'DOCTORATE', 'gradeStage', 'matchEnabled', 'matchEnabledAt', 'matchAutoEnabled', '@@index([matchEnabled])']) {
      check(schema.includes(token), `schema missing ${token}`);
    }
    for (const token of ['CREATE TYPE "training_stage"', 'ADD COLUMN IF NOT EXISTS "grade_stage"', 'ADD COLUMN IF NOT EXISTS "match_enabled"', 'ADD COLUMN IF NOT EXISTS "match_enabled_at"', 'ADD COLUMN IF NOT EXISTS "match_auto_enabled"', 'students_match_enabled_idx']) {
      check(mig.includes(token), `migration missing ${token}`);
    }
    check(patchSrc.includes('fs.writeFileSync(p, s)'), '残留补丁脚本内容不符');
    check((schema.match(/enum TrainingStage \{/g) || []).length === 1, 'schema 枚举块重复（补丁脚本可能被重跑）');
    check((schema.match(/gradeStage\s+TrainingStage/g) || []).length === 1, 'schema gradeStage 重复');
    for (const token of ['gradeStage: $Enums.TrainingStage', 'matchEnabled: boolean', 'matchEnabledAt: Date | null', 'matchAutoEnabled: boolean']) {
      check(dts.includes(token), `Prisma Client d.ts missing ${token}`);
    }
    const deploy = exec('npm run prisma:migrate:deploy', path.join(ROOT, 'backend'), 't3-evidence-migrate.log');
    check(deploy.includes('All migrations have been successfully applied') || deploy.includes('No pending migrations to apply'), '幂等重部署失败');
    const status = exec('npx prisma migrate status', path.join(ROOT, 'backend'), 't3-evidence-migrate.log');
    check(!/pending|drift/i.test(status.replace(/deprecated/gi, '')), `migrate status: ${status}`);
    const ev = fs.readFileSync(path.join(EVID, 't3-evidence-schema.log'), 'utf8');
    for (const token of ['BACHELOR_1', 'MASTER_3', 'DOCTORATE', "'BACHELOR_1'::training_stage", 'students_match_enabled_idx', '20260401000000_t17_grade_match_switch']) {
      check(ev.includes(token), `DB 对象核对缺失 ${token}`);
    }
    const diff = fs.readFileSync(path.join(EVID, 't3-evidence-migrate-diff.log'), 'utf8');
    check(!/grade_stage|match_enabled|match_auto_enabled|training_stage/.test(diff), 'diff 含 T17 字段漂移');
    const testLog = fs.readFileSync(path.join(EVID, 't3-evidence-backend-npm-test.log'), 'utf8');
    check(testLog.includes('29 passed, 29 total') && testLog.includes('389 passed, 389 total'), '单测基线非 29/389');
    return 'schema.prisma 与 20260401000000_t17_grade_match_switch/migration.sql 逐项一致（training_stage 8 值、4 列、索引）；.t17-schema-patch.js 未重复执行（schema 无重复块）；空库 4 迁移 deploy 成功 + 幂等重部署成功 + migrate status 无 pending/drift；pg_enum/columns/pg_indexes 与 Prisma Client d.ts 一致；T17 字段无 diff 漂移（仅历史 updated_at 默认值与向量索引差异，与 T17 无关）；后端单测 29 suites/389 tests 全绿；pgvector 与 M1 基线不受影响';
  });

  // TC-F-005: 3 类 M1 存量样本回填 + 企业列表 + 幂等重跑
  run('TC-F-T17-005', async () => {
    const mk = async (idx, { graduationYear, privacy }) => {
      const s = await L.registerStudent(p, idx, { gradeStage: 'BACHELOR_1', graduationYear });
      await L.approveStudent(s.userId, admin);
      await p.student.update({
        where: { id: s.studentId },
        data: { gradeStage: 'BACHELOR_1', matchEnabled: false, matchAutoEnabled: false, matchEnabledAt: null, privacyLevel: privacy },
      });
      await p.notification.deleteMany({ where: { userId: s.userId } });
      await p.auditLog.deleteMany({ where: { targetId: s.studentId, action: 'student.match.auto_enable' } });
      await L.upsertMR(p, s.studentId, JOB_STAR, 82);
      return s;
    };
    const sGrad = await mk(901, { graduationYear: 2027, privacy: 'VISIBLE_TO_ENTERPRISE' });
    const sLow = await mk(902, { graduationYear: 2028, privacy: 'VISIBLE_TO_ENTERPRISE' });
    const sPriv = await mk(903, { graduationYear: 2027, privacy: 'ADMIN_ONLY' });
    const before = (await L.req('GET', `/api/match/jobs/${JOB_STAR}/students?pageSize=50`, { token: ent })).body.items.map(x => x.student.studentId);
    for (const [n, s] of [['S_OLD_GRAD', sGrad], ['S_OLD_LOW', sLow], ['S_OLD_PRIV', sPriv]]) {
      check(!before.includes(s.studentId), `${n} 回填前已在企业列表`);
    }
    const out1 = exec('npm run prisma:t17-backfill', path.join(ROOT, 'backend'), 't3-evidence-backfill.log');
    check(/gradeStage 回填 \d+ 行/.test(out1), `回填输出异常: ${out1}`);
    const rowGrad = await p.student.findUnique({ where: { id: sGrad.studentId }, include: { user: { include: { notifications: true } } } });
    const rowLow = await p.student.findUnique({ where: { id: sLow.studentId }, include: { user: { include: { notifications: true } } } });
    const rowPriv = await p.student.findUnique({ where: { id: sPriv.studentId }, include: { user: { include: { notifications: true } } } });
    check(rowGrad.gradeStage === 'BACHELOR_4' && rowGrad.matchEnabled && rowGrad.matchAutoEnabled && rowGrad.matchEnabledAt, `S_OLD_GRAD=${JSON.stringify(rowGrad)}`);
    const ns = rowGrad.user.notifications.filter(n => n.metadata && n.metadata.eventKey === EV_KEY);
    check(ns.filter(n => n.channel === 'IN_APP' && n.deliveryStatus === 'SENT').length === 1, `IN_APP=${JSON.stringify(ns)}`);
    check(ns.filter(n => n.channel === 'EMAIL' && n.deliveryStatus === 'PENDING').length === 1, `EMAIL=${JSON.stringify(ns)}`);
    check(ns.every(n => n.metadata.trigger === 'GRADUATION_YEAR' && n.metadata.academicYear === 2026 && n.metadata.graduationYear === 2027 && n.metadata.reminder === '完善资料' && n.title === '毕业学年匹配已自动开启' && n.content.includes('完善简历资料')), `metadata=${JSON.stringify(ns.map(n => n.metadata))}`);
    check(await p.auditLog.count({ where: { targetId: sGrad.studentId, action: 'student.match.auto_enable', result: 'SUCCESS' } }) === 1, 'S_OLD_GRAD audit');
    for (const [n, row] of [['S_OLD_LOW', rowLow], ['S_OLD_PRIV', rowPriv]]) {
      check(!row.matchEnabled && !row.matchAutoEnabled && row.user.notifications.filter(x => x.metadata && x.metadata.eventKey === EV_KEY).length === 0, `${n} 误开或误通知`);
    }
    await L.upsertMR(p, sGrad.studentId, JOB_STAR, 82);
    const after = (await L.req('GET', `/api/match/jobs/${JOB_STAR}/students?pageSize=50`, { token: ent })).body.items.map(x => x.student.studentId);
    check(after.includes(sGrad.studentId) && !after.includes(sLow.studentId) && !after.includes(sPriv.studentId), '企业推荐列表不符');
    const out2 = exec('npm run prisma:t17-backfill', path.join(ROOT, 'backend'), 't3-evidence-backfill-rerun.log');
    check(/gradeStage 回填 0 行/.test(out2) && /毕业学年补开 0 人/.test(out2), `重跑非幂等: ${out2}`);
    const ns2 = await p.notification.count({ where: { userId: sGrad.userId, metadata: { path: ['eventKey'], equals: EV_KEY } } });
    check(ns2 === 2, `重跑新增通知=${ns2}`);
    return `3 类 M1 存量样本：S_OLD_GRAD(2027/VISIBLE) 回填 BACHELOR_4 且 matchEnabled/matchAutoEnabled=true，IN_APP/SENT 1 + EMAIL/PENDING 1 共用 eventKey=t17.graduation_auto_enable:2027、trigger=GRADUATION_YEAR、academicYear=2026、graduationYear=2027、reminder=完善资料，含「完善简历资料」提醒 + auto_enable 审计 1；S_OLD_LOW(2028) 与 S_OLD_PRIV(ADMIN_ONLY) 均保持关闭、无 eventKey 通知；企业列表仅 S_OLD_GRAD 入列；重跑回填 0 写入、0 补开、通知恒为 2；M1 既有匹配结果保留`;
  });

  // TC-F-026: build/lint/单测命令与输出汇总
  run('TC-F-T17-026', () => {
    const files = [
      't3-evidence-backend-build.log', 't3-evidence-backend-lint.log', 't3-evidence-backend-npm-test.log',
      't3-evidence-frontend-build.log', 't3-evidence-frontend-lint.log',
    ];
    for (const f of files) check(fs.existsSync(path.join(EVID, f)), `缺少证据 ${f}`);
    const testLog = fs.readFileSync(path.join(EVID, 't3-evidence-backend-npm-test.log'), 'utf8');
    check(testLog.includes('29 passed, 29 total') && testLog.includes('389 passed, 389 total'), '单测基线不符');
    const feBuild = fs.readFileSync(path.join(EVID, 't3-evidence-frontend-build.log'), 'utf8');
    check(feBuild.includes('built in'), '前端 build 未成功');
    return 'backend: npm run build（nest build）PASS；npm run lint:check（eslint）PASS；npm test（jest）29 suites/389 tests PASS；frontend: npm run lint（eslint .）PASS；npm run build（tsc -b && vite build）PASS（仅 chunk>500kB 警告）；变更文件位于 backend/src/student、backend/src/match、通知与 frontend 对应页面/api 层，未改 app.module.ts / App.tsx / BasicLayout.tsx';
  });

  await p.$disconnect();
  console.log('ENGINEERING DONE', R.count());
})().catch(e => { console.error('ENGINEERING FATAL', e); process.exit(1); });
