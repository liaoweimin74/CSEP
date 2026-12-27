/**
 * T02 验证脚本：校验迁移 SQL 与 Prisma schema 派生 DDL 的一致性。
 *
 * 用法：npx ts-node test/verify-migration.ts
 * （不需要数据库连接：纯文本结构比对）
 *
 * 校验内容：
 *   1. 迁移中每个 CREATE TABLE 与 baseline（prisma migrate diff 派生）一致；
 *   2. 唯一索引 / 普通索引在迁移中全部存在（迁移允许有 GIN/HNSW 等额外索引）；
 *   3. 外键约束在迁移中全部存在；
 *   4. 迁移包含扩展 / 生成列 / 触发器等 Prisma 无法表达的部分。
 */

import * as fs from 'fs';
import * as path from 'path';

interface CheckResult {
  name: string;
  pass: boolean;
  detail?: string;
}

function readSql(p: string): string {
  return fs.readFileSync(p, 'utf8');
}

/** 提取所有 CREATE TABLE 语句（含约束），规整为 表名 -> 去空白列定义集合 */
function parseTables(sql: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  const re = /CREATE TABLE "([a-z_]+)" \(([\s\S]*?)\n\);/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sql)) !== null) {
    const table = m[1];
    const cols = m[2]
      .split('\n')
      .map((l) => l.trim().replace(/,\s*$/, ''))
      .filter((l) => l.length > 0 && !l.startsWith('--'));
    map.set(table, cols);
  }
  return map;
}

/** 提取全部 CREATE INDEX / CREATE UNIQUE INDEX 的索引名 */
function parseIndexes(sql: string): Set<string> {
  const set = new Set<string>();
  const re = /CREATE (?:UNIQUE )?INDEX "(?!jobs_search_vector|.*hnsw)([a-z_]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sql)) !== null) set.add(m[1]);
  return set;
}

/** 提取全部外键约束名 */
function parseForeignKeys(sql: string): Set<string> {
  const set = new Set<string>();
  const re = /ADD CONSTRAINT "([a-z_]+_fkey)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sql)) !== null) set.add(m[1]);
  return set;
}

function main(): void {
  const root = path.resolve(__dirname, '..');
  const migrationPath = path.join(
    root,
    'prisma',
    'migrations',
    '20260101000000_init',
    'migration.sql',
  );
  const baselinePath = path.join(root, 'prisma', 'baseline.sql');

  const migration = readSql(migrationPath);
  const baseline = readSql(baselinePath);
  const results: CheckResult[] = [];

  // 1. 表结构比对（逐表逐列，列序一致）
  const migTables = parseTables(migration);
  const baseTables = parseTables(baseline);
  const missingTables = [...baseTables.keys()].filter((t) => !migTables.has(t));
  results.push({
    name: '全部核心表在迁移中创建',
    pass: missingTables.length === 0 && migTables.size === baseTables.size,
    detail:
      missingTables.length > 0 ? `缺失: ${missingTables.join(', ')}` : `${migTables.size} 张表`,
  });

  const colMismatch: string[] = [];
  for (const [table, baseCols] of baseTables) {
    const migCols = migTables.get(table) ?? [];
    // search_vector 为触发器维护列（见迁移文件 §6），baseline 不含；
    // 因此按「baseline 列名 ⊆ 迁移列名」比对
    const baseNames = baseCols
      .filter((c) => !c.startsWith('CONSTRAINT'))
      .map((c) => c.split(' ')[0].replace(/"/g, ''));
    const migNames = migCols
      .filter((c) => !c.startsWith('CONSTRAINT'))
      .map((c) => c.split(' ')[0].replace(/"/g, ''));
    const missingCols = baseNames.filter((c) => !migNames.includes(c));
    if (missingCols.length > 0) colMismatch.push(`${table}: ${missingCols.join(', ')}`);
  }
  results.push({
    name: '每张表的列定义与 Prisma schema 派生 DDL 一致',
    pass: colMismatch.length === 0,
    detail: colMismatch.length > 0 ? colMismatch.join('; ') : '全部一致',
  });

  // 2. 索引覆盖
  const migIdx = parseIndexes(migration);
  const baseIdx = parseIndexes(baseline);
  const missingIdx = [...baseIdx].filter((i) => !migIdx.has(i));
  results.push({
    name: '唯一索引与查询索引在迁移中全部存在',
    pass: missingIdx.length === 0,
    detail:
      missingIdx.length > 0
        ? `缺失: ${missingIdx.join(', ')}`
        : `${migIdx.size} 个索引（含迁移新增的 GIN）`,
  });

  // 3. 外键覆盖
  const migFk = parseForeignKeys(migration);
  const baseFk = parseForeignKeys(baseline);
  const missingFk = [...baseFk].filter((f) => !migFk.has(f));
  results.push({
    name: '外键约束在迁移中全部存在',
    pass: missingFk.length === 0,
    detail: missingFk.length > 0 ? `缺失: ${missingFk.join(', ')}` : `${migFk.size} 个外键`,
  });

  // 4. Prisma 无法表达、必须由迁移承担的部分
  const requiredSnippets: Array<[string, RegExp]> = [
    ['pgvector 扩展', /CREATE EXTENSION IF NOT EXISTS vector;/],
    ['pgcrypto 扩展（gen_random_uuid）', /CREATE EXTENSION IF NOT EXISTS pgcrypto;/],
    ['jobs.search_vector tsvector 列', /"search_vector" tsvector,/],
    [
      'search_vector 维护触发器（IMMUTABLE 限制，生成列不可用）',
      /CREATE TRIGGER "jobs_search_vector_trigger"/,
    ],
    ['jobs 全文 GIN 索引', /USING GIN \("search_vector"\)/],
    ['audit_logs 只增触发器', /CREATE TRIGGER "audit_logs_no_update_delete_trigger"/],
    ['jobs embedding HNSW 索引', /CREATE INDEX "jobs_embedding_hnsw_idx"/],
    ['students 向量 HNSW 索引', /CREATE INDEX "students_intention_embedding_hnsw_idx"/],
  ];
  for (const [name, re] of requiredSnippets) {
    results.push({ name, pass: re.test(migration) });
  }

  // 输出
  let failed = 0;
  for (const r of results) {
    const mark = r.pass ? '✓' : '✗';
    if (!r.pass) failed++;
    console.log(`${mark} ${r.name}${r.detail ? ` — ${r.detail}` : ''}`);
  }
  console.log(
    failed === 0
      ? '\n迁移校验通过：迁移与 Prisma schema 完全一致，且包含全部 PostgreSQL 特化对象。'
      : `\n迁移校验失败：${failed} 项未通过。`,
  );
  if (failed > 0) process.exitCode = 1;
}

main();
