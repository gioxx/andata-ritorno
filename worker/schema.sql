CREATE TABLE licences (id TEXT PRIMARY KEY, base_limit INTEGER NOT NULL DEFAULT 3, extra_slots INTEGER NOT NULL DEFAULT 0,
  email_hmac TEXT, family_id TEXT, created_at TEXT NOT NULL, expires_at TEXT, blocked_at TEXT);
CREATE INDEX licences_email ON licences(email_hmac);
CREATE INDEX licences_expires ON licences(expires_at);
CREATE TABLE codes (hash TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('family','slot')), source TEXT NOT NULL,
  stripe_session TEXT UNIQUE, email_hmac TEXT, created_at TEXT NOT NULL, redeemed_at TEXT, licence_id TEXT,
  term TEXT CHECK (term IS NULL OR term = 'year'));
CREATE TABLE families (id TEXT PRIMARY KEY, licence_id TEXT NOT NULL, name_enc TEXT NOT NULL, recovery_hash TEXT NOT NULL,
  seq INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, records_n INTEGER NOT NULL DEFAULT 0, data_bytes INTEGER NOT NULL DEFAULT 0, frozen_at TEXT);
CREATE TABLE devices (id TEXT PRIMARY KEY, family_id TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, name_enc TEXT NOT NULL,
  created_at TEXT NOT NULL, last_seen_at TEXT NOT NULL);
CREATE INDEX devices_family ON devices(family_id);
CREATE TABLE invites (hash TEXT PRIMARY KEY, family_id TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT);
CREATE INDEX invites_family ON invites(family_id);
CREATE TABLE licence_links (hash TEXT PRIMARY KEY, licence_id TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT);
CREATE TABLE records (family_id TEXT NOT NULL, rid TEXT NOT NULL, seq INTEGER NOT NULL, data TEXT NOT NULL,
  PRIMARY KEY (family_id, rid));
CREATE INDEX records_seq ON records(family_id, seq);
CREATE TABLE photos (family_id TEXT NOT NULL, pid TEXT NOT NULL, size INTEGER NOT NULL, uploaded_at TEXT NOT NULL,
  ready INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (family_id, pid));
CREATE TABLE usage (key TEXT PRIMARY KEY, bytes INTEGER NOT NULL);
CREATE TABLE device_usage (device_id TEXT PRIMARY KEY, day TEXT NOT NULL, units INTEGER NOT NULL);
INSERT INTO usage (key, bytes) SELECT 'photo_bytes', COALESCE(SUM(size), 0) FROM photos;
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE email_usage (day TEXT PRIMARY KEY, n INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS usage_weekly (week TEXT NOT NULL, metric TEXT NOT NULL, bucket TEXT NOT NULL, n INTEGER NOT NULL,
  PRIMARY KEY (week, metric, bucket));
CREATE TABLE IF NOT EXISTS pending_purges (family_id TEXT PRIMARY KEY, since TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS moderation_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, admin TEXT NOT NULL,
  family_id TEXT, licence_id TEXT, action TEXT NOT NULL, reason TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS moderation_family ON moderation_log(family_id);
