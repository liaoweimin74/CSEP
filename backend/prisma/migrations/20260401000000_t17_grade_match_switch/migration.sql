-- ==========================================================================
-- T17 学生年级字段与匹配开关（JING-5 / F1-01 / F2-01 v1.1 / F2-08）
--
-- 内容（与 prisma/schema.prisma 对齐，schema 先行、本迁移补齐 DDL）：
--   1. 枚举 training_stage：本科大一~大四 / 硕士研一~研三 / 博士（8 值）
--   2. students 新列：
--      - grade_stage          培养阶段/年级（默认 BACHELOR_1）
--      - match_enabled        企业双向匹配开关（默认 false：低年级默认关闭）
--      - match_enabled_at     开关开启时间（毕业学年自动开启或手动提前开启）
--      - match_auto_enabled   是否为系统在毕业学年自动开启（默认 false）
--   3. 索引 students_match_enabled_idx（match_enabled，企业侧资格过滤）
--
-- 回填：grade_stage 按入学年份 + 学历推断（see prisma/t17-backfill.ts，幂等可重跑）；
--       match_enabled 默认 false，毕业学年自动开启由 T17 扫描/惰性兜底完成（不在此回填）。
-- ==========================================================================

-- --------------------------------------------------------------------------
-- 1. 枚举 training_stage（8 值，与 Prisma enum TrainingStage @@map 一致）
-- --------------------------------------------------------------------------
DO $$ BEGIN
  CREATE TYPE "training_stage" AS ENUM (
    'BACHELOR_1', 'BACHELOR_2', 'BACHELOR_3', 'BACHELOR_4',
    'MASTER_1', 'MASTER_2', 'MASTER_3', 'DOCTORATE'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL; -- 幂等：重放/已应用环境跳过
END $$;

-- --------------------------------------------------------------------------
-- 2. students 新列（IF NOT EXISTS：幂等，兼容 schema 已手动补列的环境）
-- --------------------------------------------------------------------------
ALTER TABLE "students" ADD COLUMN IF NOT EXISTS "grade_stage" "training_stage" NOT NULL DEFAULT 'BACHELOR_1';
ALTER TABLE "students" ADD COLUMN IF NOT EXISTS "match_enabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "students" ADD COLUMN IF NOT EXISTS "match_enabled_at" TIMESTAMPTZ(3);
ALTER TABLE "students" ADD COLUMN IF NOT EXISTS "match_auto_enabled" BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN "students"."grade_stage" IS '培养阶段/年级（v1.1）：用于分年级指导与毕业学年自动开启匹配';
COMMENT ON COLUMN "students"."match_enabled" IS '匹配开关（F2-08 v1.1）：低年级默认关闭不参与匹配；进入毕业学年自动开启，可手动提前开启';
COMMENT ON COLUMN "students"."match_enabled_at" IS '开关开启时间（毕业学年自动开启或手动提前开启）';
COMMENT ON COLUMN "students"."match_auto_enabled" IS '是否为系统在毕业学年自动开启（展示口径与重复开启去重）';

-- --------------------------------------------------------------------------
-- 3. 索引
-- --------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS "students_match_enabled_idx" ON "students"("match_enabled");
