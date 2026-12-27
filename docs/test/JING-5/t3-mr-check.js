const L = require('./t3-lib.js');
(async () => {
  const p = L.db();
  const s = await p.student.findMany({ select: { id: true, studentNo: true, privacyLevel: true, matchEnabled: true, graduationYear: true } });
  const ids = new Set(s.map(x => x.id));
  const mr = await p.matchResult.findMany({ distinct: ['studentId'], select: { studentId: true } });
  console.log('students count', s.length, 'mr distinct', mr.length);
  console.log('mr existing', mr.filter(x => ids.has(x.studentId)).map(x => x.studentId));
  console.log('mr orphan', mr.filter(x => !ids.has(x.studentId)).length);
  await p.$disconnect();
})();
