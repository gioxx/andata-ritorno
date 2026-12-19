-- Abuse handling: a family can be frozen (its phones, invites and recovery kit stop working, its
-- encrypted data stays on the server for the authorities) and then purged; its licence is blocked
-- so it cannot start a new family. Every action is logged with who took it and why.
-- Apply to every existing database BEFORE deploying the code that uses it:
--   npm run db:migrate -- --file=migrations/2026-12-19-moderation.sql
-- Not idempotent: ALTER TABLE fails if the columns already exist (then skip those two lines).
ALTER TABLE families ADD COLUMN frozen_at TEXT;
ALTER TABLE licences ADD COLUMN blocked_at TEXT;
CREATE TABLE IF NOT EXISTS moderation_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, admin TEXT NOT NULL,
  family_id TEXT, licence_id TEXT, action TEXT NOT NULL, reason TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS moderation_family ON moderation_log(family_id);
