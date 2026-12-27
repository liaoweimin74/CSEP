-- ==========================================================================
-- F14 学生 AI 求职助手（v1.4 新增）
--
-- 内容：
--   1. AI 会话表 ai_conversations（学生维度隔离；保留 90 天；删除即彻底删除）
--   2. AI 消息表 ai_messages（USER/ASSISTANT；引用来源 JSON；会话级联删除）
-- ==========================================================================

-- --------------------------------------------------------------------------
-- 1. AI 会话
-- --------------------------------------------------------------------------
CREATE TABLE "ai_conversations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "student_id" UUID NOT NULL,
    "title" VARCHAR(100) NOT NULL,
    "last_message_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ai_conversations_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ai_conversations_student_last_message_idx"
  ON "ai_conversations" ("student_id", "last_message_at" DESC);

-- --------------------------------------------------------------------------
-- 2. AI 消息
-- --------------------------------------------------------------------------
CREATE TABLE "ai_messages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "conversation_id" UUID NOT NULL,
    "role" VARCHAR(16) NOT NULL,
    "content" TEXT NOT NULL,
    "sources" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_messages_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ai_messages_conversation_created_at_idx"
  ON "ai_messages" ("conversation_id", "created_at");

-- 会话删除时消息级联彻底删除（F14-02 删除不可逆）
ALTER TABLE "ai_messages"
  ADD CONSTRAINT "ai_messages_conversation_id_fkey"
  FOREIGN KEY ("conversation_id") REFERENCES "ai_conversations" ("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
