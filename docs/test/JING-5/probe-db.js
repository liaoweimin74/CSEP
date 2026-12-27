const { PrismaClient } = require('D:/workspace/CSEP/backend/node_modules/@prisma/client');
(async () => {
  for (const pw of ['csep_dev_password', 'csep', 'Passw0rd!', 'postgres', 'csep123', '123456']) {
    const url = 'postgresql://csep:' + encodeURIComponent(pw) + '@127.0.0.1:5432/csep?schema=public';
    const p = new PrismaClient({ datasources: { db: { url } }, log: [] });
    try {
      const r = await p.$queryRawUnsafe('select current_user, current_database()');
      console.log('OK pw=', pw, JSON.stringify(r));
      await p.$disconnect();
      break;
    } catch (e) {
      console.log('fail pw=', pw, String(e.message).slice(0, 400));
      await p.$disconnect().catch(() => {});
    }
  }
})();
