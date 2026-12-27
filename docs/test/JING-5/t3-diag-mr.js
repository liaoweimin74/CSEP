const L = require('./t3-lib.js');
(async () => {
  const p = L.db();
  const students = await p.student.findMany({ where: { studentNo: { startsWith: 'T3' } }, select: { id: true, studentNo: true, privacyLevel: true, matchEnabled: true, matchAutoEnabled: true, graduationYear: true, user: { select: { status: true } } }, orderBy: { createdAt: 'desc' }, take: 12 });
  for (const s of students) {
    const mr = await p.matchResult.count({ where: { studentId: s.id, jobId: 'd6aa02ea-5844-4049-8bcc-8dccf046c7fb' } });
    console.log(s.studentNo, s.privacyLevel, 'matchEnabled=' + s.matchEnabled, 'auto=' + s.matchAutoEnabled, 'grad=' + s.graduationYear, 'status=' + s.user.status, 'MR=' + mr, s.id);
  }
  await p.$disconnect();
})();
