const L = require('./t3-lib.js');
(async () => {
  const p = L.db();
  console.log('match_results:', JSON.stringify(await p.matchResult.findMany({ select: { id: true, studentId: true, jobId: true, matchScore: true } }), null, 1));
  await p.$disconnect();
})();
