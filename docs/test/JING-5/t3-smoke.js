const L = require('./t3-lib.js');
(async () => {
  const p = L.db();
  const admin = await L.login('admin01');
  console.log('admin token=', !!admin);
  const s = await L.registerStudent(p, 1);
  console.log('registered', s.studentNo, s.userId, s.studentId, s.r.body);
  const a = await L.approveStudent(s.userId, admin);
  console.log('approve', a.status, JSON.stringify(a.body).slice(0, 200));
  const st = await L.login(s.studentNo, 'Passw0rd16');
  console.log('student login=', !!st);
  const m = await L.req('GET', '/api/students/me/match-status', { token: st });
  console.log('match-status', m.status, JSON.stringify(m.body));
  await p.$disconnect();
})().catch((e) => { console.error('ERR', e); process.exit(1); });
