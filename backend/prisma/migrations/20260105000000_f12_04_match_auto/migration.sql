-- ==========================================================================
-- F12-04 毕业学年自动开启匹配
--
-- 内容（schema.prisma 已预留的字段，本迁移补齐数据库列）：
--   1. 枚举：培养阶段/年级 training_stage（v1.1 分年级指导 + 毕业学年判定）
--   2. students.grade_stage：培养阶段/年级（默认本科大一）
--   3. students.match_enabled：匹配开关（F2-08 v1.1：非毕业年级默认关闭，
--      进入毕业学年由系统自动开启；可在个人中心手动提前开启）
--   4. students.match_enabled_at：匹配开启时间
--   5. students.match_auto_enabled：是否为系统在毕业学年自动开启（幂等去重标记）
--   6. students.match_enabled_idx：匹配开关索引
-- ==========================================================================

-- --------------------------------------------------------------------------
-- 1. 枚举：培养阶段/年级
--    全新库场景下已由 20260103120000_f11_training_stage_enum 提前创建，
--    此处 duplicate_object 兜底，保证可重复执行（与 T17 迁移同款写法）。
-- --------------------------------------------------------------------------
DO $$ BEGIN
  CREATE TYPE "training_stage" AS ENUM ('BACHELOR_1', 'BACHELOR_2', 'BACHELOR_3', 'BACHELOR_4', 'MASTER_1', 'MASTER_2', 'MASTER_3', 'DOCTORATE');
EXCEPTION
  WHEN duplicate_object THEN NULL; -- 幂等：重放/前置迁移已创建时容忍
END $$;

-- --------------------------------------------------------------------------
-- 2. 学生表新增列
-- --------------------------------------------------------------------------
ALTER TABLE "students" ADD COLUMN "grade_stage" "training_stage" NOT NULL DEFAULT 'BACHELOR_1';
ALTER TABLE "students" ADD COLUMN "match_enabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "students" ADD COLUMN "match_enabled_at" TIMESTAMPTZ(3);
ALTER TABLE "students" ADD COLUMN "match_auto_enabled" BOOLEAN NOT NULL DEFAULT false;

-- --------------------------------------------------------------------------
-- 3. 索引
-- --------------------------------------------------------------------------
CREATE INDEX "students_match_enabled_idx" ON "students"("match_enabled");
