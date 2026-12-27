-- ==========================================================================
-- F11 前置迁移：兜底创建 training_stage 枚举（培养阶段/年级）
--
-- 背景：20260104000000_f11_analytics 的 employment_records 表引用了
--       "training_stage" 枚举类型，但该枚举原先只在更晚的
--       20260105000000_f12_04_match_auto 中才创建，导致全新空库执行
--       `prisma migrate deploy` 时 f11 必然失败（错误 42704：类型不存在）。
--
-- 修复：按时间戳将本迁移插入到 f11 之前（20260103120000 < 20260104000000），
--       使全新库一次部署成功、零手工步骤；枚举取值与 schema.prisma 的
--       TrainingStage（@@map("training_stage")）及 T17 迁移完全一致。
--
-- 说明：DO $$ ... duplicate_object 兜底，可重复执行、容忍枚举已存在
--       （与 T17 迁移同款写法），对已应用过的存量库为无副作用 no-op。
-- ==========================================================================

DO $$ BEGIN
  CREATE TYPE "training_stage" AS ENUM (
    'BACHELOR_1', 'BACHELOR_2', 'BACHELOR_3', 'BACHELOR_4',
    'MASTER_1', 'MASTER_2', 'MASTER_3', 'DOCTORATE'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL; -- 幂等：重放/存量库容忍
END $$;
