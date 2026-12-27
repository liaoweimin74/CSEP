-- ==========================================================================
-- F13 培训课程管理（v1.4 新增）
--
-- 内容：
--   1. 枚举：课程状态 / 课程资源形式 / 课程互动类型
--   2. 课程分类字典 course_categories（课程中心筛选与兴趣统计共用）
--   3. 培训课程 courses（卡片字段 + 定向范围 + 限额报名配置 + 上下架留痕）
--   4. 课程互动 course_interactions（浏览/收藏/报名/资源点击埋点，唯一去重）
--   5. 学生显式兴趣标签 student_interest_tags
-- ==========================================================================

-- --------------------------------------------------------------------------
-- 1. 枚举
-- --------------------------------------------------------------------------
CREATE TYPE "course_status" AS ENUM ('DRAFT', 'PUBLISHED', 'OFFLINE');

CREATE TYPE "course_resource_type" AS ENUM ('EXTERNAL_LINK', 'ATTACHMENT');

CREATE TYPE "course_form" AS ENUM ('ONLINE_RESOURCE', 'OFFLINE', 'LIVE');

CREATE TYPE "course_interaction_type" AS ENUM ('VIEW', 'FAVORITE', 'ENROLL', 'RESOURCE_CLICK');

-- --------------------------------------------------------------------------
-- 2. 课程分类字典
-- --------------------------------------------------------------------------
CREATE TABLE "course_categories" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" VARCHAR(60) NOT NULL,
    "description" VARCHAR(200),
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_by_id" UUID,
    "created_by_name" VARCHAR(64),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "course_categories_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "course_categories_name_key" ON "course_categories" ("name");

-- --------------------------------------------------------------------------
-- 3. 培训课程
-- --------------------------------------------------------------------------
CREATE TABLE "courses" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "title" VARCHAR(200) NOT NULL,
    "category_id" UUID NOT NULL,
    "cover_url" VARCHAR(512),
    "instructor" VARCHAR(64),
    "summary" TEXT NOT NULL,
    "form" "course_form" NOT NULL DEFAULT 'ONLINE_RESOURCE',
    "resource_type" "course_resource_type" NOT NULL DEFAULT 'EXTERNAL_LINK',
    "resource_link" VARCHAR(512),
    "resource_name" VARCHAR(255),
    "target_all" BOOLEAN NOT NULL DEFAULT true,
    "target_colleges" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "target_majors" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "target_grades" "training_stage"[] NOT NULL DEFAULT ARRAY[]::"training_stage"[],
    "capacity" SMALLINT,
    "deadline" TIMESTAMPTZ(3),
    "status" "course_status" NOT NULL DEFAULT 'DRAFT',
    "published_at" TIMESTAMPTZ(3),
    "offline_at" TIMESTAMPTZ(3),
    "last_operated_by_id" UUID,
    "last_operated_by_name" VARCHAR(64),
    "last_operated_at" TIMESTAMPTZ(3),
    "created_by_id" UUID NOT NULL,
    "created_by_name" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "courses_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "courses_status_published_at_idx" ON "courses" ("status", "published_at" DESC);

CREATE INDEX "courses_category_id_idx" ON "courses" ("category_id");

ALTER TABLE "courses" ADD CONSTRAINT "courses_category_id_fkey"
  FOREIGN KEY ("category_id") REFERENCES "course_categories" ("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- --------------------------------------------------------------------------
-- 4. 课程互动（埋点）：学生×课程×类型唯一去重
-- --------------------------------------------------------------------------
CREATE TABLE "course_interactions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "student_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "type" "course_interaction_type" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "course_interactions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "course_interactions_student_course_type_key"
  ON "course_interactions" ("student_id", "course_id", "type");

CREATE INDEX "course_interactions_course_type_idx"
  ON "course_interactions" ("course_id", "type");

CREATE INDEX "course_interactions_type_created_at_idx"
  ON "course_interactions" ("type", "created_at" DESC);

CREATE INDEX "course_interactions_student_type_idx"
  ON "course_interactions" ("student_id", "type");

ALTER TABLE "course_interactions" ADD CONSTRAINT "course_interactions_student_id_fkey"
  FOREIGN KEY ("student_id") REFERENCES "students" ("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "course_interactions" ADD CONSTRAINT "course_interactions_course_id_fkey"
  FOREIGN KEY ("course_id") REFERENCES "courses" ("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- --------------------------------------------------------------------------
-- 5. 学生显式兴趣标签
-- --------------------------------------------------------------------------
CREATE TABLE "student_interest_tags" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "student_id" UUID NOT NULL,
    "tags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "student_interest_tags_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "student_interest_tags_student_id_key" ON "student_interest_tags" ("student_id");

ALTER TABLE "student_interest_tags" ADD CONSTRAINT "student_interest_tags_student_id_fkey"
  FOREIGN KEY ("student_id") REFERENCES "students" ("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
