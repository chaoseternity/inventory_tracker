-- Migration 0009: Add 'developer' role to users.role CHECK constraint.
-- Cloudflare D1 ignores PRAGMA foreign_keys = OFF inside migrations; use defer_foreign_keys = ON
-- so DROP TABLE users does not fail foreign key checks while rebuilding the table.

PRAGMA defer_foreign_keys = ON;

CREATE TABLE users_new (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT    NOT NULL,
  email      TEXT    NOT NULL UNIQUE,
  google_id  TEXT,
  image      TEXT,
  role       TEXT    NOT NULL DEFAULT 'viewer' CHECK(role IN ('developer','admin','verified','viewer')),
  provider   TEXT    DEFAULT 'google',
  created_at TEXT    NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO users_new (id, name, email, google_id, image, role, provider, created_at)
SELECT id, name, email, google_id, image, role, provider, created_at FROM users;

DROP TABLE users;
ALTER TABLE users_new RENAME TO users;

PRAGMA defer_foreign_keys = OFF;

