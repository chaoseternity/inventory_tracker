-- Migration 0009: Add 'developer' role to users.role CHECK constraint.
--
-- SQLite cannot alter a CHECK constraint, so the users table is rebuilt. Cloudflare D1 ignores
-- PRAGMA foreign_keys = OFF inside migrations, and with foreign keys enabled DROP TABLE performs
-- an implicit DELETE of every row first. That implicit DELETE fires the child tables' ON DELETE
-- actions: defer_foreign_keys only postpones the constraint CHECK, it does not stop CASCADE /
-- SET NULL from running. Without the save/restore below, dropping `users` would:
--   - delete every row of event_oics, event_ics, event_deployments, reservations, handover_codes
--     (their user column is ON DELETE CASCADE), and
--   - null out events.created_by, event_equipment.added_by, sop_documents.uploaded_by,
--     resources.uploaded_by, audit_sessions.started_by and audit_records.scanned_by
--     (ON DELETE SET NULL).
-- The rows are copied aside first and put back once the new `users` table (same ids) is in place.

PRAGMA defer_foreign_keys = ON;

-- 1. Save the rows that the implicit DELETE would cascade away.
CREATE TABLE m0009_event_oics        AS SELECT * FROM event_oics;
CREATE TABLE m0009_event_ics         AS SELECT * FROM event_ics;
CREATE TABLE m0009_event_deployments AS SELECT * FROM event_deployments;
CREATE TABLE m0009_reservations      AS SELECT * FROM reservations;
CREATE TABLE m0009_handover_codes    AS SELECT * FROM handover_codes;

-- 2. Save the user links that the implicit DELETE would set to NULL.
CREATE TABLE m0009_events_created_by AS
  SELECT id, created_by FROM events WHERE created_by IS NOT NULL;
CREATE TABLE m0009_event_equipment_added_by AS
  SELECT event_id, equipment_id, section, added_by FROM event_equipment WHERE added_by IS NOT NULL;
CREATE TABLE m0009_sop_uploaded_by AS
  SELECT id, uploaded_by FROM sop_documents WHERE uploaded_by IS NOT NULL;
CREATE TABLE m0009_resources_uploaded_by AS
  SELECT id, uploaded_by FROM resources WHERE uploaded_by IS NOT NULL;
CREATE TABLE m0009_audit_sessions_started_by AS
  SELECT id, started_by FROM audit_sessions WHERE started_by IS NOT NULL;
CREATE TABLE m0009_audit_records_scanned_by AS
  SELECT id, scanned_by FROM audit_records WHERE scanned_by IS NOT NULL;

-- 3. Rebuild users with the new CHECK constraint (ids are preserved).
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

-- 4. Put the cascaded rows back. Each table is emptied first so the restore is exact even if
--    some future SQLite/D1 behaviour leaves rows in place.
DELETE FROM event_oics;
INSERT INTO event_oics SELECT * FROM m0009_event_oics;
DELETE FROM event_ics;
INSERT INTO event_ics SELECT * FROM m0009_event_ics;
DELETE FROM event_deployments;
INSERT INTO event_deployments SELECT * FROM m0009_event_deployments;
DELETE FROM handover_codes;
INSERT INTO handover_codes SELECT * FROM m0009_handover_codes;
DELETE FROM reservations;
INSERT INTO reservations SELECT * FROM m0009_reservations;

-- 5. Restore the user links that were set to NULL.
UPDATE events
SET created_by = (SELECT b.created_by FROM m0009_events_created_by b WHERE b.id = events.id)
WHERE id IN (SELECT id FROM m0009_events_created_by);

UPDATE event_equipment
SET added_by = (
  SELECT b.added_by FROM m0009_event_equipment_added_by b
  WHERE b.event_id = event_equipment.event_id
    AND b.equipment_id = event_equipment.equipment_id
    AND b.section = event_equipment.section
)
WHERE EXISTS (
  SELECT 1 FROM m0009_event_equipment_added_by b
  WHERE b.event_id = event_equipment.event_id
    AND b.equipment_id = event_equipment.equipment_id
    AND b.section = event_equipment.section
);

UPDATE sop_documents
SET uploaded_by = (SELECT b.uploaded_by FROM m0009_sop_uploaded_by b WHERE b.id = sop_documents.id)
WHERE id IN (SELECT id FROM m0009_sop_uploaded_by);

UPDATE resources
SET uploaded_by = (SELECT b.uploaded_by FROM m0009_resources_uploaded_by b WHERE b.id = resources.id)
WHERE id IN (SELECT id FROM m0009_resources_uploaded_by);

UPDATE audit_sessions
SET started_by = (SELECT b.started_by FROM m0009_audit_sessions_started_by b WHERE b.id = audit_sessions.id)
WHERE id IN (SELECT id FROM m0009_audit_sessions_started_by);

UPDATE audit_records
SET scanned_by = (SELECT b.scanned_by FROM m0009_audit_records_scanned_by b WHERE b.id = audit_records.id)
WHERE id IN (SELECT id FROM m0009_audit_records_scanned_by);

-- 6. Drop the temporary copies.
DROP TABLE m0009_event_oics;
DROP TABLE m0009_event_ics;
DROP TABLE m0009_event_deployments;
DROP TABLE m0009_reservations;
DROP TABLE m0009_handover_codes;
DROP TABLE m0009_events_created_by;
DROP TABLE m0009_event_equipment_added_by;
DROP TABLE m0009_sop_uploaded_by;
DROP TABLE m0009_resources_uploaded_by;
DROP TABLE m0009_audit_sessions_started_by;
DROP TABLE m0009_audit_records_scanned_by;

PRAGMA defer_foreign_keys = OFF;
