/**
 * T02 端到端验证：在内存 PostgreSQL（PGlite，WASM）中真实执行迁移 SQL，
 * 验证建库可执行、核心对象存在、约束与触发器生效、种子关键路径可跑通。
 *
 * 用法：node test/verify-migration-e2e.mjs
 * 说明：PGlite 单进程内嵌 PostgreSQL（WASM），不带 pgcrypto/pgvector 扩展，
 *       本脚本将 CREATE EXTENSION、vector 列与 HNSW 索引降级/跳过后执行
 *       （降级仅影响此测试环境，正式迁移在 pgvector/pgvector:pg16 上原样执行）；
 *       在该真实 PostgreSQL 内核上验证：建库、约束、触发器、全文检索行为。
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// pglite 为可选验证依赖：未安装时给出清晰提示而不是堆栈报错。
// 解析顺序：包名 import → PGLITE_PATH/NODE_PATH 指定的目录（ESM 不读 NODE_PATH）。
let PGlite;
async function loadPglite() {
  try {
    const mod = await import('@electric-sql/pglite');
    return mod.PGlite;
  } catch {
    /* 走备用路径 */
  }
  const nodePath = process.env.PGLITE_PATH ?? process.env.NODE_PATH;
  if (nodePath) {
    const base = 'file:///' + nodePath.replace(/\\/g, '/');
    const mod = await import(`${base}/@electric-sql/pglite/dist/index.js`);
    return mod.PGlite;
  }
  throw new Error('not found');
}
try {
  PGlite = await loadPglite();
} catch {
  console.log('跳过端到端迁移验证：未安装 @electric-sql/pglite（npm i -D @electric-sql/pglite 后重试）。');
  process.exit(0);
}

const here = dirname(fileURLToPath(import.meta.url));
const migrationSql = readFileSync(
  join(here, '..', 'prisma', 'migrations', '20260101000000_init', 'migration.sql'),
  'utf8',
);

// e2e 降级：PGlite 内核不带 pgcrypto/pgvector 扩展。
// gen_random_uuid() 在 PG13+ 内置于 pg_catalog，无需 pgcrypto 也可用；
// vector 列在 e2e 中降级为 text，向量 HNSW 索引整体跳过（仅影响本测试环境）。
const sql = migrationSql
  .split('\n')
  .map((line) => (line.includes('vector(1536)') ? line.replace('vector(1536)', 'text') : line))
  .filter((line) => !/USING hnsw|vector_cosine_ops|_embedding_hnsw_idx|jobs_embedding_hnsw_idx/.test(line))
  .join('\n')
  .replace(/CREATE EXTENSION IF NOT EXISTS (vector|pgcrypto);/g, '-- (e2e) 扩展不可用，跳过');const results = [];
function check(name, pass, detail = '') {
  results.push({ name, pass, detail });
  console.log(`${pass ? '✓' : '✗'} ${name}${detail ? ' — ' + detail : ''}`);
}

const db = new PGlite();

try {
  // 1. 全量迁移（多语句）
  await db.exec(sql);
  check('迁移 SQL 在真实 PostgreSQL 中完整执行', true, '11 张表 + 索引 + 触发器 + 外键');

  // 2. 核心表存在
  const tables = await db.query(
    `SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename`,
  );
  const names = tables.rows.map((r) => r.tablename);
  const expected = ['users','students','enterprises','jobs','applications','match_results','crawl_sources','crawl_logs','notifications','audit_logs','system_configs'];
  const missing = expected.filter((t) => !names.includes(t));
  check('核心表全部创建', missing.length === 0, missing.length ? '缺失 ' + missing.join(',') : names.length + ' 张表');

  // 3. 枚举类型
  const enums = await db.query(`SELECT typname FROM pg_type WHERE typtype='e'`);
  check('枚举类型创建', enums.rows.length >= 14, enums.rows.length + ' 个枚举');

  // 4. jobs.search_vector 触发器维护列与 GIN 索引
  const sv = await db.query(
    `SELECT column_name FROM information_schema.columns WHERE table_name='jobs' AND column_name='search_vector' AND data_type='tsvector'`,
  );
  check('jobs.search_vector tsvector 列存在', sv.rows.length === 1);
  const gin = await db.query(
    `SELECT indexname FROM pg_indexes WHERE tablename='jobs' AND indexdef LIKE '%search_vector%'`,
  );
  check('jobs 全文 GIN 索引存在', gin.rows.length >= 1, gin.rows.map((r) => r.indexname).join(', '));

  // 5. 全文检索 smoke：写入岗位后可命中
  const userIns = await db.query(
    `INSERT INTO "users" ("username","password_hash","role","status","name") VALUES ('smoke_u','x','EMPLOYMENT_ADMIN','ACTIVE','冒烟') RETURNING id`,
  );
  const adminId = userIns.rows[0].id;
  const entIns = await db.query(
    `INSERT INTO "enterprises" ("user_id","name","unified_social_credit_code","contact_name","business_license_key") VALUES ($1,'冒烟科技','91110000SMOKE0001X','联系人','lic/1.png') RETURNING id`,
    [adminId],
  );
  await db.query(
    `INSERT INTO "jobs" ("enterprise_id","company_name","title","description","location","city","skill_tags","status") VALUES ($1,'冒烟科技','Java开发工程师','负责服务端开发，熟悉 Java 与 Spring Boot。','北京','北京',ARRAY['Java','Spring Boot']::text[] ,'PUBLISHED')`,
    [entIns.rows[0].id],
  );
  const ft = await db.query(
    `SELECT count(*)::int AS n FROM "jobs" WHERE "search_vector" @@ plainto_tsquery('simple', 'Java')`,
  );
  check('全文检索命中（title）', ft.rows[0].n >= 1, `命中 ${ft.rows[0].n} 条`);
  const ftCity = await db.query(
    `SELECT count(*)::int AS n FROM "jobs" WHERE "search_vector" @@ plainto_tsquery('simple', '北京')`,
  );
  check('全文检索命中（city）', ftCity.rows[0].n >= 1, `命中 ${ftCity.rows[0].n} 条`);
  const ftTag = await db.query(
    `SELECT count(*)::int AS n FROM "jobs" WHERE "search_vector" @@ plainto_tsquery('simple', 'Spring')`,
  );
  check('全文检索命中（skill_tags）', ftTag.rows[0].n >= 1, `命中 ${ftTag.rows[0].n} 条`);

  // 6. 触发器自动维护 search_vector（UPDATE skill_tags 后新标签可命中）
  await db.query(`UPDATE "jobs" SET "skill_tags" = ARRAY['Kotlin']::text[] WHERE "title"='Java开发工程师'`);
  const ftUpd = await db.query(
    `SELECT count(*)::int AS n FROM "jobs" WHERE "search_vector" @@ plainto_tsquery('simple', 'Kotlin')`,
  );
  check('技能标签更新后 search_vector 自动更新', ftUpd.rows[0].n >= 1);

  // 7. 外键约束生效
  let fkBlocked = false;
  try {
    await db.query(
      `INSERT INTO "applications" ("student_id","job_id","resume_snapshot") VALUES ('11111111-1111-1111-1111-111111111111','22222222-2222-2222-2222-222222222222','{}')`,
    );
  } catch {
    fkBlocked = true;
  }
  check('外键约束生效（非法投递被拒绝）', fkBlocked);

  // 8. audit_logs 只增触发器
  const audit = await db.query(
    `INSERT INTO "audit_logs" ("actor_role","action","result") VALUES ('SYSTEM_ADMIN','smoke.action','SUCCESS') RETURNING id`,
  );
  const auditId = audit.rows[0].id;
  let updateBlocked = false;
  let deleteBlocked = false;
  try {
    await db.query(`UPDATE "audit_logs" SET "action"='hacked' WHERE "id"=$1`, [auditId]);
  } catch {
    updateBlocked = true;
  }
  try {
    await db.query(`DELETE FROM "audit_logs" WHERE "id"=$1`, [auditId]);
  } catch {
    deleteBlocked = true;
  }
  check('audit_logs 禁止 UPDATE', updateBlocked);
  check('audit_logs 禁止 DELETE', deleteBlocked);

  // 9. 唯一约束
  let uniqueOk = false;
  await db.query(
    `INSERT INTO "users" ("username","password_hash","role","status","name") VALUES ('dup_u','x','STUDENT','ACTIVE','甲')`,
  );
  try {
    await db.query(
      `INSERT INTO "users" ("username","password_hash","role","status","name") VALUES ('dup_u','x','STUDENT','ACTIVE','乙')`,
    );
  } catch {
    uniqueOk = true;
  }
  check('users.username 唯一约束生效', uniqueOk);

  // 10. 匹配结果唯一键 + 排序索引存在
  const mrIdx = await db.query(
    `SELECT indexname FROM pg_indexes WHERE tablename='match_results' AND indexdef ILIKE '%UNIQUE%'`,
  );
  check('match_results(student_id, job_id) 唯一索引', mrIdx.rows.some((r) => r.indexname.includes('student_id_job_id')), mrIdx.rows.map((r) => r.indexname).join(', '));

  // 11. 索引总数
  const idxCount = await db.query(
    `SELECT count(*)::int AS n FROM pg_indexes WHERE schemaname='public'`,
  );
  check('索引规模合理', idxCount.rows[0].n >= 45, `共 ${idxCount.rows[0].n} 个索引`);
} catch (e) {
  check('迁移执行', false, String(e).slice(0, 500));
} finally {
  await db.close();
}

const failed = results.filter((r) => !r.pass).length;
console.log(failed === 0 ? '\n端到端迁移验证通过（PGlite 内存 PostgreSQL）。' : `\n端到端迁移验证失败：${failed} 项未通过。`);
process.exit(failed === 0 ? 0 : 1);
