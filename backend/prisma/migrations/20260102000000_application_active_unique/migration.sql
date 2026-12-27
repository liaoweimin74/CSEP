-- ==========================================================================
-- T15 投递闭环 · 同岗位防重复（数据层兜底）
--
-- 需求 §8：重复投递提示已投递，允许撤销后重投。
-- 应用层已有「进行中状态（已投递/已查看/面试邀约/已录用）禁止重复投递」校验；
-- 本迁移在数据库层增加部分唯一索引兜底并发重复提交：
--   同一学生 × 同一岗位至多存在一条进行中的投递；
--   已撤销（WITHDRAWN）/ 已拒绝（REJECTED）为终态，不占用唯一键，可重新投递。
-- ==========================================================================

CREATE UNIQUE INDEX IF NOT EXISTS "applications_student_job_active_key"
  ON "applications" ("student_id", "job_id")
  WHERE "status" IN ('SUBMITTED', 'VIEWED', 'INTERVIEW_INVITED', 'OFFERED');
