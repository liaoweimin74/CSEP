-- ==========================================================================
-- JING-20 M1 补齐 · F1-07 密码找回
--
-- 高熵一次性重置令牌仅保存 SHA-256 摘要；邮件链接原文不落库。
-- 同一账号请求新令牌时，应用层将旧未用令牌标记为已使用；
-- 有效期 30 分钟，已激活账号才允许确认重置。
-- ==========================================================================

CREATE TABLE "password_reset_tokens" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "token_hash" VARCHAR(64) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "used_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "password_reset_tokens_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "password_reset_tokens_token_hash_key"
  ON "password_reset_tokens" ("token_hash");

CREATE INDEX "password_reset_tokens_user_id_used_at_idx"
  ON "password_reset_tokens" ("user_id", "used_at");

CREATE INDEX "password_reset_tokens_expires_at_idx"
  ON "password_reset_tokens" ("expires_at");

-- 记录密码重置时间；重置后早于该时间签发的 JWT 在 validate 阶段全部拒绝。
ALTER TABLE "users"
  ADD COLUMN "password_changed_at" TIMESTAMPTZ(3);

ALTER TABLE "password_reset_tokens"
  ADD CONSTRAINT "password_reset_tokens_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users" ("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
