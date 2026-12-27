const { PrismaClient } = require('D:/workspace/CSEP/backend/node_modules/@prisma/client');
const BASE = 'postgresql://csep:csep_t3_verify@127.0.0.1:5433';
(async () => {
  const admin = new PrismaClient({ datasources: { db: { url: BASE + '/postgres?schema=public' } } });
  try {
    const rows = await admin.$queryRawUnsafe("SELECT 1 FROM pg_database WHERE datname='csep'");
    if (!rows.length) {
      await admin.$executeRawUnsafe('CREATE DATABASE "csep"');
      console.log('CREATE DATABASE csep OK');
    } else console.log('DATABASE csep already exists');
  } finally { await admin.$disconnect(); }
  const c = new PrismaClient({ datasources: { db: { url: BASE + '/csep?schema=public' } } });
  try {
    await c.$executeRawUnsafe('CREATE EXTENSION IF NOT EXISTS vector');
    const v = await c.$queryRawUnsafe("SELECT extversion FROM pg_extension WHERE extname='vector'");
    console.log('pgvector extension:', JSON.stringify(v));
    const cur = await c.$queryRawUnsafe('SELECT current_user, current_database()');
    console.log('connected:', JSON.stringify(cur));
  } finally { await c.$disconnect(); }
})();
