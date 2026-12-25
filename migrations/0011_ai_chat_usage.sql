-- Migration 0011: per-user daily counter for the AI assistant (/api/sop/chat).
--
-- Anyone who can sign in can call the assistant, and every call costs the club Gemini quota.
-- This table backs a daily cap per account (AI_CHAT_DAILY_LIMIT / AI_CHAT_DAILY_LIMIT_VIEWER).
-- `day` is a UTC calendar date ("YYYY-MM-DD").

CREATE TABLE IF NOT EXISTS ai_chat_usage (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day        TEXT    NOT NULL,
  count      INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT    NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, day)
);
