const L = require('./t3-lib.js');
(async () => {
  const p = L.db();
  console.log('users:', JSON.stringify(await p.user.findMany({ select: { id: true, username: true, role: true, status: true, notifyInApp: true, notifyEmail: true } }), null, 1));
  console.log('students:', JSON.stringify(await p.student.findMany({ select: { id: true, userId: true, studentNo: true, gradeStage: true, graduationYear: true, privacyLevel: true, matchEnabled: true, matchAutoEnabled: true } }), null, 1));
  console.log('enterprises:', JSON.stringify(await p.enterprise.findMany({ select: { id: true, userId: true, name: true } }), null, 1));
  console.log('jobs:', JSON.stringify(await p.job.findMany({ select: { id: true, enterpriseId: true, title: true, status: true, publishedAt: true, deadline: true } }), null, 1));
  console.log('notifications:', JSON.stringify(await p.notification.findMany({ select: { id: true, userId: true, channel: true, deliveryStatus: true, metadata: true } }), null, 1));
  await p.$disconnect();
})();
