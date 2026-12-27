const L = require('./t3-lib.js');
const R = require('./t3-recorder.js');
const EVENT_KEY = 't17.graduation_auto_enable:2027';
const JOB_STAR = 'd6aa02ea-5844-4049-8bcc-8dccf046c7fb';
const JOB_EXPIRED = '4c41457d-4b91-48d6-ac94-c530407dbb0e';
const JOB_PENDING = 'b52b27a4-6f55-4179-b3a4-da0262e5ef2f';
const JOB_OTHER = 'dd724a30-49b8-4268-b5cc-8516a8f0f3a8'; // yuanxin-info

async function run(id, fn) {
  try { R.set(id, 'PASS', await fn() || 'ok'); }
  catch (e) { R.set(id, 'FAIL', String(e.stack || e.message || e).slice(0, 1200)); }
}
function check(c, m) { L.assert(c, m); }

(async () => {
  const p = L.db();
  const admin = await L.login('admin01');
  const ent = await L.login('star-tech');
  const entOther = await L.login('yuanxin-info');
  const entZhitu = await L.login('zhitu-data');
  const JOB_DRAFT = '2461be13-3222-469f-bf04-473c01be8197'; // zhitu-data 自有 DRAFT 岗位
  const seedStu = '2023123456';
  const seedStuToken = await L.login(seedStu);
  const seedStuId = '8d6e0a14-a5c7-48b4-9945-0f9ea34be8c0';

  // 造数：未开启态（2028 届 ACTIVE ADMIN_ONLY）
  const low = await L.registerStudent(p, 501, { gradeStage: 'BACHELOR_1', graduationYear: 2028 });
  await L.approveStudent(low.userId, admin);
  await p.student.update({ where: { id: low.studentId }, data: { privacyLevel: 'VISIBLE_TO_ENTERPRISE' } });
  const lowToken = await L.login(low.studentNo, 'Passw0rd16');

  // 造数：2027 届 ACTIVE VISIBLE_TO_ENTERPRISE（尚未开启，用于惰性兜底 B-1）
  const grad = await L.registerStudent(p, 502, { gradeStage: 'BACHELOR_4', graduationYear: 2027 });
  await L.approveStudent(grad.userId, admin);
  await p.student.update({ where: { id: grad.studentId }, data: { privacyLevel: 'VISIBLE_TO_ENTERPRISE' } });
  const gradToken = await L.login(grad.studentNo, 'Passw0rd16');

  // TC-I-021: 未开启态 MATCH 排序降级为发布时间降序，TIME/SALARY、筛选与分页保持 M1
  await run('TC-I-T17-021', async () => {
    const rM = await L.req('GET', '/api/match/me/jobs?sort=MATCH', { token: lowToken });
    const rT = await L.req('GET', '/api/match/me/jobs?sort=TIME', { token: lowToken });
    const rS = await L.req('GET', '/api/match/me/jobs?sort=SALARY', { token: lowToken });
    check(rM.status === 200 && rT.status === 200 && rS.status === 200, 'status');
    const pubs = rM.body.items.map(x => x.job.publishedAt);
    check(JSON.stringify(pubs) === JSON.stringify([...pubs].sort((a, b) => b.localeCompare(a))), 'MATCH not publishedAt desc');
    const rF = await L.req('GET', '/api/match/me/jobs?city=北京&page=1&pageSize=2', { token: lowToken });
    check(rF.body.items.every(x => x.job.city === '北京') && rF.body.page === 1 && rF.body.pageSize === 2, 'filter/paging');
    return `MATCH publishedAt desc; TIME/SALARY 200; city=北京&pageSize=2 -> total=${rF.body.total} items=${rF.body.items.length}`;
  });

  // TC-I-022: 开启态 GET match/me/jobs 返回真实匹配分与 hint:null，经 API-5 开启后即时切换
  await run('TC-I-T17-022', async () => {
    // 构造确定性 match_results（模拟队列重算已完成）：未开启态不得读取，开启态必须读取
    await L.upsertMR(p, low.studentId, JOB_STAR, 90.5);
    const off = await L.req('GET', '/api/match/me/jobs', { token: lowToken });
    check(off.body.matchEnabled === false && off.body.items.every(x => x.matchScore === null), 'off state leaked MR');
    const on = await L.req('PUT', '/api/students/me/match-enabled', { token: lowToken, body: { matchEnabled: true } });
    check(on.status === 200 && on.body.matchEnabled === true, 'enable');
    await p.student.update({ where: { id: low.studentId }, data: { privacyLevel: 'VISIBLE_TO_ENTERPRISE' } });
    // 等待异步匹配结果（最多 5s）
    let r;
    for (let i = 0; i < 25; i++) {
      r = await L.req('GET', '/api/match/me/jobs', { token: lowToken });
      if (r.body.matchEnabled === true && r.body.items.some(x => x.matchScore !== null)) break;
      await new Promise(res => setTimeout(res, 200));
    }
    check(r.body.matchEnabled === true && r.body.hint === null, `on top-level ${JSON.stringify({m:r.body.matchEnabled,h:r.body.hint})}`);
    check(r.body.items.some(x => x.matchScore !== null), 'no real match scores');
    return `off(-,hint) -> API-5 true -> on(matchEnabled=true,hint=null,scores=${r.body.items.map(x=>x.matchScore).join(',')})`;
  });

  // TC-I-023: 空列表与分页越界仍返回正确顶层双态字段，鉴权/无档案返回 401/403/404
  await run('TC-I-T17-023', async () => {
    const low2 = await L.registerStudent(p, 503, { gradeStage: 'BACHELOR_1', graduationYear: 2028 });
    await L.approveStudent(low2.userId, admin);
    const t2 = await L.login(low2.studentNo, 'Passw0rd16');
    const rEmpty = await L.req('GET', '/api/match/me/jobs?direction=不存在的方向XYZ', { token: t2 });
    check(rEmpty.body.matchEnabled === false && rEmpty.body.hint && rEmpty.body.items.length === 0 && rEmpty.body.total === 0, 'empty state');
    const rPage = await L.req('GET', '/api/match/me/jobs?page=99&pageSize=10', { token: t2 });
    check(rPage.body.page === 99 && rPage.body.items.length === 0 && rPage.body.matchEnabled === false, 'out-of-range');
    const r0 = await L.req('GET', '/api/match/me/jobs');
    check(r0.status === 401, `401 got ${r0.status}`);
    const r1 = await L.req('GET', '/api/match/me/jobs', { token: ent });
    check(r1.status === 403, `403 got ${r1.status}`);
    return `empty total=0 + top-level dual-state; page=99 items=0; 401/403`;
  });

  // TC-I-024: 未开启态 GET match/me/jobs/:jobId 一律 404 且不查 match_results
  await run('TC-I-T17-024', async () => {
    const low3 = await L.registerStudent(p, 504, { gradeStage: 'BACHELOR_1', graduationYear: 2028 });
    await L.approveStudent(low3.userId, admin);
    const t3 = await L.login(low3.studentNo, 'Passw0rd16');
    const r = await L.req('GET', `/api/match/me/jobs/${JOB_STAR}`, { token: t3 });
    check(r.status === 404 && r.body.message === '匹配未开启，暂不提供匹配分析', `status ${r.status} ${JSON.stringify(r.body)}`);
    // 即便人为写入 match_results 也不应泄露
    await L.upsertMR(p, low3.studentId, JOB_STAR, 88);
    const r2 = await L.req('GET', `/api/match/me/jobs/${JOB_STAR}`, { token: t3 });
    check(r2.status === 404, `with MR still ${r2.status}`);
    return `404 "匹配未开启，暂不提供匹配分析"; with fabricated match_results still 404`;
  });

  // TC-I-025: 开启态 GET match/me/jobs/:jobId 返回原 M1 MatchDetailResponse，student=null
  await run('TC-I-T17-025', async () => {
    await L.req('PUT', '/api/students/me/match-enabled', { token: seedStuToken, body: { matchEnabled: true } });
    let r;
    for (let i = 0; i < 20; i++) {
      r = await L.req('GET', `/api/match/me/jobs/${JOB_STAR}`, { token: seedStuToken });
      if (r.status === 200) break;
      await new Promise(res => setTimeout(res, 200));
    }
    check(r.status === 200, `status ${r.status} ${JSON.stringify(r.body)}`);
    check(r.body.student === null && r.body.matchScore !== undefined && r.body.dimensions !== undefined, 'detail shape');
    return `200 MatchDetailResponse; student=null; matchScore=${r.body.matchScore}; dimensions=${Object.keys(r.body.dimensions || {}).join(',')}`;
  });

  // TC-I-026: 开启态无匹配结果/岗位不在招/非法 jobId 404，未登录 401、角色不符 403
  await run('TC-I-T17-026', async () => {
    const r0 = await L.req('GET', `/api/match/me/jobs/${JOB_STAR}`);
    check(r0.status === 401, `401 got ${r0.status}`);
    const r1 = await L.req('GET', `/api/match/me/jobs/${JOB_STAR}`, { token: ent });
    check(r1.status === 403, `403 got ${r1.status}`);
    const r2 = await L.req('GET', '/api/match/me/jobs/00000000-0000-4000-8000-000000000000', { token: seedStuToken });
    check(r2.status === 404, `nonexistent uuid ${r2.status}`);
    const rBad = await L.req('GET', '/api/match/me/jobs/not-a-uuid', { token: seedStuToken });
    check(rBad.status === 400 && Array.isArray(rBad.body.message) && rBad.body.message.some((m) => String(m).includes('岗位 ID 格式不正确')), `invalid string jobId expected 400 got ${rBad.status} ${JSON.stringify(rBad.body)}`);
    const r3 = await L.req('GET', `/api/match/me/jobs/${JOB_EXPIRED}`, { token: seedStuToken });
    check(r3.status === 404, `expired job ${r3.status}`);
    const r4 = await L.req('GET', `/api/match/me/jobs/${JOB_PENDING}`, { token: seedStuToken });
    check(r4.status === 404, `pending job ${r4.status}`);
    return `401/403; invalid uuid=400(岗位 ID 格式不正确); expired/pending job=404`;
  });

  // TC-I-027: API-8 三条件资格过滤
  await run('TC-I-T17-027', async () => {
    // 造出 4 类学生：合规 / 开关关闭 / 非对企业可见 / DISABLED
    const ok = await L.registerStudent(p, 510, { graduationYear: 2027 });
    await L.approveStudent(ok.userId, admin);
    await p.student.update({ where: { id: ok.studentId }, data: { privacyLevel: 'VISIBLE_TO_ENTERPRISE', matchEnabled: true } });
    const offS = await L.registerStudent(p, 511, { graduationYear: 2027 });
    await L.approveStudent(offS.userId, admin);
    await p.student.update({ where: { id: offS.studentId }, data: { privacyLevel: 'VISIBLE_TO_ENTERPRISE', matchEnabled: false } });
    const priv = await L.registerStudent(p, 512, { graduationYear: 2027 });
    await L.approveStudent(priv.userId, admin);
    await p.student.update({ where: { id: priv.studentId }, data: { privacyLevel: 'ADMIN_ONLY', matchEnabled: true } });
    const dis = await L.registerStudent(p, 513, { graduationYear: 2027 });
    await L.approveStudent(dis.userId, admin);
    await p.student.update({ where: { id: dis.studentId }, data: { privacyLevel: 'VISIBLE_TO_ENTERPRISE', matchEnabled: true } });
    await p.user.update({ where: { id: dis.userId }, data: { status: 'DISABLED' } });
    // 等待匹配引擎生成 match_results
    for (const s of [ok, offS, priv, dis]) {
      await L.upsertMR(p, s.studentId, JOB_STAR, 90);
    }
    const ids = [];
    let total = null;
    let allScores = true;
    for (let page = 1; page <= 20; page++) {
      const rp = await L.req('GET', `/api/match/jobs/${JOB_STAR}/students?pageSize=50&page=${page}`, { token: ent });
      check(rp.status === 200, `status ${rp.status}`);
      if (total === null) total = rp.body.total;
      check(rp.body.total === total, `total changed across pages`);
      ids.push(...rp.body.items.map(x => x.student.studentId));
      allScores = allScores && rp.body.items.every(x => x.matchScore !== null);
      if (ids.length >= total) break;
    }
    check(ids.includes(ok.studentId), 'eligible missing');
    for (const [name, s] of [['off', offS], ['priv', priv], ['disabled', dis]]) {
      check(!ids.includes(s.studentId), `${name} leaked`);
    }
    check(total === ids.length && allScores, 'total/items');
    return `eligible included; off/ADMIN_ONLY/DISABLED excluded; total=${total} (paged)`;
  });

  // TC-I-028: API-5 开关后企业列表实时增删，隐私切回且开关已开也出现
  await run('TC-I-T17-028', async () => {
    const s = await L.registerStudent(p, 520, { graduationYear: 2028 });
    await L.approveStudent(s.userId, admin);
    await p.student.update({ where: { id: s.studentId }, data: { privacyLevel: 'ADMIN_ONLY', matchEnabled: false } });
    await L.upsertMR(p, s.studentId, JOB_STAR, 91);
    const st = await L.login(s.studentNo, 'Passw0rd16');
    const q = async () => (await L.req('GET', `/api/match/jobs/${JOB_STAR}/students?pageSize=50`, { token: ent })).body.items.some(x => x.student.studentId === s.studentId);
    check(!(await q()), 'initially visible');
    await L.req('PUT', '/api/students/me/match-enabled', { token: st, body: { matchEnabled: true } });
    check(!(await q()), 'visible while ADMIN_ONLY');
    await L.req('PUT', '/api/students/me/privacy', { token: st, body: { privacyLevel: 'VISIBLE_TO_ENTERPRISE' } });
    await L.upsertMR(p, s.studentId, JOB_STAR, 91);
    check(await q(), 'not visible after privacy back to VISIBLE_TO_ENTERPRISE');
    await L.req('PUT', '/api/students/me/match-enabled', { token: st, body: { matchEnabled: false } });
    check(!(await q()), 'still visible after disable');
    return `off->absent; on+ADMIN_ONLY->absent; on+VISIBLE->present; off->absent`;
  });

  // TC-I-029: API-8 sort/分页/major/degree/city 筛选与空结果口径
  await run('TC-I-T17-029', async () => {
    const r1 = await L.req('GET', `/api/match/jobs/${JOB_STAR}/students?sort=MATCH&page=1&pageSize=2`, { token: ent });
    check(r1.status === 200 && r1.body.page === 1 && r1.body.pageSize === 2 && r1.body.items.length <= 2 && r1.body.total >= r1.body.items.length, 'paging');
    const scores = r1.body.items.map(x => x.matchScore);
    check(JSON.stringify(scores) === JSON.stringify([...scores].sort((a, b) => b - a)), 'MATCH sort');
    const r2 = await L.req('GET', `/api/match/jobs/${JOB_STAR}/students?sort=TIME`, { token: ent });
    check(r2.status === 200, 'TIME sort');
    const r3 = await L.req('GET', `/api/match/jobs/${JOB_STAR}/students?degree=DOCTORATE`, { token: ent });
    check(r3.status === 200 && r3.body.total === 0 && r3.body.items.length === 0, 'empty filter');
    const r4 = await L.req('GET', `/api/match/jobs/${JOB_STAR}/students?major=计算机`, { token: ent });
    check(r4.status === 200, 'major filter');
    return `MATCH desc; TIME 200; pageSize=2; degree=DOCTORATE empty total=0; major=计算机 total=${r4.body.total}`;
  });

  // TC-I-030: API-8 未发布/过期岗位 400，非本企业或不存在岗位 404，未登录 401、非 ENTERPRISE 403
  await run('TC-I-T17-030', async () => {
    const r0 = await L.req('GET', `/api/match/jobs/${JOB_STAR}/students`);
    check(r0.status === 401, `401 got ${r0.status}`);
    const r1 = await L.req('GET', `/api/match/jobs/${JOB_STAR}/students`, { token: seedStuToken });
    check(r1.status === 403, `403 got ${r1.status}`);
    const r2 = await L.req('GET', `/api/match/jobs/${JOB_EXPIRED}/students`, { token: ent });
    check(r2.status === 400, `expired 400 got ${r2.status}`);
    const r3 = await L.req('GET', `/api/match/jobs/${JOB_DRAFT}/students`, { token: entZhitu });
    check(r3.status === 400, `draft 400 got ${r3.status}`);
    const r4 = await L.req('GET', `/api/match/jobs/${JOB_OTHER}/students`, { token: ent });
    check(r4.status === 404, `other enterprise 404 got ${r4.status}`);
    const r5 = await L.req('GET', '/api/match/jobs/00000000-0000-4000-8000-000000000000/students', { token: ent });
    check(r5.status === 404, ` nonexistent 404 got ${r5.status}`);
    return `401/403; expired/pending=400; other-enterprise/nonexistent=404`;
  });

  // TC-I-031: API-9 合规学生明细返回 200 MatchDetailResponse 且含 student
  await run('TC-I-T17-031', async () => {
    const r = await L.req('GET', `/api/match/jobs/${JOB_STAR}/students/${seedStuId}`, { token: ent });
    check(r.status === 200, `status ${r.status} ${JSON.stringify(r.body)}`);
    check(r.body.student && r.body.student.studentId === seedStuId && r.body.matchScore !== undefined, 'student brief missing');
    return `200 MatchDetailResponse; student.studentId=${r.body.student.studentId}; matchScore=${r.body.matchScore}`;
  });

  // TC-I-032: API-9 不合规三类学生与不存在学生返回同一 404（RISK-2）
  await run('TC-I-T17-032', async () => {
    const eligible = await p.student.findFirst({ where: { matchEnabled: false, privacyLevel: 'VISIBLE_TO_ENTERPRISE', user: { status: 'ACTIVE' } } });
    const invisible = await p.student.findFirst({ where: { matchEnabled: true, privacyLevel: 'ADMIN_ONLY', user: { status: 'ACTIVE' } } });
    check(eligible && invisible, 'fixture missing');
    await L.upsertMR(p, eligible.id, JOB_STAR, 88);
    await L.upsertMR(p, invisible.id, JOB_STAR, 88);
    const ids = [eligible.id, invisible.id, '00000000-0000-4000-8000-000000000000'];
    const msgs = [];
    for (const id of ids) {
      const r = await L.req('GET', `/api/match/jobs/${JOB_STAR}/students/${id}`, { token: ent });
      check(r.status === 404, `id ${id} got ${r.status}`);
      msgs.push(r.body.message);
    }
    check(new Set(msgs).size === 1 && msgs[0] === '未找到该学生的匹配结果', `leak: ${JSON.stringify(msgs)}`);
    return `3 ineligible/nonexistent all 404 with identical message="${msgs[0]}"`;
  });

  // TC-I-033: API-9 非本企业岗位、非法 UUID 404；未登录 401、非 ENTERPRISE 403
  await run('TC-I-T17-033', async () => {
    const r0 = await L.req('GET', `/api/match/jobs/${JOB_STAR}/students/${seedStuId}`);
    check(r0.status === 401, `401 got ${r0.status}`);
    const r1 = await L.req('GET', `/api/match/jobs/${JOB_STAR}/students/${seedStuId}`, { token: seedStuToken });
    check(r1.status === 403, `403 got ${r1.status}`);
    const r2 = await L.req('GET', `/api/match/jobs/${JOB_OTHER}/students/${seedStuId}`, { token: ent });
    check(r2.status === 404, `other enterprise ${r2.status}`);
    const r3 = await L.req('GET', `/api/match/jobs/${JOB_STAR}/students/not-a-uuid`, { token: ent });
    check(r3.status === 404, `bad uuid ${r3.status}`);
    return `401/403; other-enterprise/invalid-uuid=404`;
  });

  // TC-I-034: 全部受保护路由 401/403 与 Nest 默认错误体一致
  await run('TC-I-T17-034', async () => {
    const routes = [
      ['GET', '/api/students/me/match-status', 'STUDENT'],
      ['PUT', '/api/students/me/match-enabled', 'STUDENT'],
      ['GET', '/api/students/me/resume/basic-info', 'STUDENT'],
      ['PUT', '/api/students/me/resume/basic-info', 'STUDENT'],
      ['GET', '/api/match/me/jobs', 'STUDENT'],
      ['GET', `/api/match/me/jobs/${JOB_STAR}`, 'STUDENT'],
      ['GET', `/api/match/jobs/${JOB_STAR}/students`, 'ENTERPRISE'],
      ['GET', `/api/match/jobs/${JOB_STAR}/students/${seedStuId}`, 'ENTERPRISE'],
    ];
    const out = [];
    for (const [m, path, role] of routes) {
      const body = m === 'PUT' ? {} : undefined;
      const r0 = await L.req(m, path, { body });
      check(r0.status === 401 && typeof r0.body.statusCode === 'number' && r0.body.message, `${m} ${path} 401`);
      const wrong = role === 'STUDENT' ? ent : seedStuToken;
      const r1 = await L.req(m, path, { token: wrong, body });
      check(r1.status === 403 && r1.body.statusCode === 403 && r1.body.error === 'Forbidden', `${m} ${path} 403 ${JSON.stringify(r1.body)}`);
      out.push(`${m} ${path}:401/403`);
    }
    return out.join('; ');
  });

  // TC-I-035: 学年口径、时区、ISO-8601 时间与分页通用约定跨接口一致
  await run('TC-I-T17-035', async () => {
    const st = await L.req('GET', '/api/students/me/match-status', { token: gradToken });
    const jobs = await L.req('GET', '/api/match/me/jobs', { token: gradToken });
    const eJobs = await L.req('GET', `/api/match/jobs/${JOB_STAR}/students`, { token: ent });
    check(st.body.academicYear === 2026 && st.body.targetGraduationYear === 2027, 'academic year');
    check(/^\d{4}-\d{2}-\d{2}T/.test(st.body.matchEnabledAt), 'ISO-8601 matchEnabledAt');
    check(jobs.body.page === 1 && jobs.body.pageSize === 10 && typeof jobs.body.total === 'number', 'student paging');
    check(eJobs.body.page === 1 && eJobs.body.pageSize === 10 && typeof eJobs.body.total === 'number', 'enterprise paging');
    check(jobs.body.hint === null, 'grad hint null');
    return `academicYear=2026 target=2027; ISO-8601 ${st.body.matchEnabledAt}; paging 1/10 consistent`;
  });

  // TC-I-036: B-1 惰性兜底入口：毕业学年未开启态首次列表查询触发 CAS 自动开启并即时按开启态返回
  await run('TC-I-T17-036', async () => {
    const s = await L.registerStudent(p, 530, { gradeStage: 'BACHELOR_1', graduationYear: 2028 });
    await L.approveStudent(s.userId, admin);
    await p.student.update({ where: { id: s.studentId }, data: { privacyLevel: 'VISIBLE_TO_ENTERPRISE', graduationYear: 2027 } });
    const t = await L.login(s.studentNo, 'Passw0rd16');
    const rowBefore = await p.student.findUnique({ where: { id: s.studentId }, select: { matchEnabled: true, matchAutoEnabled: true } });
    check(rowBefore.matchEnabled === false, 'DB pre-state should be disabled');
    const r1 = await L.req('GET', '/api/match/me/jobs', { token: t });
    check(r1.body.matchEnabled === true && r1.body.hint === null, `first list ${JSON.stringify({m:r1.body.matchEnabled,h:r1.body.hint})}`);
    const r2 = await L.req('GET', '/api/match/me/jobs', { token: t });
    const ev = await p.notification.count({ where: { userId: s.userId, metadata: { path: ['eventKey'], equals: EVENT_KEY } } });
    check(ev === 2, `eventKey notifications=${ev}`);
    check(r2.body.matchEnabled === true, 'second list');
    return `list #1 autoEnabled=true hint=null; eventKey notifications=2; list #2 idempotent`;
  });

  await p.$disconnect();
  console.log('PART2 DONE', R.count());
})().catch((e) => { console.error('PART2 FATAL', e); process.exit(1); });
