const { PrismaClient } = require('D:/workspace/CSEP/backend/node_modules/@prisma/client');
const p = new PrismaClient({ datasources: { db: { url: 'postgresql://csep:csep_t3_verify@127.0.0.1:5433/csep?schema=public' } } });
(async () => {
  try {
    const e = await p.$queryRawUnsafe("SELECT enumlabel FROM pg_enum e JOIN pg_type t ON t.oid=e.enumtypid WHERE t.typname='training_stage' ORDER BY enumsortorder");
    const c = await p.$queryRawUnsafe("SELECT column_name, data_type, column_default, is_nullable FROM information_schema.columns WHERE table_name='students' AND column_name IN ('grade_stage','match_enabled','match_enabled_at','match_auto_enabled') ORDER BY column_name");
    const i = await p.$queryRawUnsafe("SELECT indexname, indexdef FROM pg_indexes WHERE tablename='students' AND indexname LIKE '%match_enabled%'");
    const m = await p.$queryRawUnsafe('SELECT migration_name, finished_at FROM "_prisma_migrations" ORDER BY finished_at');
    console.log('enum training_stage:', JSON.stringify(e));
    console.log('students T17 columns:', JSON.stringify(c));
    console.log('students match_enabled index:', JSON.stringify(i));
    console.log('prisma migrations:', JSON.stringify(m));
  } finally { await p.$disconnect(); }
})();
