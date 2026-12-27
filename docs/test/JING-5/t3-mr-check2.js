const L = require('./t3-lib.js');
(async () => {
  const p = L.db();
  const s = await p.student.findMany({ select: { id: true, studentNo: true, privacyLevel: true, matchEnabled: true, matchAutoEnabled: true, graduationYear: true, user: { select: { status: true } } }, orderBy: { createdAt: 'asc' } });
  const mr = await p.matchResult.findMany({ distinct: ['studentId'], select: { studentId: true } });
  const ids = new Set(mr.map(x => x.studentId));
  for (const x of s) if (ids.has(x.id) || x.studentNo.startsWith('2023')) console.log(JSON.stringify(x), 'hasMR=', ids.has(x.id));
  await p.$disconnect();
})();
