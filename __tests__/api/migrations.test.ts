/**
 * Runs the real migration files (migrations/*.sql) against SQLite the way Cloudflare D1 does:
 * foreign keys ON and each file inside one transaction. The rest of the suite bootstraps from
 * SCHEMA_SQL, so without this test a migration can destroy data and nothing notices.
 */
import Database from "better-sqlite3";
import fs from "fs";
import path from "path";
import { SCHEMA_SQL } from "@/lib/test-db";

const MIGRATIONS_DIR = path.join(__dirname, "..", "..", "migrations");

function migrationFiles(): string[] {
  return fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d{4}_.+\.sql$/.test(f))
    .sort();
}

function applyMigration(db: Database.Database, file: string): void {
  const sqlText = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
  db.exec("BEGIN");
  try {
    db.exec(sqlText);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw new Error(`Migration ${file} failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function newDb(): Database.Database {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  return db;
}

function count(db: Database.Database, table: string): number {
  return (db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c;
}

/** Seeds one row in every table that references users, using the schema as of migration 0008. */
function seedBeforeDeveloperRole(db: Database.Database): void {
  db.exec(`
    INSERT INTO users (id, name, email, role, provider) VALUES
      (1, 'Admin', 'admin@club.test', 'admin', 'google'),
      (2, 'Member', 'member@club.test', 'verified', 'google');
    INSERT INTO equipment (id, name, location) VALUES (1, 'Camera A', 'Media Room'), (2, 'Mic B', 'Media Room');
    INSERT INTO checkouts (id, equipment_id, checked_out_by, checked_out_by_name)
      VALUES (1, 1, 2, 'Member');
    INSERT INTO events (id, name, start_time, end_time, location, created_by)
      VALUES (1, 'Open House', '2030-01-01 09:00:00', '2030-01-01 17:00:00', 'Hall', 1);
    INSERT INTO event_oics (event_id, user_id) VALUES (1, 1);
    INSERT INTO event_ics (event_id, user_id, section) VALUES (1, 2, 'photo');
    INSERT INTO event_equipment (event_id, equipment_id, section, added_by) VALUES (1, 2, 'photo', 1);
    INSERT INTO event_deployments (event_id, user_id, section, added_by, response_status, response_token)
      VALUES (1, 2, 'photo', 1, 'confirmed', 'tok-123');
    INSERT INTO sop_documents (id, title, content, uploaded_by) VALUES (1, 'Camera SOP', 'Steps', 1);
    INSERT INTO resources (id, title, section, file_name, file_size, r2_key, uploaded_by)
      VALUES (1, 'Slides', 'photo', 'slides.pdf', 10, 'resources/1', 1);
    INSERT INTO reservations (id, equipment_id, reserved_by, reserved_by_name, start_time, end_time)
      VALUES (1, 2, 2, 'Member', '2030-02-01T09:00:00.000Z', '2030-02-01T12:00:00.000Z');
    INSERT INTO handover_codes (id, checkout_id, equipment_id, from_user_id, code, qr_payload, expires_at, status, claimed_by)
      VALUES (1, 1, 1, 2, 'HD-000001', '{}', '2030-01-01T00:00:00.000Z', 'claimed', 1);
    INSERT INTO audit_sessions (id, name, started_by, started_by_name) VALUES (1, 'Term audit', 1, 'Admin');
    INSERT INTO audit_records (id, session_id, equipment_id, status, scanned_by) VALUES (1, 1, 1, 'exists', 1);
  `);
}

describe("migrations", () => {
  test("every migration applies cleanly, in order, on an empty database", () => {
    const db = newDb();
    for (const file of migrationFiles()) applyMigration(db, file);
    expect(db.pragma("foreign_key_check")).toEqual([]);
    db.close();
  });

  test("0009 (developer role) keeps every row and user link that references users", () => {
    const db = newDb();
    const files = migrationFiles();
    const upTo0008 = files.filter((f) => f < "0009");
    expect(upTo0008.length).toBe(8);
    for (const file of upTo0008) applyMigration(db, file);
    seedBeforeDeveloperRole(db);

    const tables = [
      "users",
      "checkouts",
      "events",
      "event_oics",
      "event_ics",
      "event_equipment",
      "event_deployments",
      "sop_documents",
      "resources",
      "reservations",
      "handover_codes",
      "audit_sessions",
      "audit_records",
    ];
    const before = Object.fromEntries(tables.map((t) => [t, db.prepare(`SELECT * FROM ${t} ORDER BY 1, 2`).all()]));

    applyMigration(db, files.find((f) => f.startsWith("0009"))!);

    for (const t of tables) {
      expect({ table: t, rows: db.prepare(`SELECT * FROM ${t} ORDER BY 1, 2`).all() }).toEqual({
        table: t,
        rows: before[t],
      });
    }
    expect(db.pragma("foreign_key_check")).toEqual([]);

    // The point of the migration: the new role is accepted, and unknown roles still are not.
    db.prepare("UPDATE users SET role = 'developer' WHERE id = 1").run();
    expect(() => db.prepare("UPDATE users SET role = 'owner' WHERE id = 2").run()).toThrow(/CHECK/i);

    // No temporary copies are left behind.
    const leftovers = db
      .prepare("SELECT name FROM sqlite_master WHERE name LIKE 'm0009_%' OR name = 'users_new'")
      .all();
    expect(leftovers).toEqual([]);

    // Child foreign keys still point at the rebuilt users table.
    expect(() => db.prepare("INSERT INTO event_oics (event_id, user_id) VALUES (1, 999)").run()).toThrow(
      /FOREIGN KEY/i
    );
    db.close();
  });

  test("later migrations keep existing rows too", () => {
    const db = newDb();
    const files = migrationFiles();
    for (const file of files.filter((f) => f < "0009")) applyMigration(db, file);
    seedBeforeDeveloperRole(db);
    const counts = () =>
      Object.fromEntries(
        ["users", "checkouts", "event_deployments", "reservations", "handover_codes", "audit_records"].map((t) => [
          t,
          count(db, t),
        ])
      );
    const before = counts();
    for (const file of files.filter((f) => f >= "0009")) applyMigration(db, file);
    expect(counts()).toEqual(before);
    expect(db.pragma("foreign_key_check")).toEqual([]);
    db.close();
  });

  test("the migrated schema has the same tables and columns as the test schema (SCHEMA_SQL)", () => {
    const migrated = newDb();
    for (const file of migrationFiles()) applyMigration(migrated, file);
    const bootstrap = newDb();
    bootstrap.exec(SCHEMA_SQL);

    const shape = (db: Database.Database) => {
      const tables = (
        db
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'd1_%' ORDER BY name")
          .all() as { name: string }[]
      ).map((t) => t.name);
      return Object.fromEntries(
        tables.map((t) => [
          t,
          (db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name).sort(),
        ])
      );
    };
    expect(shape(migrated)).toEqual(shape(bootstrap));
    migrated.close();
    bootstrap.close();
  });
});
