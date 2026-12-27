-- ==========================================================================
-- 学生就业平台（CSEP）· 核心数据模型初始化迁移
-- 数据库：PostgreSQL 16 + pgvector + tsvector 全文索引
--
-- 内容：
--   1. 扩展：pgcrypto（gen_random_uuid）、pgvector（vector 类型）
--   2. 枚举 + 11 张核心表 + 外键与索引（由 Prisma schema 派生）
--   3. jobs.search_vector tsvector 列 + 维护触发器（技能标签数组转文本
--      所用的 array_to_string 为 STABLE，生成列校验不通过，故用触发器）
--   4. GIN 全文索引
--   5. audit_logs 只增触发器（禁止 UPDATE / DELETE）
--   6. HNSW 向量索引
--
-- 应用：deploy/ docker compose（pgvector/pgvector:pg16）或本地 PostgreSQL 16
-- ==========================================================================

-- --------------------------------------------------------------------------
-- 1. 扩展
-- --------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS vector;

-- --------------------------------------------------------------------------
-- 2. 枚举
-- --------------------------------------------------------------------------

-- 四类角色：学生 / 企业 / 就业办管理员 / 系统管理员
CREATE TYPE "user_role" AS ENUM ('STUDENT', 'ENTERPRISE', 'EMPLOYMENT_ADMIN', 'SYSTEM_ADMIN');

-- 账号状态：待审核 / 正常 / 审核驳回 / 禁用
CREATE TYPE "account_status" AS ENUM ('PENDING_REVIEW', 'ACTIVE', 'REJECTED', 'DISABLED');

-- 性别
CREATE TYPE "gender" AS ENUM ('MALE', 'FEMALE', 'OTHER', 'UNDISCLOSED');

-- 学历层次；ANY（不限）仅用于岗位学历要求
CREATE TYPE "education_level" AS ENUM ('ASSOCIATE', 'BACHELOR', 'MASTER', 'DOCTORATE', 'ANY');

-- 工作性质：全职 / 实习 / 兼职
CREATE TYPE "employment_type" AS ENUM ('FULL_TIME', 'INTERNSHIP', 'PART_TIME');

-- 学生隐私档位：对企业可见（参与匹配）/ 仅就业办可见 / 完全隐私
CREATE TYPE "privacy_level" AS ENUM ('VISIBLE_TO_ENTERPRISE', 'ADMIN_ONLY', 'PRIVATE');

-- 企业规模
CREATE TYPE "enterprise_scale" AS ENUM ('UNDER_20', 'SIZE_20_100', 'SIZE_100_500', 'OVER_500');

-- 岗位来源类型：手工发布 / 抓取
CREATE TYPE "job_source_type" AS ENUM ('MANUAL', 'CRAWLED');

-- 岗位状态：草稿 / 待审核 / 已发布 / 已下架 / 已过期 / 审核驳回
CREATE TYPE "job_status" AS ENUM ('DRAFT', 'PENDING_REVIEW', 'PUBLISHED', 'OFFLINE', 'EXPIRED', 'REJECTED');

-- 投递状态：已投递 / 已查看 / 面试邀约 / 已录用 / 已拒绝 / 已撤销
CREATE TYPE "application_status" AS ENUM ('SUBMITTED', 'VIEWED', 'INTERVIEW_INVITED', 'OFFERED', 'REJECTED', 'WITHDRAWN');

-- 抓取源类型：政府平台 / 公共服务平台 / 大厂公开校招页（公开公告）
CREATE TYPE "crawl_source_type" AS ENUM ('GOVERNMENT', 'PUBLIC_SERVICE', 'COMPANY_CAREER');

-- 抓取源合规校验状态：待校验 / 已通过 / 未通过
CREATE TYPE "compliance_status" AS ENUM ('PENDING', 'PASSED', 'FAILED');

-- 抓取任务状态：待抓取 / 抓取中 / 成功 / 失败 / 部分成功
CREATE TYPE "crawl_status" AS ENUM ('PENDING', 'RUNNING', 'SUCCESS', 'FAILED', 'PARTIAL');

-- 抓取触发方式：定时 / 手动
CREATE TYPE "crawl_trigger" AS ENUM ('SCHEDULED', 'MANUAL');

-- 通知类型：系统 / 审核 / 匹配 / 投递
CREATE TYPE "notification_type" AS ENUM ('SYSTEM', 'AUDIT', 'MATCH', 'APPLICATION');

-- 通知渠道：站内 / 邮件 / 短信
CREATE TYPE "notification_channel" AS ENUM ('IN_APP', 'EMAIL', 'SMS');

-- 通知发送状态：待发送 / 已发送 / 发送失败
CREATE TYPE "delivery_status" AS ENUM ('PENDING', 'SENT', 'FAILED');

-- 审计结果：成功 / 失败 / 审核驳回 / 越权拒绝
CREATE TYPE "audit_result" AS ENUM ('SUCCESS', 'FAILURE', 'REJECTED', 'DENIED');

-- --------------------------------------------------------------------------
-- 3. 表
-- --------------------------------------------------------------------------

-- 3.1 账号 users
CREATE TABLE "users" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "username" VARCHAR(64) NOT NULL,
    "password_hash" VARCHAR(255) NOT NULL,
    "role" "user_role" NOT NULL,
    "status" "account_status" NOT NULL DEFAULT 'PENDING_REVIEW',
    "name" VARCHAR(64) NOT NULL,
    "email" VARCHAR(255),
    "phone" VARCHAR(32),
    "email_verified_at" TIMESTAMPTZ(3),
    "rejection_reason" TEXT,
    "failed_login_attempts" SMALLINT NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMPTZ(3),
    "last_login_at" TIMESTAMPTZ(3),
    "notify_in_app" BOOLEAN NOT NULL DEFAULT true,
    "notify_email" BOOLEAN NOT NULL DEFAULT true,
    "notify_sms" BOOLEAN NOT NULL DEFAULT false,
    "marketing_opt_in" BOOLEAN NOT NULL DEFAULT false,
    "marketing_opt_in_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- 3.2 学生简历 students
CREATE TABLE "students" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "student_no" VARCHAR(32) NOT NULL,
    "name" VARCHAR(64) NOT NULL,
    "gender" "gender" NOT NULL DEFAULT 'UNDISCLOSED',
    "major" VARCHAR(120) NOT NULL,
    "degree" "education_level" NOT NULL,
    "enrollment_year" SMALLINT NOT NULL,
    "graduation_year" SMALLINT NOT NULL,
    "school" VARCHAR(120) NOT NULL DEFAULT '本校',
    "summary" TEXT,
    "education_experiences" JSONB NOT NULL DEFAULT '[]',
    "skills" JSONB NOT NULL DEFAULT '[]',
    "projects" JSONB NOT NULL DEFAULT '[]',
    "expected_job_direction" VARCHAR(120),
    "expected_cities" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "expected_salary_min" INTEGER,
    "expected_salary_max" INTEGER,
    "employment_type" "employment_type" NOT NULL DEFAULT 'FULL_TIME',
    "portfolio_links" JSONB NOT NULL DEFAULT '[]',
    "resume_attachment" JSONB,
    "privacy_level" "privacy_level" NOT NULL DEFAULT 'ADMIN_ONLY',
    "profile_completeness" SMALLINT NOT NULL DEFAULT 0,
    "intention_embedding" vector(1536),
    "experience_embedding" vector(1536),
    "embedding_model" VARCHAR(100),
    "embedding_updated_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "students_pkey" PRIMARY KEY ("id")
);

-- 3.3 企业 enterprises
CREATE TABLE "enterprises" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "unified_social_credit_code" VARCHAR(32) NOT NULL,
    "industry" VARCHAR(100),
    "scale" "enterprise_scale",
    "contact_name" VARCHAR(64) NOT NULL,
    "contact_phone" VARCHAR(32),
    "description" TEXT,
    "website" VARCHAR(512),
    "business_license_key" VARCHAR(512) NOT NULL,
    "business_license_name" VARCHAR(255),
    "business_license_mime_type" VARCHAR(100),
    "business_license_uploaded_at" TIMESTAMPTZ(3),
    "status" "account_status" NOT NULL DEFAULT 'PENDING_REVIEW',
    "rejection_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "enterprises_pkey" PRIMARY KEY ("id")
);

-- 3.4 岗位 jobs
CREATE TABLE "jobs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "enterprise_id" UUID,
    "company_name" VARCHAR(200) NOT NULL,
    "source_type" "job_source_type" NOT NULL DEFAULT 'MANUAL',
    "crawl_source_id" UUID,
    "source_external_id" VARCHAR(200),
    "source_url" VARCHAR(1024),
    "title" VARCHAR(200) NOT NULL,
    "description" TEXT NOT NULL,
    "salary_min" INTEGER,
    "salary_max" INTEGER,
    "location" VARCHAR(120) NOT NULL,
    "city" VARCHAR(64),
    "education_requirement" "education_level" NOT NULL DEFAULT 'ANY',
    "major_requirement" VARCHAR(200),
    "skill_tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "employment_type" "employment_type" NOT NULL DEFAULT 'FULL_TIME',
    "headcount" INTEGER,
    "deadline" TIMESTAMPTZ(3),
    "status" "job_status" NOT NULL DEFAULT 'DRAFT',
    "rejection_reason" TEXT,
    "published_at" TIMESTAMPTZ(3),
    "crawl_confidence" DECIMAL(4,3),
    "needs_manual_review" BOOLEAN NOT NULL DEFAULT false,
    "crawl_raw" JSONB,
    "crawled_at" TIMESTAMPTZ(3),
    "search_vector" tsvector,
    "embedding" vector(1536),
    "embedding_model" VARCHAR(100),
    "embedding_updated_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "jobs_pkey" PRIMARY KEY ("id")
);

-- 3.5 投递 applications
CREATE TABLE "applications" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "student_id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "status" "application_status" NOT NULL DEFAULT 'SUBMITTED',
    "resume_snapshot" JSONB NOT NULL,
    "attachment_snapshot" JSONB,
    "match_score_snapshot" DECIMAL(5,2),
    "employer_note" TEXT,
    "status_history" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "applications_pkey" PRIMARY KEY ("id")
);

-- 3.6 匹配结果 match_results
CREATE TABLE "match_results" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "student_id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "match_score" DECIMAL(5,2) NOT NULL,
    "skill_score" DECIMAL(5,2) NOT NULL,
    "education_major_score" DECIMAL(5,2) NOT NULL,
    "location_score" DECIMAL(5,2) NOT NULL,
    "salary_score" DECIMAL(5,2) NOT NULL,
    "direction_semantic_score" DECIMAL(5,2) NOT NULL,
    "experience_semantic_score" DECIMAL(5,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "dimension_reasons" JSONB,
    "weights_snapshot" JSONB,
    "algorithm_version" VARCHAR(32) NOT NULL DEFAULT 'v1',
    "computed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "match_results_pkey" PRIMARY KEY ("id")
);

-- 3.7 抓取源 crawl_sources
CREATE TABLE "crawl_sources" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" VARCHAR(120) NOT NULL,
    "base_url" VARCHAR(512) NOT NULL,
    "source_type" "crawl_source_type" NOT NULL,
    "rule" JSONB NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "cron_expression" VARCHAR(100) NOT NULL DEFAULT '0 2 * * *',
    "rate_limit_ms" INTEGER NOT NULL DEFAULT 1000,
    "compliance_status" "compliance_status" NOT NULL DEFAULT 'PENDING',
    "compliance_checked_at" TIMESTAMPTZ(3),
    "compliance_note" TEXT,
    "last_crawl_at" TIMESTAMPTZ(3),
    "last_crawl_status" "crawl_status",
    "last_success_at" TIMESTAMPTZ(3),
    "last_error_message" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "crawl_sources_pkey" PRIMARY KEY ("id")
);

-- 3.8 抓取日志 crawl_logs
CREATE TABLE "crawl_logs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "source_id" UUID,
    "source_name" VARCHAR(120),
    "status" "crawl_status" NOT NULL DEFAULT 'PENDING',
    "triggered_by" "crawl_trigger" NOT NULL DEFAULT 'SCHEDULED',
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(3),
    "duration_ms" INTEGER,
    "total_count" INTEGER NOT NULL DEFAULT 0,
    "success_count" INTEGER NOT NULL DEFAULT 0,
    "failed_count" INTEGER NOT NULL DEFAULT 0,
    "new_job_count" INTEGER NOT NULL DEFAULT 0,
    "updated_count" INTEGER NOT NULL DEFAULT 0,
    "duplicate_count" INTEGER NOT NULL DEFAULT 0,
    "low_confidence_count" INTEGER NOT NULL DEFAULT 0,
    "error_message" TEXT,
    "detail" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "crawl_logs_pkey" PRIMARY KEY ("id")
);

-- 3.9 通知 notifications
CREATE TABLE "notifications" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "type" "notification_type" NOT NULL DEFAULT 'SYSTEM',
    "channel" "notification_channel" NOT NULL DEFAULT 'IN_APP',
    "title" VARCHAR(200) NOT NULL,
    "content" TEXT NOT NULL,
    "link" VARCHAR(512),
    "metadata" JSONB,
    "is_read" BOOLEAN NOT NULL DEFAULT false,
    "read_at" TIMESTAMPTZ(3),
    "delivery_status" "delivery_status" NOT NULL DEFAULT 'SENT',
    "sent_at" TIMESTAMPTZ(3),
    "error_message" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- 3.10 审计日志 audit_logs（含审核记录）
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "actor_id" UUID,
    "actor_role" "user_role",
    "actor_name" VARCHAR(64),
    "action" VARCHAR(100) NOT NULL,
    "target_type" VARCHAR(64),
    "target_id" VARCHAR(128),
    "result" "audit_result" NOT NULL,
    "reason" TEXT,
    "detail" JSONB,
    "ip_address" VARCHAR(64),
    "user_agent" VARCHAR(512),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- 3.11 系统配置 system_configs
CREATE TABLE "system_configs" (
    "key" VARCHAR(100) NOT NULL,
    "value" JSONB NOT NULL,
    "category" VARCHAR(50) NOT NULL DEFAULT 'general',
    "description" VARCHAR(255),
    "is_secret" BOOLEAN NOT NULL DEFAULT false,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "system_configs_pkey" PRIMARY KEY ("key")
);

-- --------------------------------------------------------------------------
-- 4. 唯一索引
-- --------------------------------------------------------------------------

CREATE UNIQUE INDEX "users_username_key" ON "users"("username");
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");
CREATE UNIQUE INDEX "students_user_id_key" ON "students"("user_id");
CREATE UNIQUE INDEX "students_student_no_key" ON "students"("student_no");
CREATE UNIQUE INDEX "enterprises_user_id_key" ON "enterprises"("user_id");
CREATE UNIQUE INDEX "enterprises_name_key" ON "enterprises"("name");
CREATE UNIQUE INDEX "enterprises_unified_social_credit_code_key" ON "enterprises"("unified_social_credit_code");
CREATE UNIQUE INDEX "match_results_student_id_job_id_key" ON "match_results"("student_id", "job_id");
CREATE UNIQUE INDEX "crawl_sources_name_key" ON "crawl_sources"("name");

-- --------------------------------------------------------------------------
-- 5. 普通索引 / 复合索引
-- --------------------------------------------------------------------------

CREATE INDEX "users_role_status_idx" ON "users"("role", "status");
CREATE INDEX "users_status_idx" ON "users"("status");
CREATE INDEX "students_privacy_level_graduation_year_idx" ON "students"("privacy_level", "graduation_year");
CREATE INDEX "students_major_idx" ON "students"("major");
CREATE INDEX "students_degree_idx" ON "students"("degree");
CREATE INDEX "students_expected_job_direction_idx" ON "students"("expected_job_direction");
CREATE INDEX "enterprises_status_idx" ON "enterprises"("status");
CREATE INDEX "enterprises_industry_idx" ON "enterprises"("industry");
CREATE INDEX "jobs_enterprise_id_idx" ON "jobs"("enterprise_id");
CREATE INDEX "jobs_crawl_source_id_idx" ON "jobs"("crawl_source_id");
CREATE INDEX "jobs_status_published_at_idx" ON "jobs"("status", "published_at" DESC);
CREATE INDEX "jobs_status_city_idx" ON "jobs"("status", "city");
CREATE INDEX "jobs_city_idx" ON "jobs"("city");
CREATE INDEX "jobs_employment_type_idx" ON "jobs"("employment_type");
CREATE INDEX "jobs_deadline_idx" ON "jobs"("deadline");
CREATE INDEX "jobs_source_type_idx" ON "jobs"("source_type");
CREATE INDEX "jobs_company_title_location_idx" ON "jobs"("company_name", "title", "location");
CREATE INDEX "jobs_crawl_source_external_id_idx" ON "jobs"("crawl_source_id", "source_external_id");
CREATE INDEX "applications_student_id_status_idx" ON "applications"("student_id", "status");
CREATE INDEX "applications_job_id_status_idx" ON "applications"("job_id", "status");
CREATE INDEX "applications_student_id_job_id_idx" ON "applications"("student_id", "job_id");
CREATE INDEX "applications_created_at_idx" ON "applications"("created_at" DESC);
CREATE INDEX "match_results_student_score_idx" ON "match_results"("student_id", "match_score" DESC);
CREATE INDEX "match_results_job_score_idx" ON "match_results"("job_id", "match_score" DESC);
CREATE INDEX "match_results_computed_at_idx" ON "match_results"("computed_at" DESC);
CREATE INDEX "crawl_sources_enabled_source_type_idx" ON "crawl_sources"("enabled", "source_type");
CREATE INDEX "crawl_sources_compliance_status_idx" ON "crawl_sources"("compliance_status");
CREATE INDEX "crawl_logs_source_started_at_idx" ON "crawl_logs"("source_id", "started_at" DESC);
CREATE INDEX "crawl_logs_status_idx" ON "crawl_logs"("status");
CREATE INDEX "crawl_logs_started_at_idx" ON "crawl_logs"("started_at" DESC);
CREATE INDEX "notifications_user_id_is_read_idx" ON "notifications"("user_id", "is_read");
CREATE INDEX "notifications_user_id_type_idx" ON "notifications"("user_id", "type");
CREATE INDEX "notifications_user_id_created_at_idx" ON "notifications"("user_id", "created_at" DESC);
CREATE INDEX "notifications_delivery_status_idx" ON "notifications"("delivery_status");
CREATE INDEX "audit_logs_created_at_idx" ON "audit_logs"("created_at" DESC);
CREATE INDEX "audit_logs_actor_id_created_at_idx" ON "audit_logs"("actor_id", "created_at" DESC);
CREATE INDEX "audit_logs_target_idx" ON "audit_logs"("target_type", "target_id");
CREATE INDEX "audit_logs_action_created_at_idx" ON "audit_logs"("action", "created_at" DESC);
CREATE INDEX "system_configs_category_idx" ON "system_configs"("category");

-- --------------------------------------------------------------------------
-- 6. jobs 全文检索：GIN 索引 + search_vector 维护触发器
--    search_vector 为普通 tsvector 列，由触发器在写入时自动维护：
--    title A 权重 / city + 技能标签 B 权重 / description C 权重。
--    不用生成列的原因：生成列表达式要求 IMMUTABLE，而 array_to_string
--    （技能标签数组转文本）在 PostgreSQL 中是 STABLE，无法通过校验；
--    触发器方案是 PG 社区对「tsvector + 数组列」的标准做法。
-- --------------------------------------------------------------------------

CREATE INDEX "jobs_search_vector_idx" ON "jobs" USING GIN ("search_vector");

CREATE OR REPLACE FUNCTION "jobs_search_vector_update"() RETURNS trigger AS $$
BEGIN
    NEW."search_vector" :=
        setweight(to_tsvector('simple', coalesce(NEW."title", '')), 'A') ||
        setweight(to_tsvector('simple', coalesce(NEW."city", '')), 'B') ||
        setweight(to_tsvector('simple', coalesce(array_to_string(NEW."skill_tags", ' '), '')), 'B') ||
        setweight(to_tsvector('simple', coalesce(NEW."description", '')), 'C');
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "jobs_search_vector_trigger"
    BEFORE INSERT OR UPDATE OF "title", "city", "skill_tags", "description" ON "jobs"
    FOR EACH ROW
    EXECUTE FUNCTION "jobs_search_vector_update"();

-- --------------------------------------------------------------------------
-- 7. audit_logs 只增保护：禁止 UPDATE / DELETE
-- --------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION "audit_logs_no_update_delete"() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'audit_logs 为只增表：禁止 % 操作（audit_log id=%）', TG_OP, COALESCE(OLD."id"::text, 'n/a')
        USING ERRCODE = 'P0001';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "audit_logs_no_update_delete_trigger"
    BEFORE UPDATE OR DELETE ON "audit_logs"
    FOR EACH ROW
    EXECUTE FUNCTION "audit_logs_no_update_delete"();

-- --------------------------------------------------------------------------
-- 8. 外键
-- --------------------------------------------------------------------------

ALTER TABLE "students" ADD CONSTRAINT "students_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "enterprises" ADD CONSTRAINT "enterprises_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_enterprise_id_fkey" FOREIGN KEY ("enterprise_id") REFERENCES "enterprises"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_crawl_source_id_fkey" FOREIGN KEY ("crawl_source_id") REFERENCES "crawl_sources"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "applications" ADD CONSTRAINT "applications_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "applications" ADD CONSTRAINT "applications_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "match_results" ADD CONSTRAINT "match_results_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "match_results" ADD CONSTRAINT "match_results_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crawl_sources" ADD CONSTRAINT "crawl_sources_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "crawl_logs" ADD CONSTRAINT "crawl_logs_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "crawl_sources"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "system_configs" ADD CONSTRAINT "system_configs_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- --------------------------------------------------------------------------
-- 9. pgvector HNSW 索引（余弦距离；embedding 维度 1536 与 AI 服务对齐）
-- --------------------------------------------------------------------------

CREATE INDEX "jobs_embedding_hnsw_idx" ON "jobs" USING hnsw ("embedding" vector_cosine_ops);
CREATE INDEX "students_intention_embedding_hnsw_idx" ON "students" USING hnsw ("intention_embedding" vector_cosine_ops);
CREATE INDEX "students_experience_embedding_hnsw_idx" ON "students" USING hnsw ("experience_embedding" vector_cosine_ops);
