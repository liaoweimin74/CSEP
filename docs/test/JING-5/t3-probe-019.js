const L = require('./t3-lib.js');
(async () => {
  const p = L.db();
  const admin = await L.login('admin01');
  const s = await L.registerStudent(p, 999, { graduationYear: 2028 });
  await L.approveStudent(s.userId, admin);
  const t = await L.login(s.studentNo, 'Passw0rd16');
  for (const body of [{}, { matchEnabled: 'true' }, { matchEnabled: 1 }, { matchEnabled: null }, { matchEnabled: true, privacyLevel: 'PRIVATE' }, { matchEnabled: 'false' }, { matchEnabled: 0 }]) {
    const r = await L.req('PUT', '/api/students/me/match-enabled', { token: t, body });
    console.log('BODY', JSON.stringify(body), '->', r.status, JSON.stringify(r.body));
  }
  await p.$disconnect();
})();
