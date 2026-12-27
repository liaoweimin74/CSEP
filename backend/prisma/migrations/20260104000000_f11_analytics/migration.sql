-- ==========================================================================
-- F11 就业数据分析（v1.1 新增；画像 v1.3 新增）
--
-- 内容：
--   1. 枚举：就业去向类型 / 趋势报告状态
--   2. 就业去向记录 employment_records（姓名/学号密文存储，学号 SHA-256
--      摘要参与「毕业年份+学号」唯一键，覆盖更新留痕）
--   3. 统一行业字典 industry_terms / 专业→学院字典 major_college_maps
--   4. 就业趋势报告 trend_reports（草稿→发布→下架，版本留痕）
--   5. AI 摘要缓存 ai_summary_caches（数据哈希过期重算，降级标注来源）
--   6. 学生画像跟进 student_profile_notes（指导记录 + 重点关注）
--      与企业画像合作备注 enterprise_profile_notes
-- ==========================================================================

-- --------------------------------------------------------------------------
-- 1. 枚举
-- --------------------------------------------------------------------------
CREATE TYPE "destination_type" AS ENUM ('EMPLOYED', 'FURTHER_STUDY', 'ABROAD', 'FREELANCE', 'UNEMPLOYED');

CREATE TYPE "trend_report_status" AS ENUM ('DRAFT', 'PUBLISHED', 'OFFLINE');

-- --------------------------------------------------------------------------
-- 2. 就业去向记录
-- --------------------------------------------------------------------------
CREATE TABLE "employment_records" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "graduation_year" SMALLINT NOT NULL,
    "student_no_cipher" VARCHAR(255) NOT NULL,
    "student_no_hash" VARCHAR(64) NOT NULL,
    "name_cipher" VARCHAR(255) NOT NULL,
    "major" VARCHAR(120) NOT NULL,
    "college" VARCHAR(120),
    "degree" "education_level" NOT NULL,
    "training_stage" "training_stage",
    "destination_type" "destination_type" NOT NULL,
    "employer" VARCHAR(200),
    "job_title" VARCHAR(120),
    "city" VARCHAR(64),
    "industry" VARCHAR(100),
    "industry_raw" VARCHAR(100),
    "org_nature" VARCHAR(32),
    "salary_min" INTEGER,
    "salary_max" INTEGER,
    "source" VARCHAR(16) NOT NULL DEFAULT 'MANUAL',
    "import_batch_no" VARCHAR(64),
    "overwrite_count" SMALLINT NOT NULL DEFAULT 0,
    "last_overwrite_at" TIMESTAMPTZ(3),
    "last_updated_by_id" UUID,
    "last_updated_by_name" VARCHAR(64),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "employment_records_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "employment_records_year_student_hash_key"
  ON "employment_records" ("graduation_year", "student_no_hash");

CREATE INDEX "employment_records_graduation_year_idx"
  ON "employment_records" ("graduation_year");

CREATE INDEX "employment_records_college_major_idx"
  ON "employment_records" ("college", "major");

CREATE INDEX "employment_records_major_idx"
  ON "employment_records" ("major");

CREATE INDEX "employment_records_destination_type_idx"
  ON "employment_records" ("destination_type");

CREATE INDEX "employment_records_employer_idx"
  ON "employment_records" ("employer");

-- --------------------------------------------------------------------------
-- 3. 字典表：行业 / 专业→学院
-- --------------------------------------------------------------------------
CREATE TABLE "industry_terms" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" VARCHAR(100) NOT NULL,
    "aliases" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "industry_terms_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "industry_terms_name_key" ON "industry_terms" ("name");

CREATE INDEX "industry_terms_enabled_idx" ON "industry_terms" ("enabled");

CREATE TABLE "major_college_maps" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "major" VARCHAR(120) NOT NULL,
    "college" VARCHAR(120) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "major_college_maps_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "major_college_maps_major_key" ON "major_college_maps" ("major");

CREATE INDEX "major_college_maps_college_idx" ON "major_college_maps" ("college");

-- --------------------------------------------------------------------------
-- 4. 就业趋势报告
-- --------------------------------------------------------------------------
CREATE TABLE "trend_reports" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "title" VARCHAR(200) NOT NULL,
    "graduation_year" SMALLINT NOT NULL,
    "colleges" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "majors" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "status" "trend_report_status" NOT NULL DEFAULT 'DRAFT',
    "statistics" JSONB NOT NULL,
    "ai_summary" TEXT,
    "ai_source" VARCHAR(32),
    "version" SMALLINT NOT NULL DEFAULT 1,
    "published_at" TIMESTAMPTZ(3),
    "published_by_id" UUID,
    "published_by_name" VARCHAR(64),
    "offline_at" TIMESTAMPTZ(3),
    "offline_reason" TEXT,
    "created_by_id" UUID,
    "created_by_name" VARCHAR(64),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "trend_reports_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "trend_reports_status_published_at_idx"
  ON "trend_reports" ("status", "published_at" DESC);

CREATE INDEX "trend_reports_graduation_year_idx"
  ON "trend_reports" ("graduation_year");

-- --------------------------------------------------------------------------
-- 5. AI 摘要缓存
-- --------------------------------------------------------------------------
CREATE TABLE "ai_summary_caches" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "target_type" VARCHAR(32) NOT NULL,
    "target_id" VARCHAR(64) NOT NULL,
    "data_hash" VARCHAR(64) NOT NULL,
    "content" TEXT NOT NULL,
    "source" VARCHAR(32) NOT NULL,
    "generated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ai_summary_caches_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ai_summary_caches_target_key"
  ON "ai_summary_caches" ("target_type", "target_id");

-- --------------------------------------------------------------------------
-- 6. 画像跟进：学生指导记录/重点关注 + 企业合作备注
-- --------------------------------------------------------------------------
CREATE TABLE "student_profile_notes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "student_id" UUID NOT NULL,
    "kind" VARCHAR(16) NOT NULL,
    "method" VARCHAR(32),
    "content" TEXT NOT NULL,
    "next_step" TEXT,
    "flagged" BOOLEAN,
    "created_by_id" UUID NOT NULL,
    "created_by_name" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "student_profile_notes_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "student_profile_notes_student_kind_idx"
  ON "student_profile_notes" ("student_id", "kind", "created_at" DESC);

CREATE TABLE "enterprise_profile_notes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "enterprise_id" UUID NOT NULL,
    "contact" VARCHAR(64),
    "content" TEXT NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_by_name" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "enterprise_profile_notes_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "enterprise_profile_notes_enterprise_idx"
  ON "enterprise_profile_notes" ("enterprise_id", "created_at" DESC);
