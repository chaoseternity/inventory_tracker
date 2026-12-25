import { sql, ensureSchema, batch, stmt, rawStmt, query, type BoundStatement } from "./d1";
import { deleteSopFile, deleteResourceFile } from "./r2";
import { isAdminRole } from "./utils";
import { formatLongDateTime, parseDbDate, parseDueDate } from "./timezone";
import { createImportMatcher } from "./import-match";
import { parseEquipmentLabelId, parseNumericEquipmentId } from "./equipment-code";
import type {
  Equipment,
  EquipmentDetail,
  Checkout,
  User,
  Role,
  EquipmentStatus,
  Condition,
  Tag,
  AppEvent,
  EventStatus,
  EventSection,
  EventEquipmentLog,
  SectionEquipmentItem,
  SectionDeploymentItem,
  EventMember,
  SOPDocument,
  ResourceItem,
  DeploymentResponseStatus,
  NFCCard,
  NFCMemberData,
  NFCCheckoutItem,
  UserProfileData,
  UserProfileEvent,
  UserProfileCheckout,
  ReminderType,
  CheckoutReminder,
  ReminderProcessResult,
  Reservation,
  ReservationStatus,
  ReservationConflictCheck,
  HandoverCode,
  AuditSession,
  AuditSessionStatus,
  AuditRecord,
  StorageCabinet,
  StorageShelf,
  StorageMapConfigCabinet,
} from "./types";
import { sendDeploymentInvitationEmail, sendOverdueReminderEmail } from "./email";
import { sendClubWebhook, isClubWebhookConfigured } from "./webhook";

export function getDeveloperEmails(): Set<string> {
  const raw = process.env.DEVELOPER_EMAILS ?? "";
  return new Set(
    raw.split(",").map((e) => e.trim().toLowerCase()).filter(Boolean)
  );
}

/** True if the email is listed in DEVELOPER_EMAILS (such accounts are assigned the developer role). */
export function isConfiguredDeveloperEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return getDeveloperEmails().has(email.trim().toLowerCase());
}

// ---------------------------------------------------------------------------
// Error types (route handlers can map these to 4xx responses)
// ---------------------------------------------------------------------------

/** updateUserRole: the target account is listed in DEVELOPER_EMAILS and cannot be modified here. */
export class ConfiguredDeveloperError extends Error {
  constructor(message = "This account is a configured developer (DEVELOPER_EMAILS) and cannot be modified here.") {
    super(message);
    this.name = "ConfiguredDeveloperError";
  }
}

/** createReservation: the request is invalid (bad times, unavailable equipment, bad notes...). */
export class ReservationValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReservationValidationError";
  }
}

/** saveStorageMapConfig: the cabinets configuration is malformed. */
export class StorageMapConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StorageMapConfigError";
  }
}

/** createTag / tag normalisation: the tag name is empty or too long. */
export class InvalidTagNameError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidTagNameError";
  }
}

// ---------------------------------------------------------------------------
// User helpers
// ---------------------------------------------------------------------------

/**
 * Automatically applies the effective role based on DEVELOPER_EMAILS.
 * Also triggers a background sync to persist the role to SQLite if out of sync.
 */
export function applyEffectiveUserRole<T extends { email?: string | null; role: Role }>(user: T): T {
  if (user && user.email) {
    if (isConfiguredDeveloperEmail(user.email)) {
      if (user.role !== "developer") {
        void sql`UPDATE users SET role = 'developer' WHERE LOWER(email) = LOWER(${user.email})`.catch(() => {});
      }
      return { ...user, role: "developer" as Role };
    } else if (user.role === "developer") {
      const fallbackRole: Role = "viewer";
      void sql`UPDATE users SET role = ${fallbackRole} WHERE LOWER(email) = LOWER(${user.email})`.catch(() => {});
      return { ...user, role: fallbackRole };
    }
  }
  return user;
}

/** How long one isolate trusts its last developer-role sync before repeating it. */
const DEVELOPER_SYNC_INTERVAL_MS = 60_000;
let lastDeveloperSync: { key: string; at: number } | null = null;

/**
 * Makes the stored `developer` role match DEVELOPER_EMAILS, in ONE statement: listed accounts
 * are promoted, and accounts that are no longer listed are demoted to viewer (the same result
 * applyEffectiveUserRole gives them on read). The stored role matters for SQL that counts
 * admins, e.g. the "last remaining admin" guard.
 *
 * Runs at most once a minute per isolate (or at once when DEVELOPER_EMAILS changed) unless
 * `force` is set; it used to cost one UPDATE per listed email on every user lookup.
 */
export async function syncConfiguredDevelopers(options?: { force?: boolean }): Promise<void> {
  const emails = [...getDeveloperEmails()].sort();
  const key = emails.join(",");
  const now = Date.now();
  if (
    !options?.force &&
    lastDeveloperSync &&
    lastDeveloperSync.key === key &&
    now - lastDeveloperSync.at < DEVELOPER_SYNC_INTERVAL_MS
  ) {
    return;
  }
  try {
    if (emails.length === 0) {
      await sql`UPDATE users SET role = 'viewer' WHERE role = 'developer'`;
    } else if (emails.length <= 45) {
      const marks = emails.map(() => "?").join(", ");
      await query(
        `UPDATE users
         SET role = CASE WHEN LOWER(email) IN (${marks}) THEN 'developer' ELSE 'viewer' END
         WHERE (LOWER(email) IN (${marks}) AND role <> 'developer')
            OR (LOWER(email) NOT IN (${marks}) AND role = 'developer')`,
        [...emails, ...emails, ...emails]
      );
    } else {
      // More addresses than fit in one statement's parameters: promote in chunks.
      for (const part of chunk(emails, MAX_IN_PARAMS)) {
        await query(
          `UPDATE users SET role = 'developer' WHERE LOWER(email) IN (${part.map(() => "?").join(", ")}) AND role <> 'developer'`,
          part
        );
      }
    }
    lastDeveloperSync = { key, at: now };
  } catch {
    // Non-fatal if schema is not ready yet
  }
}

export async function getUserByEmail(email: string): Promise<User | undefined> {
  await ensureSchema();
  await syncConfiguredDevelopers();
  const { rows } = await sql<User>`SELECT id, name, email, google_id, image, role, provider, created_at FROM users WHERE LOWER(email) = LOWER(${email})`;
  if (!rows[0]) return undefined;
  return applyEffectiveUserRole(rows[0]);
}

export async function getUserById(id: number): Promise<User | undefined> {
  if (!Number.isInteger(id) || id <= 0) return undefined;
  await ensureSchema();
  await syncConfiguredDevelopers();
  const { rows } = await sql<User>`SELECT id, name, email, google_id, image, role, provider, created_at FROM users WHERE id = ${id}`;
  if (!rows[0]) return undefined;
  return applyEffectiveUserRole(rows[0]);
}

export async function getUserByName(name: string): Promise<User | undefined> {
  const trimmed = name.trim();
  if (!trimmed) return undefined;
  await ensureSchema();
  await syncConfiguredDevelopers();
  const { rows } = await sql<User>`SELECT id, name, email, google_id, image, role, provider, created_at FROM users WHERE LOWER(name) = LOWER(${trimmed}) ORDER BY id ASC LIMIT 1`;
  if (!rows[0]) return undefined;
  return applyEffectiveUserRole(rows[0]);
}

/** Every account with this display name (case-insensitive). Names are not unique. */
export async function getUsersByName(name: string): Promise<User[]> {
  const trimmed = name.trim();
  if (!trimmed) return [];
  await ensureSchema();
  await syncConfiguredDevelopers();
  const { rows } = await sql<User>`SELECT id, name, email, google_id, image, role, provider, created_at FROM users WHERE LOWER(TRIM(name)) = LOWER(${trimmed}) ORDER BY id ASC`;
  return rows.map(applyEffectiveUserRole);
}

export async function getUserProfileData(userId: number): Promise<UserProfileData | undefined> {
  if (!Number.isInteger(userId) || userId <= 0) return undefined;
  await ensureSchema();

  const user = await getUserById(userId);
  if (!user) return undefined;

  // 1. Fetch checkouts made under this user's account. Matching by checked_out_by_name is
  // deliberately NOT done: names are not unique, so it would expose other people's history.
  // NFC-station checkouts have no user link (nfc_cards has no user column), so they are not
  // attributed to accounts.
  const { rows: checkoutRows } = await sql<{
    id: number;
    equipment_id: number;
    equipment_name: string;
    equipment_serial_number: string | null;
    equipment_location: string;
    equipment_condition: Condition;
    checked_out_by: number | null;
    checked_out_by_name: string;
    checked_out_at: string;
    expected_return_at: string | null;
    returned_at: string | null;
    notes: string | null;
    checkout_location: string | null;
    nfc_value: string | null;
  }>`
    SELECT 
      c.id, c.equipment_id,
      e.name AS equipment_name,
      e.serial_number AS equipment_serial_number,
      e.location AS equipment_location,
      e.condition AS equipment_condition,
      c.checked_out_by,
      c.checked_out_by_name,
      c.checked_out_at,
      c.expected_return_at,
      c.returned_at,
      c.notes,
      c.checkout_location,
      c.nfc_value
    FROM checkouts c
    JOIN equipment e ON e.id = c.equipment_id
    WHERE c.checked_out_by = ${userId}
    ORDER BY julianday(c.checked_out_at) DESC, c.id DESC
  `;

  const activeEquipment: UserProfileCheckout[] = [];
  const pastEquipment: UserProfileCheckout[] = [];

  for (const row of checkoutRows) {
    const item: UserProfileCheckout = {
      id: row.id,
      equipment_id: row.equipment_id,
      equipment_name: row.equipment_name,
      equipment_serial_number: row.equipment_serial_number,
      equipment_location: row.equipment_location,
      equipment_condition: row.equipment_condition,
      checked_out_by: row.checked_out_by,
      checked_out_by_name: row.checked_out_by_name,
      checked_out_at: row.checked_out_at,
      expected_return_at: row.expected_return_at,
      returned_at: row.returned_at,
      notes: row.notes,
      checkout_location: row.checkout_location,
      nfc_value: row.nfc_value ?? undefined,
    };

    if (row.returned_at === null) {
      activeEquipment.push(item);
    } else {
      pastEquipment.push(item);
    }
  }

  // 2. Fetch events where the user is OIC, Section IC, or Deployed
  // Query 2a: OIC events
  const { rows: oicEvents } = await sql<{
    event_id: number;
    event_name: string;
    description: string | null;
    start_time: string;
    end_time: string;
    location: string;
    has_rehearsal: number;
    rehearsal_start_time: string | null;
    rehearsal_end_time: string | null;
  }>`
    SELECT 
      ev.id AS event_id,
      ev.name AS event_name,
      ev.description,
      ev.start_time,
      ev.end_time,
      ev.location,
      ev.has_rehearsal,
      ev.rehearsal_start_time,
      ev.rehearsal_end_time
    FROM event_oics eo
    JOIN events ev ON ev.id = eo.event_id
    WHERE eo.user_id = ${userId}
    ORDER BY ev.start_time DESC
  `;

  // Query 2b: Section IC events
  const { rows: icEvents } = await sql<{
    event_id: number;
    event_name: string;
    description: string | null;
    start_time: string;
    end_time: string;
    location: string;
    has_rehearsal: number;
    rehearsal_start_time: string | null;
    rehearsal_end_time: string | null;
    section: EventSection;
  }>`
    SELECT 
      ev.id AS event_id,
      ev.name AS event_name,
      ev.description,
      ev.start_time,
      ev.end_time,
      ev.location,
      ev.has_rehearsal,
      ev.rehearsal_start_time,
      ev.rehearsal_end_time,
      ei.section
    FROM event_ics ei
    JOIN events ev ON ev.id = ei.event_id
    WHERE ei.user_id = ${userId}
    ORDER BY ev.start_time DESC
  `;

  // Query 2c: Section Deployed events
  const { rows: depEvents } = await sql<{
    event_id: number;
    event_name: string;
    description: string | null;
    start_time: string;
    end_time: string;
    location: string;
    has_rehearsal: number;
    rehearsal_start_time: string | null;
    rehearsal_end_time: string | null;
    section: EventSection;
    attending_rehearsal: number;
    response_status: DeploymentResponseStatus;
    responded_at: string | null;
  }>`
    SELECT 
      ev.id AS event_id,
      ev.name AS event_name,
      ev.description,
      ev.start_time,
      ev.end_time,
      ev.location,
      ev.has_rehearsal,
      ev.rehearsal_start_time,
      ev.rehearsal_end_time,
      ed.section,
      ed.attending_rehearsal,
      ed.response_status,
      ed.responded_at
    FROM event_deployments ed
    JOIN events ev ON ev.id = ed.event_id
    WHERE ed.user_id = ${userId}
    ORDER BY ev.start_time DESC
  `;

  // Map & combine all events by event_id
  const eventMap = new Map<number, UserProfileEvent>();

  const getStatus = (start: string, end: string): EventStatus => {
    // Compare as instants, not strings (stored times may be ISO or "YYYY-MM-DD HH:MM:SS").
    const now = Date.now();
    if (now < new Date(start).getTime()) return "Upcoming";
    if (now > new Date(end).getTime()) return "Completed";
    return "Ongoing";
  };

  for (const oic of oicEvents) {
    if (!eventMap.has(oic.event_id)) {
      eventMap.set(oic.event_id, {
        event_id: oic.event_id,
        event_name: oic.event_name,
        description: oic.description,
        start_time: oic.start_time,
        end_time: oic.end_time,
        location: oic.location,
        has_rehearsal: Boolean(oic.has_rehearsal),
        rehearsal_start_time: oic.rehearsal_start_time,
        rehearsal_end_time: oic.rehearsal_end_time,
        status: getStatus(oic.start_time, oic.end_time),
        roles: [],
      });
    }
    eventMap.get(oic.event_id)!.roles.push({
      type: "oic",
      label: "Overall In-Charge (OIC)",
    });
  }

  for (const ic of icEvents) {
    if (!eventMap.has(ic.event_id)) {
      eventMap.set(ic.event_id, {
        event_id: ic.event_id,
        event_name: ic.event_name,
        description: ic.description,
        start_time: ic.start_time,
        end_time: ic.end_time,
        location: ic.location,
        has_rehearsal: Boolean(ic.has_rehearsal),
        rehearsal_start_time: ic.rehearsal_start_time,
        rehearsal_end_time: ic.rehearsal_end_time,
        status: getStatus(ic.start_time, ic.end_time),
        roles: [],
      });
    }
    const secUpper = ic.section.toUpperCase();
    eventMap.get(ic.event_id)!.roles.push({
      type: "section_ic",
      section: ic.section,
      label: `${secUpper} In-Charge (IC)`,
    });
  }

  for (const dep of depEvents) {
    if (!eventMap.has(dep.event_id)) {
      eventMap.set(dep.event_id, {
        event_id: dep.event_id,
        event_name: dep.event_name,
        description: dep.description,
        start_time: dep.start_time,
        end_time: dep.end_time,
        location: dep.location,
        has_rehearsal: Boolean(dep.has_rehearsal),
        rehearsal_start_time: dep.rehearsal_start_time,
        rehearsal_end_time: dep.rehearsal_end_time,
        status: getStatus(dep.start_time, dep.end_time),
        roles: [],
      });
    }
    const secUpper = dep.section.toUpperCase();
    eventMap.get(dep.event_id)!.roles.push({
      type: "deployment",
      section: dep.section,
      label: `${secUpper} Crew`,
      response_status: dep.response_status,
      attending_rehearsal: Boolean(dep.attending_rehearsal),
      responded_at: dep.responded_at,
    });
  }

  // Sort events by start_time DESC
  const events = Array.from(eventMap.values()).sort(
    (a, b) => new Date(b.start_time).getTime() - new Date(a.start_time).getTime()
  );

  // 3. Linked member barcode: only an explicit link (nfc_cards.user_id) counts. Guessing by
  // member_name would attach someone else's card.
  const nfcCard: NFCCard | null = (await getNfcCardsByUserId(userId))[0] ?? null;

  // 4. Stats
  const activePossessionsCount = activeEquipment.length;
  const totalCheckoutsCount = activeEquipment.length + pastEquipment.length;
  const upcomingEventsCount = events.filter((e) => e.status !== "Completed").length;
  const completedEventsCount = events.filter((e) => e.status === "Completed").length;

  return {
    user,
    activeEquipment,
    pastEquipment,
    events,
    nfcCard,
    stats: {
      activePossessionsCount,
      totalCheckoutsCount,
      upcomingEventsCount,
      completedEventsCount,
    },
  };
}

export async function getAllUsers(): Promise<User[]> {
  await ensureSchema();
  await syncConfiguredDevelopers({ force: true });
  const { rows } = await sql<User>`
    SELECT id, name, email, google_id, image, role, provider, created_at
    FROM users
    ORDER BY name ASC
  `;
  return rows.map(applyEffectiveUserRole);
}

export async function countUsers(): Promise<number> {
  await ensureSchema();
  const { rows } = await sql<{ c: number | string }>`SELECT COUNT(*) as c FROM users`;
  return parseInt(String(rows[0]?.c ?? "0"), 10);
}

export async function upsertUser(params: {
  name: string;
  email: string;
  google_id: string;
  image: string | null;
  provider: string;
  role?: Role;
}): Promise<User> {
  await ensureSchema();
  const normalizedEmail = params.email.trim().toLowerCase();
  const existing = await getUserByEmail(normalizedEmail);
  const isDevEmail = isConfiguredDeveloperEmail(normalizedEmail);

  if (existing) {
    let newRole: Role;
    if (isDevEmail) {
      newRole = "developer";
    } else if (existing.role === "developer" && !isDevEmail) {
      // Demote if no longer in DEVELOPER_EMAILS
      newRole = params.role ?? "viewer";
    } else if (params.role) {
      newRole = params.role;
    } else {
      newRole = existing.role;
    }

    const newImage = params.image ?? existing.image;
    await sql`
      UPDATE users
      SET name = ${params.name},
          google_id = ${params.google_id},
          image = ${newImage},
          provider = ${params.provider},
          role = ${newRole}
      WHERE id = ${existing.id}
    `;
    return (await getUserById(existing.id))!;
  }

  // Developer role comes from DEVELOPER_EMAILS.
  // Admins are assigned via the Users page or scripts/set-role.ts.
  let role: Role = "viewer";
  if (isDevEmail) {
    role = "developer";
  } else if (params.role) {
    role = params.role;
  }

  const { rows } = await sql<User>`
    INSERT INTO users (name, email, google_id, image, role, provider)
    VALUES (${params.name}, ${normalizedEmail}, ${params.google_id}, ${params.image}, ${role}, ${params.provider})
    RETURNING id, name, email, google_id, image, role, provider, created_at
  `;
  return rows[0];
}

export async function countAdmins(): Promise<number> {
  await ensureSchema();
  await syncConfiguredDevelopers({ force: true });
  const { rows } = await sql<{ c: number | string }>`SELECT COUNT(*) as c FROM users WHERE role IN ('admin', 'developer')`;
  return parseInt(String(rows[0]?.c ?? "0"), 10);
}

export async function updateUserRole(id: number, role: Role): Promise<{ success: boolean; error?: string }> {
  await ensureSchema();
  if (!Number.isInteger(id) || id <= 0) {
    return { success: false, error: "Invalid user ID" };
  }
  const user = await getUserById(id);
  if (!user) {
    return { success: false, error: "User not found" };
  }
  if (role === "developer") {
    return {
      success: false,
      error: "The developer role cannot be assigned via the website. Configure it in DEVELOPER_EMAILS.",
    };
  }
  if (isConfiguredDeveloperEmail(user.email)) {
    throw new ConfiguredDeveloperError();
  }
  if (isAdminRole(user.role) && !isAdminRole(role)) {
    // The guard below counts stored roles, so they must reflect DEVELOPER_EMAILS first.
    await syncConfiguredDevelopers({ force: true });
    // Conditional UPDATE so two concurrent demotions can't remove the last two admins.
    const { rowCount } = await sql`
      UPDATE users SET role = ${role}
      WHERE id = ${id}
        AND (SELECT COUNT(*) FROM users WHERE role IN ('admin', 'developer') AND id <> ${id}) >= 1
    `;
    if (rowCount === 0) {
      return { success: false, error: "Cannot demote the only remaining admin account." };
    }
    return { success: true };
  }
  await sql`UPDATE users SET role = ${role} WHERE id = ${id}`;
  return { success: true };
}

export async function deleteUser(id: number): Promise<{ success: boolean; error?: string }> {
  await ensureSchema();
  if (!Number.isInteger(id) || id <= 0) {
    return { success: false, error: "Invalid user ID" };
  }
  const user = await getUserById(id);
  if (!user) {
    return { success: false, error: "User not found" };
  }
  if (isConfiguredDeveloperEmail(user.email)) {
    return {
      success: false,
      error: "This account is a configured developer in DEVELOPER_EMAILS and cannot be deleted here.",
    };
  }
  if (isAdminRole(user.role)) {
    const adminCount = await countAdmins();
    if (adminCount <= 1) {
      return { success: false, error: "Cannot delete the only remaining admin account." };
    }
  }
  const activeCheckouts = await sql`
    SELECT id FROM checkouts WHERE checked_out_by = ${id} AND returned_at IS NULL LIMIT 1
  `;
  if (activeCheckouts.rows.length > 0) {
    return {
      success: false,
      error: "Cannot delete user with active equipment checkouts. Please return all equipment first.",
    };
  }
  // reservations.reserved_by still cascades on user delete. Announce the cancellation of any
  // upcoming confirmed reservations (after the delete commits) so the freed slots don't silently
  // disappear.
  const { rows: futureReservations } = await sql<{ id: number; equipment_name: string | null; reserved_by_name: string }>`
    SELECT r.id, e.name AS equipment_name, r.reserved_by_name
    FROM reservations r
    LEFT JOIN equipment e ON e.id = r.equipment_id
    WHERE r.reserved_by = ${id}
      AND r.status = 'confirmed'
      AND julianday(r.end_time) > julianday('now')
  `;

  // All writes are applied atomically: checkout history is detached (checked_out_by_name keeps
  // the borrower's name), audit sessions get a name snapshot (started_by is ON DELETE SET NULL
  // since migration 0005), reservations are cancelled, then the user row is deleted. If a
  // checkout was opened concurrently, the DELETE fails on the checkouts FK and nothing changes.
  const buildStatements = (withAuditSnapshot: boolean): BoundStatement[] => [
    stmt`UPDATE checkouts SET checked_out_by = NULL WHERE checked_out_by = ${id} AND returned_at IS NOT NULL`,
    ...(withAuditSnapshot
      ? [
          stmt`
            UPDATE audit_sessions SET started_by_name = ${user.name}
            WHERE started_by = ${id} AND (started_by_name IS NULL OR started_by_name = '')
          `,
        ]
      : []),
    stmt`
      UPDATE reservations SET status = 'cancelled'
      WHERE reserved_by = ${id} AND status = 'confirmed' AND julianday(end_time) > julianday('now')
    `,
    stmt`DELETE FROM users WHERE id = ${id}`,
  ];
  try {
    try {
      await batch(buildStatements(true));
    } catch (err) {
      // Migration 0005 not applied yet (no started_by_name column): skip the snapshot.
      if (!(err instanceof Error) || !/started_by_name/i.test(err.message)) throw err;
      await batch(buildStatements(false));
    }
  } catch (err) {
    if (err instanceof Error && /FOREIGN KEY/i.test(err.message)) {
      return {
        success: false,
        error: "Cannot delete user with active equipment checkouts. Please return all equipment first.",
      };
    }
    throw err;
  }

  if (futureReservations.length > 0) {
    for (const r of futureReservations) {
      try {
        await sendClubWebhook({
          event: "reservation.cancelled",
          title: `❌ Reservation Cancelled: ${r.equipment_name || "Equipment"}`,
          description: `Reservation #${r.id} for **${r.equipment_name || "Equipment"}** by **${r.reserved_by_name}** was cancelled because the user account was deleted.`,
        });
      } catch {
        // Notification failures must not block account deletion.
      }
    }
  }

  return { success: true };
}

// ---------------------------------------------------------------------------
// NFC Card helpers (Dedicated card entity, separate from User accounts)
// ---------------------------------------------------------------------------

export async function getNfcCardByValue(nfcValue: string): Promise<NFCCard | undefined> {
  if (!nfcValue || typeof nfcValue !== "string") return undefined;
  const trimmed = nfcValue.trim().slice(0, 100);
  if (!trimmed) return undefined;
  await ensureSchema();
  const { rows } = await sql<NFCCard>`
    SELECT * FROM nfc_cards WHERE LOWER(nfc_value) = LOWER(${trimmed})
  `;
  return rows[0];
}

export async function getAllNfcCards(): Promise<NFCCard[]> {
  await ensureSchema();
  const { rows } = await sql<NFCCard>`
    SELECT * FROM nfc_cards ORDER BY member_name ASC
  `;
  return rows;
}

/** True when the error means nfc_cards.user_id does not exist yet (migration 0010 not applied). */
function isMissingCardUserColumn(err: unknown): boolean {
  return err instanceof Error && /user_id/i.test(err.message) && /no such column|has no column/i.test(err.message);
}

/** Thrown when a member barcode cannot be linked/edited as requested (maps to 4xx). */
export class NfcCardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NfcCardError";
  }
}

async function assertLinkableUser(userId: number): Promise<void> {
  if (!Number.isInteger(userId) || userId <= 0) throw new NfcCardError("Invalid user ID.");
  const user = await getUserById(userId);
  if (!user) throw new NfcCardError("User not found.");
}

export async function createNfcCard(params: {
  nfc_value: string;
  member_name: string;
  notes?: string;
  /** Account this barcode belongs to. Loans made with the barcode are then recorded under it. */
  user_id?: number | null;
}): Promise<NFCCard> {
  await ensureSchema();
  const val = params.nfc_value.trim();
  const name = params.member_name.trim();
  const existing = await getNfcCardByValue(val);
  if (existing) {
    throw new Error(`NFC card "${val}" already exists in the database.`);
  }
  if (params.user_id !== undefined && params.user_id !== null) {
    await assertLinkableUser(params.user_id);
    const { rows } = await sql<NFCCard>`
      INSERT INTO nfc_cards (nfc_value, member_name, notes, user_id)
      VALUES (${val}, ${name}, ${params.notes ?? null}, ${params.user_id})
      RETURNING *
    `;
    return rows[0];
  }
  const { rows } = await sql<NFCCard>`
    INSERT INTO nfc_cards (nfc_value, member_name, notes)
    VALUES (${val}, ${name}, ${params.notes ?? null})
    RETURNING *
  `;
  return rows[0];
}

export async function getNfcCardById(id: number): Promise<NFCCard | undefined> {
  if (!Number.isInteger(id) || id <= 0) return undefined;
  await ensureSchema();
  const { rows } = await sql<NFCCard>`SELECT * FROM nfc_cards WHERE id = ${id}`;
  return rows[0];
}

/** The member barcode(s) linked to an account, oldest first. Empty before migration 0010. */
export async function getNfcCardsByUserId(userId: number): Promise<NFCCard[]> {
  if (!Number.isInteger(userId) || userId <= 0) return [];
  await ensureSchema();
  try {
    const { rows } = await sql<NFCCard>`SELECT * FROM nfc_cards WHERE user_id = ${userId} ORDER BY id ASC`;
    return rows;
  } catch (err) {
    if (isMissingCardUserColumn(err)) return [];
    throw err;
  }
}

/**
 * Edits a member barcode. Only the fields given are changed; `user_id: null` unlinks the
 * account. Returns the updated card, or undefined when it does not exist.
 */
export async function updateNfcCard(
  id: number,
  changes: { member_name?: string; notes?: string | null; user_id?: number | null }
): Promise<NFCCard | undefined>;
/** @deprecated positional form kept for existing callers. */
export async function updateNfcCard(id: number, memberName: string, notes?: string): Promise<NFCCard | undefined>;
export async function updateNfcCard(
  id: number,
  changesOrName: { member_name?: string; notes?: string | null; user_id?: number | null } | string,
  legacyNotes?: string
): Promise<NFCCard | undefined> {
  if (!Number.isInteger(id) || id <= 0) {
    throw new Error("Invalid NFC card ID");
  }
  const changes =
    typeof changesOrName === "string"
      ? { member_name: changesOrName, notes: legacyNotes ?? null }
      : changesOrName;
  await ensureSchema();
  const existing = await getNfcCardById(id);
  if (!existing) return undefined;

  const name = changes.member_name === undefined ? existing.member_name : changes.member_name.trim();
  if (!name) throw new NfcCardError("Member name is required.");
  const notes = changes.notes === undefined ? existing.notes ?? null : changes.notes;

  if (changes.user_id !== undefined) {
    if (changes.user_id !== null) await assertLinkableUser(changes.user_id);
    await sql`
      UPDATE nfc_cards
      SET member_name = ${name}, notes = ${notes}, user_id = ${changes.user_id}, updated_at = CURRENT_TIMESTAMP
      WHERE id = ${id}
    `;
  } else {
    await sql`
      UPDATE nfc_cards
      SET member_name = ${name}, notes = ${notes}, updated_at = CURRENT_TIMESTAMP
      WHERE id = ${id}
    `;
  }
  return getNfcCardById(id);
}

/**
 * Deletes a member barcode. Refused while the barcode still holds equipment, because those
 * loans could then no longer be returned at the kiosk.
 */
export async function deleteNfcCard(id: number): Promise<{ success: boolean; error?: string }> {
  if (!Number.isInteger(id) || id <= 0) {
    throw new Error("Invalid NFC card ID");
  }
  await ensureSchema();
  const card = await getNfcCardById(id);
  if (!card) return { success: false, error: "Member barcode not found." };
  const { rowCount } = await sql`
    DELETE FROM nfc_cards
    WHERE id = ${id}
      AND NOT EXISTS (
        SELECT 1 FROM checkouts c
        WHERE c.returned_at IS NULL
          AND (LOWER(c.nfc_value) = LOWER(${card.nfc_value}) OR LOWER(c.nfc_id) = LOWER(${card.nfc_value}))
      )
  `;
  if (rowCount === 0) {
    return {
      success: false,
      error: `Cannot delete the barcode of ${card.member_name}: it still has equipment checked out. Return the equipment first.`,
    };
  }
  return { success: true };
}

// ---------------------------------------------------------------------------
// Equipment helpers
// ---------------------------------------------------------------------------

type EquipmentRawRow = Omit<Equipment, "tags" | "is_rehearsal"> & {
  tags: string[] | string | null;
  is_rehearsal?: boolean | number | null;
};

/**
 * Separator used when an item's tag names are aggregated into one column (ASCII unit
 * separator, char(31) in SQL). A comma would split a tag such as "Cables, HDMI" in two.
 */
const TAG_LIST_SEPARATOR = "\x1f";

function formatEquipmentRow(row: EquipmentRawRow): Equipment {
  let tags: string[] = [];
  if (Array.isArray(row.tags)) {
    tags = row.tags.filter(Boolean);
  } else if (typeof row.tags === "string") {
    tags = row.tags.split(TAG_LIST_SEPARATOR).map((t) => t.trim()).filter(Boolean);
  }

  const { is_rehearsal, ...rest } = row;
  const formatted: Equipment = {
    ...rest,
    tags,
  };
  // SQLite returns 0/1; normalise to a real boolean (only when the query selected it).
  if (is_rehearsal !== undefined) {
    formatted.is_rehearsal = Boolean(is_rehearsal);
  }

  if (formatted.active_event_id && (formatted.status === "Available" || formatted.status === "Checked Out")) {
    formatted.status = formatted.is_rehearsal ? "In Event (Rehearsal)" : "In Event";
  }

  return formatted;
}

/** SQL: "now" falls inside the event's main window. */
const EV_MAIN_ACTIVE = (ev: string) =>
  `(julianday('now') >= julianday(${ev}.start_time) AND julianday('now') <= julianday(${ev}.end_time))`;
/** SQL: "now" falls inside the event's rehearsal window (has_rehearsal set). */
const EV_REHEARSAL_ACTIVE = (ev: string) =>
  `(${ev}.has_rehearsal AND julianday('now') >= julianday(${ev}.rehearsal_start_time) AND julianday('now') <= julianday(${ev}.rehearsal_end_time))`;

/** SQL: some section of event `ev` uses equipment `e` for the rehearsal. */
const EV_USED_FOR_REHEARSAL =
  "EXISTS (SELECT 1 FROM event_equipment eer WHERE eer.event_id = ev.id AND eer.equipment_id = e.id AND eer.used_for_rehearsal)";

/**
 * One row per equipment item. Tags come from a correlated GROUP_CONCAT, the open checkout is
 * the single most recent open one, and at most one active event is chosen per item: among the
 * events whose main window is now, or whose rehearsal window is now and the item is used for
 * rehearsal in some section, the one that ends first (rehearsal end for a rehearsal match) wins,
 * with a rehearsal match preferred on ties. is_rehearsal is true when the chosen event's
 * rehearsal is running and any of the item's sections for that event is used for rehearsal.
 *
 * Append WHERE / ORDER BY clauses; alias `e` is the equipment row.
 */
const EQUIPMENT_SELECT_SQL = `
  SELECT
    e.id, e.name, e.description, e.serial_number,
    e.condition, e.location, e.status, e.created_at, e.updated_at,
    (SELECT GROUP_CONCAT(t.name, char(31)) FROM equipment_tags et JOIN tags t ON t.id = et.tag_id WHERE et.equipment_id = e.id) AS tags,
    c.id AS active_checkout_id,
    c.checked_out_by,
    c.checked_out_by_name,
    c.checked_out_at,
    c.expected_return_at,
    c.checkout_location,
    ev.id AS active_event_id,
    ev.name AS active_event_name,
    ev.location AS active_event_location,
    CASE WHEN ${EV_REHEARSAL_ACTIVE("ev")} AND ${EV_USED_FOR_REHEARSAL} THEN ev.rehearsal_start_time ELSE ev.start_time END AS active_event_start_time,
    CASE WHEN ${EV_REHEARSAL_ACTIVE("ev")} AND ${EV_USED_FOR_REHEARSAL} THEN ev.rehearsal_end_time ELSE ev.end_time END AS active_event_end_time,
    CASE WHEN ev.id IS NULL THEN 0 WHEN ${EV_REHEARSAL_ACTIVE("ev")} AND ${EV_USED_FOR_REHEARSAL} THEN 1 ELSE 0 END AS is_rehearsal
  FROM equipment e
  LEFT JOIN checkouts c ON c.id = (
    SELECT c2.id FROM checkouts c2
    WHERE c2.equipment_id = e.id AND c2.returned_at IS NULL
    ORDER BY julianday(c2.checked_out_at) DESC, c2.id DESC
    LIMIT 1
  )
  LEFT JOIN events ev ON ev.id = (
    SELECT ev2.id
    FROM event_equipment ee2
    JOIN events ev2 ON ev2.id = ee2.event_id
    WHERE ee2.equipment_id = e.id
      AND (${EV_MAIN_ACTIVE("ev2")} OR (${EV_REHEARSAL_ACTIVE("ev2")} AND ee2.used_for_rehearsal))
    ORDER BY
      julianday(CASE WHEN ${EV_REHEARSAL_ACTIVE("ev2")} AND ee2.used_for_rehearsal THEN ev2.rehearsal_end_time ELSE ev2.end_time END) ASC,
      (CASE WHEN ${EV_REHEARSAL_ACTIVE("ev2")} AND ee2.used_for_rehearsal THEN 1 ELSE 0 END) DESC,
      ev2.id ASC
    LIMIT 1
  )
`;

export async function getAllEquipment(): Promise<Equipment[]> {
  await ensureSchema();
  const { rows } = await query<EquipmentRawRow>(`${EQUIPMENT_SELECT_SQL} ORDER BY e.updated_at DESC, e.id DESC`);
  return rows.map(formatEquipmentRow);
}

export async function getEquipmentById(id: number): Promise<EquipmentDetail | undefined> {
  if (!Number.isInteger(id) || id <= 0) return undefined;
  await ensureSchema();
  const { rows: eqRows } = await query<EquipmentRawRow>(`${EQUIPMENT_SELECT_SQL} WHERE e.id = ?`, [id]);

  if (eqRows.length === 0) return undefined;

  const eq = formatEquipmentRow(eqRows[0]);

  const { rows: checkouts } = await sql<Checkout>`
    SELECT * FROM checkouts WHERE equipment_id = ${id} ORDER BY checked_out_at DESC
  `;

  const { rows: event_logs } = await sql<EventEquipmentLog>`
    SELECT 
      ev.id AS event_id,
      ev.name AS event_name,
      ev.location AS event_location,
      ev.start_time,
      ev.end_time,
      ee.added_at,
      ee.used_for_rehearsal AS is_rehearsal
    FROM event_equipment ee
    JOIN events ev ON ev.id = ee.event_id
    WHERE ee.equipment_id = ${id}
    ORDER BY ee.added_at DESC
  `;

  const active_checkout = checkouts.find((c) => c.returned_at === null) ?? null;

  return {
    ...eq,
    checkouts,
    active_checkout,
    event_logs: event_logs.map((log) => ({ ...log, is_rehearsal: Boolean(log.is_rehearsal) })),
  };
}

/**
 * The item that already carries this label code (case-insensitive, trimmed), if any. A scanned
 * code resolves to the first item that carries it, so two items sharing a code would make one
 * of them impossible to scan: creating or re-coding an item must check this first.
 */
export async function findLabelCodeOwner(
  code: string | null | undefined,
  excludeId?: number
): Promise<{ id: number; name: string } | null> {
  const clean = typeof code === "string" ? code.trim() : "";
  if (!clean) return null;
  await ensureSchema();
  const { rows } = await sql<{ id: number; name: string }>`
    SELECT id, name FROM equipment
    WHERE LOWER(TRIM(serial_number)) = LOWER(${clean}) AND id != ${excludeId ?? 0}
    ORDER BY id
    LIMIT 1
  `;
  return rows[0] ?? null;
}

export async function createEquipment(params: {
  name: string;
  tags: string[];
  description?: string;
  serial_number?: string;
  condition: Condition;
  location: string;
  status: EquipmentStatus;
}): Promise<Equipment> {
  await ensureSchema();
  let status = params.status || "Available";
  let condition = params.condition || "Working";

  if (condition === "Missing" || status === "Unavailable (Missing)") {
    condition = "Missing";
    status = "Unavailable (Missing)";
  } else if (condition === "Retired" || status === "Unavailable (Retired)") {
    condition = "Retired";
    status = "Unavailable (Retired)";
  } else if (condition === "Broken") {
    if (status !== "Unavailable (In Repairs)") {
      status = "Unavailable (Broken)";
    }
  } else if (status === "Unavailable (In Repairs)" && condition === "Working") {
    status = "Available";
  }

  // Tags are resolved (found case-insensitively or created) first; the equipment row and its tag
  // links are then written atomically. Within the batch the new id is the table's MAX(id)
  // (AUTOINCREMENT ids only grow, and the batch is one transaction).
  const tagObjs = await findOrCreateTags(params.tags ?? []);
  const results = await batch<{ id: number }>([
    stmt`
      INSERT INTO equipment (name, description, serial_number, condition, location, status)
      VALUES (${params.name}, ${params.description ?? null}, ${params.serial_number?.trim() || null}, ${condition}, ${params.location}, ${status})
      RETURNING id
    `,
    ...tagObjs.map(
      (t) => stmt`INSERT INTO equipment_tags (equipment_id, tag_id) VALUES ((SELECT MAX(id) FROM equipment), ${t.id}) ON CONFLICT DO NOTHING`
    ),
  ]);

  const newId = results[0].rows[0].id;

  return (await getEquipmentById(newId)) as unknown as Equipment;
}

export async function updateEquipment(
  id: number,
  params: Partial<{
    name: string;
    tags: string[];
    description: string;
    serial_number: string;
    condition: Condition;
    location: string;
    status: EquipmentStatus;
  }>
): Promise<EquipmentDetail | undefined> {
  await ensureSchema();
  const existing = await getEquipmentById(id);
  if (!existing) return undefined;

  const { tags, ...scalars } = params;
  const statements: BoundStatement[] = [];

  // "In Event" / "In Event (Rehearsal)" are computed for display from active events
  // (formatEquipmentRow); an edit form echoing them back must not persist them.
  if (scalars.status === "In Event" || scalars.status === "In Event (Rehearsal)") {
    delete scalars.status;
  }

  if (Object.keys(scalars).length > 0) {
    // Work from the stored row, not getEquipmentById's display-formatted status.
    const stored = (
      await sql<{ status: EquipmentStatus; condition: Condition }>`SELECT status, condition FROM equipment WHERE id = ${id}`
    ).rows[0];
    if (!stored) return undefined;
    const storedStatus = stored.status;
    let nextCondition = scalars.condition ?? stored.condition;
    let nextStatus = scalars.status ?? storedStatus;

    // Condition / Status coupling for Missing
    const isMissingCond = (scalars.condition as string) === "Missing";
    const isMissingStatus = (scalars.status as string) === "Unavailable (Missing)";
    const wasMissingCond = (stored.condition as string) === "Missing";
    const wasMissingStatus = (storedStatus as string) === "Unavailable (Missing)";

    if (isMissingCond || isMissingStatus) {
      nextCondition = "Missing";
      nextStatus = "Unavailable (Missing)";
    } else if (wasMissingCond && scalars.condition !== undefined && !isMissingCond) {
      // If moving away from Missing condition and status wasn't explicitly provided, default status away from Unavailable (Missing)
      if (scalars.status === undefined || isMissingStatus) {
        nextStatus = "Available";
      }
    } else if (wasMissingStatus && scalars.status !== undefined && !isMissingStatus) {
      // If moving away from Unavailable (Missing) status and condition wasn't explicitly provided, default condition to Working
      if (scalars.condition === undefined || isMissingCond) {
        nextCondition = "Working";
      }
    }

    // Condition / Status coupling for Retired
    const isRetiredCond = (scalars.condition as string) === "Retired";
    const isRetiredStatus = (scalars.status as string) === "Unavailable (Retired)";
    const wasRetiredCond = (stored.condition as string) === "Retired";
    const wasRetiredStatus = (storedStatus as string) === "Unavailable (Retired)";

    if (isRetiredCond || isRetiredStatus) {
      nextCondition = "Retired";
      nextStatus = "Unavailable (Retired)";
    } else if (wasRetiredCond && scalars.condition !== undefined && !isRetiredCond) {
      if (scalars.status === undefined || isRetiredStatus) {
        nextStatus = "Available";
      }
    } else if (wasRetiredStatus && scalars.status !== undefined && !isRetiredStatus) {
      if (scalars.condition === undefined || isRetiredCond) {
        nextCondition = "Working";
      }
    }

    if (nextCondition === "Broken") {
      if (nextStatus !== "Unavailable (In Repairs)") {
        nextStatus = "Unavailable (Broken)";
      }
    } else if (nextStatus === "Unavailable (Broken)") {
      nextStatus = "Available";
    } else if (nextStatus === "Unavailable (In Repairs)" && nextCondition === "Working") {
      nextStatus = "Available";
    }

    // While the item is out on loan its status belongs to the loan: overwriting "Checked Out"
    // would leave an open checkout on an item that looks available (or unavailable), and
    // nothing could put it right. A request that only tries to force the status is refused;
    // a condition change (e.g. reported Broken while out) is recorded and the status follows
    // when the item is returned.
    if (existing.active_checkout && nextStatus !== storedStatus) {
      const conditionChanges = scalars.condition !== undefined && scalars.condition !== stored.condition;
      if (!conditionChanges) {
        throw new Error(
          `Cannot change the status of "${existing.name}" while it is checked out to ${existing.active_checkout.checked_out_by_name}. Return it first.`
        );
      }
    }

    // Single statement so a partial failure can't leave a half-updated row. The status is
    // only changed if nobody else (e.g. a concurrent checkout/return) changed it since we read
    // it, and never while a checkout is open (checked again here, inside the statement).
    statements.push(stmt`
      UPDATE equipment SET
        name = COALESCE(${scalars.name ?? null}, name),
        description = COALESCE(${scalars.description ?? null}, description),
        serial_number = COALESCE(${scalars.serial_number ?? null}, serial_number),
        location = COALESCE(${scalars.location ?? null}, location),
        condition = ${nextCondition},
        status = CASE
          WHEN EXISTS (SELECT 1 FROM checkouts oc WHERE oc.equipment_id = equipment.id AND oc.returned_at IS NULL) THEN status
          WHEN status = ${storedStatus} THEN ${nextStatus}
          ELSE status
        END,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ${id}
    `);
  }

  if (tags !== undefined) {
    // Resolve tags first (find case-insensitively or create), then replace the links atomically
    // together with the scalar update, so the item can never be left with its tags wiped.
    const tagObjs = await findOrCreateTags(tags);
    statements.push(stmt`DELETE FROM equipment_tags WHERE equipment_id = ${id}`);
    for (const t of tagObjs) {
      statements.push(stmt`INSERT INTO equipment_tags (equipment_id, tag_id) VALUES (${id}, ${t.id}) ON CONFLICT DO NOTHING`);
    }
    statements.push(stmt`UPDATE equipment SET updated_at = CURRENT_TIMESTAMP WHERE id = ${id}`);
  }

  await batch(statements);

  return getEquipmentById(id);
}

export interface BatchUpsertFailure {
  /** "item": an import row (`index` is its position in `items`); "delete": a deleteMissingIds entry. */
  kind: "item" | "delete";
  index: number;
  /** Equipment id, when known (existing item matched, or the id that could not be deleted). */
  id?: number;
  name: string;
  error: string;
}

export interface BatchUpsertResult {
  createdCount: number;
  updatedCount: number;
  deletedCount: number;
  retiredCount: number;
  /** Number of import rows and deletions that failed (= failed.length). */
  failedCount: number;
  failed: BatchUpsertFailure[];
  /** Informational messages (e.g. retired instead of deleted, status kept because the item is out). */
  notices: string[];
  /** Human-readable failures followed by notices (kept for backwards compatibility). */
  errors: string[];
  /** true when anything failed: the import was only partially applied. */
  partial: boolean;
}

/** A spreadsheet cell that was left blank: an existing item keeps its current value for it. */
export type ImportBlankField = "name" | "description" | "condition" | "location" | "tags";

export interface BatchUpsertItem {
  name: string;
  serial_number?: string | null;
  tags: string[];
  description?: string | null;
  condition: Condition;
  location: string;
  /**
   * Fields whose cell was blank in the sheet. When the row UPDATES an existing item these
   * fields are left untouched (a sheet with only ID + Name columns must not wipe every
   * description, reset every condition to Working and move everything to the default
   * location). When the row CREATES an item the values above are used as defaults.
   */
  blank_fields?: ImportBlankField[] | null;
  /** Item the import dialog paired this row with (see lib/import-match.ts). */
  match_id?: number | null;
}

const UNAVAILABLE_CONDITIONS: ReadonlySet<Condition> = new Set<Condition>(["Missing", "Broken", "Retired"]);

/** SQL: equipment row `alias` has an open checkout or is in an active event (julianday-based). */
const EQUIPMENT_BUSY_SQL = (alias: string) => `(
  EXISTS (SELECT 1 FROM checkouts bc WHERE bc.equipment_id = ${alias}.id AND bc.returned_at IS NULL)
  OR EXISTS (
    SELECT 1 FROM event_equipment bee JOIN events bev ON bev.id = bee.event_id
    WHERE bee.equipment_id = ${alias}.id
      AND (${EV_MAIN_ACTIVE("bev")} OR (${EV_REHEARSAL_ACTIVE("bev")} AND bee.used_for_rehearsal))
  )
)`;

/**
 * Import rows written per database round trip. Cloudflare D1 allows a limited number of
 * queries per request (50 on the Free plan) and a batch counts as one, so a 500-row request
 * must not issue one query per row: 500 rows = 20 round trips at this size.
 */
const IMPORT_GROUP_ROWS = 25;

/**
 * Imports equipment rows: matches by serial number (or by name when the row has no serial),
 * updates matches and creates the rest. Rows are written in groups (one transaction per
 * group); if a group fails it is retried row by row, so one bad row is reported in `failed`
 * and every other row is still applied.
 *
 * - Matching follows lib/import-match.ts: several rows with the same name and no serial are
 *   paired with DIFFERENT items of that name (extra rows become new items); they never all
 *   update the first one.
 * - A row without a serial number never clears an item's stored serial.
 * - Blank cells (`blank_fields`) leave an existing item's value untouched.
 * - A row that sets condition Missing/Broken/Retired on an item that is checked out or in an
 *   active event updates the condition only; the status is left alone (so the open checkout /
 *   event stays consistent) and a notice is added.
 */
export async function batchUpsertEquipment(
  items: BatchUpsertItem[],
  deleteMissingIds?: number[]
): Promise<BatchUpsertResult> {
  await ensureSchema();
  let createdCount = 0;
  let updatedCount = 0;
  let deletedCount = 0;
  let retiredCount = 0;
  const failed: BatchUpsertFailure[] = [];
  const notices: string[] = [];

  type ExistingRow = {
    id: number;
    name: string;
    display_name: string;
    serial_number: string | null;
    status: EquipmentStatus;
    condition: Condition;
    has_open_checkout: number | boolean;
    busy: number | boolean;
  };

  // Everything needed for matching is fetched up front (one query) instead of per row.
  const { rows: existingRows } = await query<ExistingRow>(`
    SELECT
      e.id,
      LOWER(TRIM(e.name)) AS name,
      e.name AS display_name,
      LOWER(TRIM(e.serial_number)) AS serial_number,
      e.status,
      e.condition,
      EXISTS (SELECT 1 FROM checkouts c WHERE c.equipment_id = e.id AND c.returned_at IS NULL) AS has_open_checkout,
      ${EQUIPMENT_BUSY_SQL("e")} AS busy
    FROM equipment e
  `);

  const existingMap = new Map<number, ExistingRow>();
  for (const eq of existingRows) existingMap.set(eq.id, eq);
  const matcher = createImportMatcher(existingRows);

  // Validate every row's tag names, then resolve all distinct tags with a fixed number of queries.
  const itemTagNames: (string[] | Error)[] = items.map((item) => {
    try {
      const names: string[] = [];
      for (const raw of item.tags ?? []) {
        if (typeof raw !== "string" || !raw.trim()) continue;
        names.push(normalizeTagName(raw));
      }
      return names;
    } catch (err) {
      return err instanceof Error ? err : new Error(String(err));
    }
  });
  const tagIdByKey = new Map<string, number>();
  const allTagNames = itemTagNames.flatMap((t) => (Array.isArray(t) ? t : []));
  let tagResolveError: Error | null = null;
  if (allTagNames.length > 0) {
    try {
      for (const t of await findOrCreateTags(allTagNames)) tagIdByKey.set(tagKey(t.name), t.id);
    } catch (err) {
      tagResolveError = err instanceof Error ? err : new Error(String(err));
    }
  }

  const tagLinkStatements = (idExpr: string, idValues: unknown[], tagIds: number[]): BoundStatement[] =>
    chunk(tagIds, MAX_IN_PARAMS).map((part) =>
      rawStmt(
        `INSERT INTO equipment_tags (equipment_id, tag_id)
         SELECT ${idExpr}, t.id FROM tags t WHERE t.id IN (${part.map(() => "?").join(", ")})
         ON CONFLICT DO NOTHING`,
        [...idValues, ...part]
      )
    );

  /** One planned row: its statements, and what to record once they have committed. */
  type Planned = {
    index: number;
    name: string;
    matchedId?: number;
    statements: BoundStatement[];
    commit: (results: { rows: { id: number }[] }[]) => void;
  };
  let pending: Planned[] = [];
  /** Existing items touched, and serials created, by rows that are planned but not yet written. */
  const pendingIds = new Set<number>();
  const pendingSerials = new Set<string>();
  const ambiguousNamesNoticed = new Set<string>();

  const runRow = async (p: Planned): Promise<void> => {
    try {
      p.commit(await batch<{ id: number }>(p.statements));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      failed.push({ kind: "item", index: p.index, id: p.matchedId, name: p.name, error: msg });
    }
  };

  const flush = async (): Promise<void> => {
    if (pending.length === 0) return;
    const group = pending;
    pending = [];
    pendingIds.clear();
    pendingSerials.clear();
    if (group.length === 1) {
      await runRow(group[0]);
      return;
    }
    let results: { rows: { id: number }[] }[];
    try {
      results = await batch<{ id: number }>(group.flatMap((p) => p.statements));
    } catch {
      // The whole group rolled back because of one row: redo it row by row so only the bad
      // row is reported and the others are still applied.
      for (const p of group) await runRow(p);
      return;
    }
    let offset = 0;
    for (const p of group) {
      p.commit(results.slice(offset, offset + p.statements.length));
      offset += p.statements.length;
    }
  };

  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    let matchedId: number | undefined;
    try {
      const tagNames = itemTagNames[index];
      if (tagNames instanceof Error) throw tagNames;
      if (tagNames.length > 0 && tagResolveError) throw tagResolveError;
      const tagIds = [...new Set(tagNames.map((n) => tagIdByKey.get(tagKey(n))))].filter(
        (id): id is number => typeof id === "number"
      );

      const serialRaw = typeof item.serial_number === "string" ? item.serial_number.trim() : "";
      const cleanSerial = serialRaw.toLowerCase();
      const cleanName = item.name ? item.name.trim().toLowerCase() : "";
      const blank = new Set<ImportBlankField>(item.blank_fields ?? []);

      // A row that refers to something an unwritten row is about to create/change has to see
      // the result of that row first.
      if (cleanSerial && pendingSerials.has(cleanSerial)) await flush();

      const match = matcher.match({ name: item.name, serial_number: serialRaw || null, match_id: item.match_id });
      const existingId = match.id ?? undefined;
      matchedId = existingId;
      if (existingId !== undefined && pendingIds.has(existingId)) await flush();

      if (match.by === "name" && match.sameNameCount > 1 && !ambiguousNamesNoticed.has(cleanName)) {
        ambiguousNamesNoticed.add(cleanName);
        notices.push(
          `${match.sameNameCount} items are named "${item.name}" and the sheet gives no ID for them, so rows were paired with those items in order. Add an ID (serial number) to each to tell them apart.`
        );
      }

      if (existingId !== undefined) {
        const current = existingMap.get(existingId);
        const currentStatus: EquipmentStatus = current ? current.status : "Available";
        // A blank Condition cell changes neither the condition nor the status.
        const keepCondition = blank.has("condition");

        // Preserve the existing status, but enforce the standard status-condition pairing.
        let nextStatus: EquipmentStatus = currentStatus;
        if (keepCondition) {
          nextStatus = currentStatus;
        } else if (item.condition === "Missing") {
          nextStatus = "Unavailable (Missing)";
        } else if (item.condition === "Retired") {
          nextStatus = "Unavailable (Retired)";
        } else if (item.condition === "Broken") {
          nextStatus = currentStatus === "Unavailable (In Repairs)" ? "Unavailable (In Repairs)" : "Unavailable (Broken)";
        } else if (item.condition === "Impaired") {
          if (
            currentStatus === "Unavailable (Missing)" ||
            currentStatus === "Unavailable (Broken)" ||
            currentStatus === "Unavailable (Retired)"
          ) {
            nextStatus = "Available";
          }
        } else if (item.condition === "Working") {
          if (
            currentStatus === "Unavailable (Missing)" ||
            currentStatus === "Unavailable (Broken)" ||
            currentStatus === "Unavailable (In Repairs)" ||
            currentStatus === "Unavailable (Retired)"
          ) {
            nextStatus = "Available";
          }
        }

        // An item that is out (open checkout) or in an active event keeps its status; only the
        // condition is recorded. The same guard is repeated inside the UPDATE, so a checkout
        // opened after the prefetch is protected too.
        const protectStatus = !keepCondition && UNAVAILABLE_CONDITIONS.has(item.condition);
        const busy = Boolean(current?.busy);
        if (protectStatus && busy && nextStatus !== currentStatus) {
          const why = current?.has_open_checkout ? "is currently checked out" : "is in an active event";
          notices.push(
            `"${item.name}" ${why}: condition set to ${item.condition}, but its status was left as "${currentStatus}" (not "${nextStatus}") so the ${current?.has_open_checkout ? "open checkout" : "event"} stays consistent.`
          );
        }

        const keepTags = blank.has("tags");
        const statements: BoundStatement[] = [
          rawStmt(
            `UPDATE equipment
             SET name = CASE WHEN ? THEN name ELSE ? END,
                 description = CASE WHEN ? THEN description ELSE ? END,
                 serial_number = COALESCE(NULLIF(TRIM(?), ''), serial_number),
                 condition = CASE WHEN ? THEN condition ELSE ? END,
                 location = CASE WHEN ? THEN location ELSE ? END,
                 status = CASE WHEN ? THEN status WHEN ? AND ${EQUIPMENT_BUSY_SQL("equipment")} THEN status ELSE ? END,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
            [
              blank.has("name") ? 1 : 0,
              item.name,
              blank.has("description") ? 1 : 0,
              item.description ?? null,
              serialRaw,
              keepCondition ? 1 : 0,
              item.condition,
              blank.has("location") ? 1 : 0,
              item.location,
              keepCondition ? 1 : 0,
              protectStatus ? 1 : 0,
              nextStatus,
              existingId,
            ]
          ),
        ];
        if (!keepTags) {
          statements.push(stmt`DELETE FROM equipment_tags WHERE equipment_id = ${existingId}`);
          statements.push(...tagLinkStatements("?", [existingId], tagIds));
        }

        pending.push({
          index,
          name: item.name,
          matchedId: existingId,
          statements,
          commit: () => {
            if (current) {
              if (!keepCondition) {
                if (!(protectStatus && busy)) current.status = nextStatus;
                current.condition = item.condition;
              }
            }
            updatedCount++;
          },
        });
        pendingIds.add(existingId);
      } else {
        let initialStatus: EquipmentStatus = "Available";
        if (item.condition === "Missing") {
          initialStatus = "Unavailable (Missing)";
        } else if (item.condition === "Retired") {
          initialStatus = "Unavailable (Retired)";
        } else if (item.condition === "Broken") {
          initialStatus = "Unavailable (Broken)";
        }

        pending.push({
          index,
          name: item.name,
          statements: [
            stmt`
              INSERT INTO equipment (name, description, serial_number, condition, location, status)
              VALUES (${item.name}, ${item.description ?? null}, ${serialRaw || null}, ${item.condition}, ${item.location}, ${initialStatus})
              RETURNING id
            `,
            // The new id is the table's MAX(id) at this point of the transaction (AUTOINCREMENT).
            ...tagLinkStatements("(SELECT MAX(id) FROM equipment)", [], tagIds),
          ],
          commit: (results) => {
            const targetId = results[0].rows[0].id;
            existingMap.set(targetId, {
              id: targetId,
              name: cleanName,
              display_name: item.name,
              serial_number: cleanSerial || null,
              status: initialStatus,
              condition: item.condition,
              has_open_checkout: 0,
              busy: 0,
            });
            // Known to the matcher as already taken: a later row with the same serial updates
            // it, a later row with the same name (and no serial) becomes another new item.
            matcher.register({ id: targetId, name: item.name, serial_number: serialRaw || null });
            createdCount++;
          },
        });
        if (cleanSerial) pendingSerials.add(cleanSerial);
      }

      if (pending.length >= IMPORT_GROUP_ROWS) await flush();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      failed.push({ kind: "item", index, id: matchedId, name: item.name, error: msg });
    }
  }
  await flush();
  failed.sort((a, b) => a.index - b.index);

  if (deleteMissingIds && deleteMissingIds.length > 0) {
    const labelOf = (id: number) => {
      const current = existingMap.get(id);
      return current
        ? `"${current.display_name}" (${current.serial_number || `ID ${current.id}`})`
        : `Equipment ID ${id}`;
    };
    let delResults: Map<number, DeleteEquipmentResult> | null = null;
    let delError: string | null = null;
    try {
      delResults = await deleteEquipmentMany(deleteMissingIds);
    } catch (err) {
      delError = err instanceof Error ? err.message : String(err);
    }
    for (let index = 0; index < deleteMissingIds.length; index++) {
      const id = deleteMissingIds[index];
      const label = labelOf(id);
      const delResult = delResults?.get(id);
      if (!delResult) {
        failed.push({ kind: "delete", index, id, name: label, error: `Could not delete ${label}: ${delError ?? "unexpected error"}` });
      } else if (delResult.success && delResult.retired) {
        // Items with checkout/reservation/audit/event history are retired, not deleted.
        retiredCount++;
        if (!delResult.alreadyRetired) {
          notices.push(`${label} has usage history, so it was retired instead of deleted.`);
        }
      } else if (delResult.success) {
        deletedCount++;
      } else {
        failed.push({ kind: "delete", index, id, name: label, error: `Could not delete ${label}: ${delResult.error}` });
      }
    }
  }

  const errors = [
    ...failed.map((f) => (f.kind === "item" ? `Error processing "${f.name}": ${f.error}` : f.error)),
    ...notices,
  ];

  return {
    createdCount,
    updatedCount,
    deletedCount,
    retiredCount,
    failedCount: failed.length,
    failed,
    notices,
    errors,
    partial: failed.length > 0,
  };
}

export interface DeleteEquipmentResult {
  success: boolean;
  error?: string;
  /** true when the item had history and was retired instead of hard-deleted. */
  retired?: boolean;
  /** true when the (retired) item was already retired before this call. */
  alreadyRetired?: boolean;
}

/**
 * Deletes (or, for items with history, retires) many items with a fixed number of database
 * round trips per 90 items, instead of several queries per item. Rules per item:
 *  - open checkout, or allocated to an upcoming/ongoing event → refused;
 *  - no history at all → hard-deleted;
 *  - otherwise → retired, and its upcoming reservations are cancelled.
 * The rules are part of the DELETE/UPDATE statements themselves, so history or a checkout
 * created concurrently is still respected.
 */
export async function deleteEquipmentMany(ids: number[]): Promise<Map<number, DeleteEquipmentResult>> {
  await ensureSchema();
  const out = new Map<number, DeleteEquipmentResult>();
  const valid: number[] = [];
  for (const id of new Set(ids)) {
    if (!Number.isInteger(id) || id <= 0) out.set(id, { success: false, error: "Invalid equipment ID." });
    else valid.push(id);
  }

  const NOT_OUT = "NOT EXISTS (SELECT 1 FROM checkouts oc WHERE oc.equipment_id = equipment.id AND oc.returned_at IS NULL)";
  const NOT_IN_UPCOMING_EVENT = `NOT EXISTS (
    SELECT 1 FROM event_equipment uee JOIN events uev ON uev.id = uee.event_id
    WHERE uee.equipment_id = equipment.id AND julianday(uev.end_time) > julianday('now')
  )`;

  for (const part of chunk(valid, MAX_IN_PARAMS)) {
    const marks = part.map(() => "?").join(", ");
    const { rows: info } = await query<{
      id: number;
      condition: Condition;
      status: EquipmentStatus;
      has_open_checkout: number | boolean;
      upcoming_event: string | null;
    }>(
      `SELECT e.id, e.condition, e.status,
         EXISTS (SELECT 1 FROM checkouts c WHERE c.equipment_id = e.id AND c.returned_at IS NULL) AS has_open_checkout,
         (SELECT ev.name FROM event_equipment ee JOIN events ev ON ev.id = ee.event_id
           WHERE ee.equipment_id = e.id AND julianday(ev.end_time) > julianday('now') LIMIT 1) AS upcoming_event
       FROM equipment e WHERE e.id IN (${marks})`,
      part
    );
    const infoById = new Map(info.map((r) => [r.id, r]));

    const results = await batch<{ id: number }>([
      // Hard-delete only items with no history. Every table below cascades from equipment, so
      // deleting an item that has been used would silently wipe its checkout / reservation /
      // audit / handover / event records.
      rawStmt(
        `DELETE FROM equipment
         WHERE id IN (${marks})
           AND NOT EXISTS (SELECT 1 FROM checkouts WHERE equipment_id = equipment.id)
           AND NOT EXISTS (SELECT 1 FROM reservations WHERE equipment_id = equipment.id)
           AND NOT EXISTS (SELECT 1 FROM audit_records WHERE equipment_id = equipment.id)
           AND NOT EXISTS (SELECT 1 FROM handover_codes WHERE equipment_id = equipment.id)
           AND NOT EXISTS (SELECT 1 FROM event_equipment WHERE equipment_id = equipment.id)
         RETURNING id`,
        part
      ),
      // What is left has history: retire it instead (unless it is out or booked for an event).
      rawStmt(
        `UPDATE equipment
         SET condition = 'Retired', status = 'Unavailable (Retired)', updated_at = CURRENT_TIMESTAMP
         WHERE id IN (${marks}) AND ${NOT_OUT} AND ${NOT_IN_UPCOMING_EVENT}
         RETURNING id`,
        part
      ),
      // A retired item can't be lent out, so its upcoming reservations are cancelled.
      rawStmt(
        `UPDATE reservations SET status = 'cancelled'
         WHERE equipment_id IN (${marks}) AND status = 'confirmed' AND julianday(end_time) > julianday('now')
           AND EXISTS (
             SELECT 1 FROM equipment re
             WHERE re.id = reservations.equipment_id AND re.condition = 'Retired' AND re.status = 'Unavailable (Retired)'
           )`,
        part
      ),
    ]);
    const deleted = new Set(results[0].rows.map((r) => r.id));
    const retired = new Set(results[1].rows.map((r) => r.id));

    for (const id of part) {
      const before = infoById.get(id);
      if (deleted.has(id)) {
        out.set(id, { success: true, retired: false });
      } else if (retired.has(id)) {
        out.set(id, {
          success: true,
          retired: true,
          alreadyRetired: before?.condition === "Retired" && before?.status === "Unavailable (Retired)",
        });
      } else if (!before) {
        out.set(id, { success: false, error: "Equipment not found." });
      } else if (before.has_open_checkout) {
        out.set(id, { success: false, error: "Cannot delete equipment with an active checkout." });
      } else if (before.upcoming_event) {
        out.set(id, {
          success: false,
          error: `Cannot delete equipment allocated to upcoming/ongoing event "${before.upcoming_event}".`,
        });
      } else {
        // It was checked out or booked between the look-up and the delete.
        out.set(id, { success: false, error: "Cannot delete equipment with an active checkout." });
      }
    }
  }
  return out;
}

export async function deleteEquipment(id: number): Promise<DeleteEquipmentResult> {
  if (!Number.isInteger(id) || id <= 0) {
    return { success: false, error: "Invalid equipment ID." };
  }
  const results = await deleteEquipmentMany([id]);
  return results.get(id) ?? { success: false, error: "Equipment not found." };
}

export async function getEquipmentByTagId(tagId: number): Promise<Equipment[]> {
  if (!Number.isInteger(tagId) || tagId <= 0) return [];
  await ensureSchema();
  const { rows } = await query<EquipmentRawRow>(
    `${EQUIPMENT_SELECT_SQL}
     WHERE EXISTS (SELECT 1 FROM equipment_tags ef WHERE ef.equipment_id = e.id AND ef.tag_id = ?)
     ORDER BY e.name ASC, e.id ASC`,
    [tagId]
  );
  return rows.map(formatEquipmentRow);
}

export async function addTagToEquipment(
  equipmentId: number,
  tagId: number
): Promise<{ success: boolean; error?: string }> {
  await ensureSchema();
  const eq = await sql`SELECT id FROM equipment WHERE id = ${equipmentId}`;
  if (eq.rows.length === 0) return { success: false, error: "Equipment not found." };
  const tag = await sql`SELECT id FROM tags WHERE id = ${tagId}`;
  if (tag.rows.length === 0) return { success: false, error: "Tag not found." };

  await sql`INSERT INTO equipment_tags (equipment_id, tag_id) VALUES (${equipmentId}, ${tagId}) ON CONFLICT DO NOTHING`;
  await sql`UPDATE equipment SET updated_at = CURRENT_TIMESTAMP WHERE id = ${equipmentId}`;

  return { success: true };
}

export async function removeTagFromEquipment(
  equipmentId: number,
  tagId: number
): Promise<{ success: boolean; error?: string }> {
  await ensureSchema();
  await sql`DELETE FROM equipment_tags WHERE equipment_id = ${equipmentId} AND tag_id = ${tagId}`;
  await sql`UPDATE equipment SET updated_at = CURRENT_TIMESTAMP WHERE id = ${equipmentId}`;
  return { success: true };
}

// ---------------------------------------------------------------------------
// Checkout helpers
// ---------------------------------------------------------------------------

/** Thrown by normalizeOccurredAt for a client-supplied action time that cannot be accepted. */
export class InvalidOccurredAtError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidOccurredAtError";
  }
}

/** Allowed station-clock skew: action times up to this far in the future are clamped to now. */
export const OCCURRED_AT_MAX_FUTURE_SKEW_MS = 2 * 60 * 1000;
/** Offline actions older than this are refused. */
export const OCCURRED_AT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const SQLITE_UTC_DATETIME_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

/**
 * Normalises an optional client-supplied event time (e.g. an offline NFC action
 * replayed later) into SQLite's "YYYY-MM-DD HH:MM:SS" UTC format. Returns null when no
 * time was given (caller uses "now").
 *
 * - Up to 2 minutes in the future (clock skew): clamped to now.
 * - Invalid, more than 2 minutes in the future, or more than 7 days old: throws
 *   InvalidOccurredAtError.
 *
 * Already-normalised "YYYY-MM-DD HH:MM:SS" values are treated as UTC, so the function
 * is idempotent.
 */
export function normalizeOccurredAt(input?: string | null): string | null {
  if (input === undefined || input === null || input === "") return null;
  if (typeof input !== "string") throw new InvalidOccurredAtError("Invalid action timestamp.");
  const trimmed = input.trim();
  const d = new Date(
    SQLITE_UTC_DATETIME_RE.test(trimmed) ? `${trimmed.replace(" ", "T")}Z` : trimmed
  );
  if (Number.isNaN(d.getTime())) {
    throw new InvalidOccurredAtError(`Invalid action timestamp "${trimmed.slice(0, 40)}".`);
  }
  const now = Date.now();
  if (d.getTime() > now + OCCURRED_AT_MAX_FUTURE_SKEW_MS) {
    throw new InvalidOccurredAtError(
      "Action timestamp is in the future. Check the station's clock and try again."
    );
  }
  if (d.getTime() < now - OCCURRED_AT_MAX_AGE_MS) {
    throw new InvalidOccurredAtError(
      "Action timestamp is more than 7 days old; offline actions must be synced within 7 days."
    );
  }
  const effective = d.getTime() > now ? new Date(now) : d;
  return effective.toISOString().replace("T", " ").slice(0, 19);
}

/** Default loan length for Equipment Checkout (kiosk) loans, which carry no due date of their own. */
export const DEFAULT_KIOSK_LOAN_HOURS = 24;

/**
 * Due time for a kiosk loan that started at `startedAt`: KIOSK_LOAN_HOURS after it (default 24).
 * Returns null when KIOSK_LOAN_HOURS is 0, negative or not a number, which turns the default off.
 */
export function kioskLoanDueAt(startedAt: Date = new Date()): string | null {
  const raw = process.env.KIOSK_LOAN_HOURS;
  const hours = raw === undefined || raw.trim() === "" ? DEFAULT_KIOSK_LOAN_HOURS : Number(raw);
  if (!Number.isFinite(hours) || hours <= 0) return null;
  return new Date(startedAt.getTime() + hours * 60 * 60 * 1000).toISOString();
}

/**
 * Confirmed reservations held by someone other than `borrowerId` that overlap the loan period
 * [now, dueAt] (just "now" when the loan has no due date), keyed by equipment id (earliest
 * first). Such a reservation blocks the checkout; the reserver's own checkout (or
 * fulfillReservation) is never blocked.
 */
export async function findBlockingReservations(
  equipmentIds: number[],
  borrowerId: number | null,
  dueAt?: string | null
): Promise<Map<number, Reservation>> {
  const out = new Map<number, Reservation>();
  const ids = [...new Set(equipmentIds)].filter((id) => Number.isInteger(id) && id > 0);
  if (ids.length === 0) return out;
  await ensureSchema();
  const due = parseDueDate(dueAt ?? null);
  const loanEnd = due && due.getTime() > Date.now() ? due.toISOString() : new Date().toISOString();
  for (const part of chunk(ids, MAX_IN_PARAMS - 4)) {
    const { rows } = await query<Reservation>(
      `SELECT r.* FROM reservations r
       WHERE r.equipment_id IN (${part.map(() => "?").join(", ")})
         AND r.status = 'confirmed'
         AND (? IS NULL OR r.reserved_by <> ?)
         AND julianday(r.start_time) <= julianday(?)
         AND julianday(r.end_time) > julianday('now')
       ORDER BY julianday(r.start_time) DESC`,
      [...part, borrowerId ?? null, borrowerId ?? null, loanEnd]
    );
    // Descending order, so the earliest reservation per item is the one left in the map.
    for (const r of rows) out.set(r.equipment_id, r);
  }
  return out;
}

export async function findBlockingReservation(
  equipmentId: number,
  borrowerId: number | null,
  dueAt?: string | null
): Promise<Reservation | undefined> {
  return (await findBlockingReservations([equipmentId], borrowerId, dueAt)).get(equipmentId);
}

export function reservationBlockMessage(equipmentName: string, r: Reservation): string {
  return `"${equipmentName}" is already reserved by ${r.reserved_by_name} from ${formatLongDateTime(r.start_time)} to ${formatLongDateTime(r.end_time)}, so it is not available for checkout over that period.`;
}

export async function createCheckout(params: {
  equipment_id: number;
  checked_out_by: number | null;
  checked_out_by_name: string;
  expected_return_at?: string | null;
  notes?: string;
  checkout_location?: string;
  nfc_value?: string;
  nfc_id?: string;
  /** Original time of the checkout (offline replay). Defaults to now. */
  checked_out_at?: string | null;
}): Promise<Checkout> {
  if (!Number.isInteger(params.equipment_id) || params.equipment_id <= 0) {
    throw new Error("Invalid equipment ID");
  }
  const checkedOutAt = normalizeOccurredAt(params.checked_out_at);
  await ensureSchema();
  const eqRes = await sql<{ id: number; name: string; status: EquipmentStatus }>`
    SELECT id, name, status FROM equipment WHERE id = ${params.equipment_id}
  `;
  if (eqRes.rows.length === 0) {
    throw new Error("Equipment not found.");
  }
  if (eqRes.rows[0].status?.toLowerCase() !== "available") {
    throw new Error(`Equipment is not available for checkout (current status: ${eqRes.rows[0].status}).`);
  }

  // Someone else's reservation covering the loan period blocks the checkout. A replayed
  // offline checkout already happened at the station, so it is recorded regardless.
  if (!checkedOutAt) {
    const blocking = await findBlockingReservation(
      params.equipment_id,
      params.checked_out_by,
      params.expected_return_at
    );
    if (blocking) throw new Error(reservationBlockMessage(eqRes.rows[0].name, blocking));
  }

  // One transaction: the checkout row is inserted only while the item is still available and
  // has no open checkout, and the status flips only once that row exists. Two concurrent
  // checkouts can't both win, and the item can never be left "Checked Out" with no checkout
  // row (or the reverse) if a statement fails.
  const val = params.nfc_value ?? params.nfc_id ?? null;
  const results = await batch<Checkout>([
    stmt`
      INSERT INTO checkouts (equipment_id, checked_out_by, checked_out_by_name, checked_out_at, expected_return_at, notes, checkout_location, nfc_value, nfc_id)
      SELECT ${params.equipment_id}, ${params.checked_out_by ?? null}, ${params.checked_out_by_name}, COALESCE(${checkedOutAt}, datetime('now')), ${params.expected_return_at ?? null}, ${params.notes ?? null}, ${params.checkout_location ?? null}, ${val}, ${val}
      WHERE EXISTS (SELECT 1 FROM equipment WHERE id = ${params.equipment_id} AND LOWER(status) = 'available')
        AND NOT EXISTS (SELECT 1 FROM checkouts WHERE equipment_id = ${params.equipment_id} AND returned_at IS NULL)
      RETURNING *
    `,
    stmt`
      UPDATE equipment SET status = 'Checked Out', updated_at = CURRENT_TIMESTAMP
      WHERE id = ${params.equipment_id}
        AND LOWER(status) = 'available'
        AND EXISTS (SELECT 1 FROM checkouts WHERE equipment_id = ${params.equipment_id} AND returned_at IS NULL)
    `,
  ]);
  const created = results[0].rows[0];
  if (!created) {
    throw new Error("Equipment is already checked out.");
  }
  return created;
}

/** SQL: the status an item goes back to when its loan ends, from its condition. */
const RETURNED_STATUS_SQL = `CASE condition
  WHEN 'Retired' THEN 'Unavailable (Retired)'
  WHEN 'Broken' THEN 'Unavailable (Broken)'
  WHEN 'Missing' THEN 'Unavailable (Missing)'
  ELSE 'Available'
END`;

/**
 * Statements that close the open checkout of one item, revoke its outstanding handover codes
 * and put the item back to its resting status. Run them in ONE batch: the first statement
 * returns the closed checkout row (none when the item had no open checkout).
 */
function returnStatements(equipmentId: number, returnedAt: string | null): BoundStatement[] {
  return [
    // A replayed (offline) return time is never allowed to precede the checkout time.
    stmt`
      UPDATE checkouts
      SET returned_at = CASE
        WHEN julianday(COALESCE(${returnedAt}, datetime('now'))) < julianday(checked_out_at) THEN checked_out_at
        ELSE COALESCE(${returnedAt}, datetime('now'))
      END
      WHERE equipment_id = ${equipmentId} AND returned_at IS NULL
      RETURNING *
    `,
    // Any outstanding handover codes for a closed checkout can no longer be claimed.
    stmt`
      UPDATE handover_codes SET status = 'revoked'
      WHERE equipment_id = ${equipmentId} AND status = 'active'
        AND checkout_id IN (SELECT id FROM checkouts WHERE equipment_id = ${equipmentId} AND returned_at IS NOT NULL)
    `,
    // Only an item that is recorded as out goes back to its resting status; an item with no
    // loan (or one an admin has since marked e.g. "In Repairs") is left alone.
    rawStmt(
      `UPDATE equipment SET status = ${RETURNED_STATUS_SQL}, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND status = 'Checked Out'
         AND NOT EXISTS (SELECT 1 FROM checkouts WHERE equipment_id = ? AND returned_at IS NULL)`,
      [equipmentId, equipmentId]
    ),
  ];
}

export async function returnCheckout(
  equipment_id: number,
  options?: { returned_at?: string | null }
): Promise<Checkout> {
  if (!Number.isInteger(equipment_id) || equipment_id <= 0) {
    throw new Error("Invalid equipment ID");
  }
  const returnedAt = normalizeOccurredAt(options?.returned_at);
  await ensureSchema();

  // One transaction: closing the checkout, revoking its handover codes and releasing the item
  // either all happen or none do. Only one concurrent return can close the open checkout.
  const results = await batch<Checkout>(returnStatements(equipment_id, returnedAt));
  const closed = results[0].rows[0];
  if (!closed) {
    throw new Error("No active checkout found for this equipment.");
  }
  return closed;
}

/**
 * Returns several items in one transaction (one database round trip however many items).
 * Items with no open checkout are skipped, so the result may be shorter than the input.
 */
export async function returnCheckouts(
  equipmentIds: number[],
  options?: { returned_at?: string | null }
): Promise<Checkout[]> {
  const ids = [...new Set(equipmentIds)];
  for (const id of ids) {
    if (!Number.isInteger(id) || id <= 0) throw new Error("Invalid equipment ID");
  }
  if (ids.length === 0) return [];
  const returnedAt = normalizeOccurredAt(options?.returned_at);
  await ensureSchema();
  const results = await batch<Checkout>(ids.flatMap((id) => returnStatements(id, returnedAt)));
  const closed: Checkout[] = [];
  for (let i = 0; i < ids.length; i++) {
    const row = results[i * 3].rows[0];
    if (row) closed.push(row);
  }
  return closed;
}

export async function getActiveCheckoutByEquipmentId(equipmentId: number): Promise<Checkout | undefined> {
  await ensureSchema();
  const { rows } = await sql<Checkout>`
    SELECT * FROM checkouts 
    WHERE equipment_id = ${equipmentId} AND returned_at IS NULL 
    ORDER BY checked_out_at DESC 
    LIMIT 1
  `;
  return rows[0];
}

export async function getNfcMemberData(nfcValue: string): Promise<NFCMemberData | null> {
  await ensureSchema();
  const trimmed = nfcValue.trim();
  if (!trimmed) return null;

  const card = await getNfcCardByValue(trimmed);
  if (!card) return null;

  const { rows: activeCheckouts } = await sql<NFCCheckoutItem>`
    SELECT 
      c.id,
      c.equipment_id,
      c.checked_out_by,
      c.checked_out_by_name,
      c.checked_out_at,
      c.expected_return_at,
      c.returned_at,
      c.notes,
      c.checkout_location,
      c.nfc_value,
      c.nfc_id,
      e.name AS equipment_name,
      e.serial_number AS equipment_serial_number,
      e.location AS equipment_location
    FROM checkouts c
    JOIN equipment e ON e.id = c.equipment_id
    WHERE (LOWER(c.nfc_value) = LOWER(${trimmed}) OR LOWER(c.nfc_id) = LOWER(${trimmed}))
      AND c.returned_at IS NULL
    ORDER BY c.checked_out_at DESC
  `;

  const { rows: history } = await sql<NFCCheckoutItem>`
    SELECT 
      c.id,
      c.equipment_id,
      c.checked_out_by,
      c.checked_out_by_name,
      c.checked_out_at,
      c.expected_return_at,
      c.returned_at,
      c.notes,
      c.checkout_location,
      c.nfc_value,
      c.nfc_id,
      e.name AS equipment_name,
      e.serial_number AS equipment_serial_number,
      e.location AS equipment_location
    FROM checkouts c
    JOIN equipment e ON e.id = c.equipment_id
    WHERE (LOWER(c.nfc_value) = LOWER(${trimmed}) OR LOWER(c.nfc_id) = LOWER(${trimmed}))
    ORDER BY c.checked_out_at DESC
    LIMIT 100
  `;

  return {
    card,
    activeCheckouts,
    history,
  };
}

/** When a kiosk action happened: the replayed station time, or now. */
function kioskActionTime(occurredAt?: string | null): Date {
  const normalized = normalizeOccurredAt(occurredAt);
  return normalized ? new Date(`${normalized.replace(" ", "T")}Z`) : new Date();
}

export async function nfcCheckout(params: {
  equipmentId: number;
  nfcValue?: string;
  nfcId?: string;
  notes?: string;
  checkout_location?: string;
  /** Original time of the action when replayed from the offline queue. */
  occurredAt?: string | null;
  /**
   * Member the card belonged to when the action was queued offline. If the card has
   * since been reassigned to someone else, the replay is rejected.
   */
  expectedMemberName?: string | null;
}): Promise<Checkout> {
  await ensureSchema();
  const raw = params.nfcValue ?? params.nfcId ?? "";
  const trimmed = raw.trim();
  const card = await getNfcCardByValue(trimmed);
  if (!card) {
    throw new Error("NFC card not found in database.");
  }
  assertCardMember(card, params.expectedMemberName);

  // Idempotent replay: this exact checkout (same card, same original time) already exists.
  if (params.occurredAt) {
    const existing = await findReplayedNfcCheckout(params.equipmentId, trimmed, params.occurredAt);
    if (existing) return existing;
  }

  // The loan is recorded under the account the barcode is linked to (when it is linked), and
  // gets a default due time, so kiosk loans show up on the member's profile and can become
  // overdue and be reminded like any other loan.
  return await createCheckout({
    equipment_id: params.equipmentId,
    checked_out_by: card.user_id ?? null,
    checked_out_by_name: card.member_name,
    expected_return_at: kioskLoanDueAt(kioskActionTime(params.occurredAt)),
    notes: params.notes || "Checked out via Equipment Checkout",
    checkout_location: params.checkout_location,
    nfc_value: trimmed,
    nfc_id: trimmed,
    checked_out_at: params.occurredAt,
  });
}

/** Thrown when a kiosk batch could not be applied; nothing in the batch was saved. */
export class KioskBatchConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KioskBatchConflictError";
  }
}

/**
 * Checks out several items to one member barcode in ONE transaction: either every item is
 * checked out or none is. Uses a fixed number of database round trips however many items
 * there are. Callers validate availability first for precise messages; this function is the
 * race-proof final word.
 *
 * Throws KioskBatchConflictError (nothing saved) when any item stopped being available.
 */
export async function nfcCheckoutMany(params: {
  equipmentIds: number[];
  card: NFCCard;
  notes?: string;
  checkout_location?: string;
  occurredAt?: string | null;
}): Promise<Checkout[]> {
  const ids = [...new Set(params.equipmentIds)];
  for (const id of ids) {
    if (!Number.isInteger(id) || id <= 0) throw new Error("Invalid equipment ID");
  }
  if (ids.length === 0) return [];
  await ensureSchema();
  const checkedOutAt = normalizeOccurredAt(params.occurredAt);
  const dueAt = kioskLoanDueAt(kioskActionTime(params.occurredAt));
  const cardValue = params.card.nfc_value.trim();
  const notes = params.notes || "Checked out via Equipment Checkout";

  // The equipment_id sub-select yields NULL when the item is no longer available (or already
  // has an open checkout), which violates checkouts.equipment_id NOT NULL and so rolls back
  // the whole batch.
  const statements: BoundStatement[] = [];
  for (const id of ids) {
    statements.push(stmt`
      INSERT INTO checkouts (equipment_id, checked_out_by, checked_out_by_name, checked_out_at, expected_return_at, notes, checkout_location, nfc_value, nfc_id)
      VALUES (
        (SELECT e.id FROM equipment e
          WHERE e.id = ${id} AND LOWER(e.status) = 'available'
            AND NOT EXISTS (SELECT 1 FROM checkouts oc WHERE oc.equipment_id = e.id AND oc.returned_at IS NULL)),
        ${params.card.user_id ?? null}, ${params.card.member_name}, COALESCE(${checkedOutAt}, datetime('now')), ${dueAt}, ${notes}, ${params.checkout_location ?? null}, ${cardValue}, ${cardValue}
      )
      RETURNING *
    `);
    statements.push(stmt`
      UPDATE equipment SET status = 'Checked Out', updated_at = CURRENT_TIMESTAMP
      WHERE id = ${id} AND LOWER(status) = 'available'
    `);
  }

  try {
    const results = await batch<Checkout>(statements);
    return ids.map((_, i) => results[i * 2].rows[0]);
  } catch (err) {
    if (err instanceof Error && /NOT NULL constraint failed|UNIQUE constraint failed/i.test(err.message)) {
      throw new KioskBatchConflictError(
        "One of the items is no longer available (it was taken while you were scanning). Nothing was checked out; please scan again."
      );
    }
    throw err;
  }
}

export async function nfcReturn(
  equipmentId: number,
  options?: { occurredAt?: string | null; nfcValue?: string | null }
): Promise<Checkout> {
  // Idempotent replay: this card already returned the item at the original time.
  if (options?.occurredAt && options.nfcValue) {
    const existing = await findReplayedNfcReturn(equipmentId, options.nfcValue, options.occurredAt);
    if (existing) return existing;
  }
  return await returnCheckout(equipmentId, { returned_at: options?.occurredAt });
}

type EquipmentCodeRow = {
  id: number;
  name: string;
  serial_number: string | null;
  location: string;
  condition: Condition;
  status: EquipmentStatus;
};

/**
 * The item a scanned/typed code refers to, in one query. Priority (lib/equipment-code.ts):
 * serial number, "EQ-<id>" label, name, then a bare number as a database id.
 */
export async function findEquipmentRowByCode(rawCode: string): Promise<EquipmentCodeRow | undefined> {
  const code = typeof rawCode === "string" ? rawCode.trim() : "";
  if (!code) return undefined;
  await ensureSchema();
  const labelId = parseEquipmentLabelId(code);
  const numericId = parseNumericEquipmentId(code);
  const { rows } = await sql<EquipmentCodeRow>`
    SELECT id, name, serial_number, location, condition, status
    FROM equipment
    WHERE LOWER(TRIM(serial_number)) = LOWER(${code})
       OR id = ${labelId}
       OR LOWER(TRIM(name)) = LOWER(${code})
       OR id = ${numericId}
    ORDER BY
      CASE
        WHEN LOWER(TRIM(serial_number)) = LOWER(${code}) THEN 0
        WHEN id = ${labelId} THEN 1
        WHEN LOWER(TRIM(name)) = LOWER(${code}) THEN 2
        ELSE 3
      END,
      id ASC
    LIMIT 1
  `;
  return rows[0];
}

/** Equipment rows (display status, open checkout summary) for a set of ids, in one query. */
export async function getEquipmentByIds(ids: number[]): Promise<Equipment[]> {
  const clean = [...new Set(ids)].filter((id) => Number.isInteger(id) && id > 0);
  if (clean.length === 0) return [];
  await ensureSchema();
  const out: Equipment[] = [];
  for (const part of chunk(clean, MAX_IN_PARAMS)) {
    const { rows } = await query<EquipmentRawRow>(
      `${EQUIPMENT_SELECT_SQL} WHERE e.id IN (${part.map(() => "?").join(", ")})`,
      part
    );
    out.push(...rows.map(formatEquipmentRow));
  }
  return out;
}

/** The open checkout of each of the given items (items that are not out are absent). */
export async function getOpenCheckoutsByEquipmentIds(ids: number[]): Promise<Map<number, Checkout>> {
  const clean = [...new Set(ids)].filter((id) => Number.isInteger(id) && id > 0);
  const map = new Map<number, Checkout>();
  if (clean.length === 0) return map;
  await ensureSchema();
  for (const part of chunk(clean, MAX_IN_PARAMS)) {
    const { rows } = await query<Checkout>(
      `SELECT * FROM checkouts WHERE returned_at IS NULL AND equipment_id IN (${part.map(() => "?").join(", ")}) ORDER BY id ASC`,
      part
    );
    for (const row of rows) map.set(row.equipment_id, row);
  }
  return map;
}

/**
 * Bulk form of findReplayedNfcCheckout / findReplayedNfcReturn for a kiosk batch: one query
 * per kind instead of one per item. Keys are equipment ids.
 */
export async function findReplayedNfcActions(
  kind: "checkout" | "return",
  equipmentIds: number[],
  nfcValue: string,
  occurredAt: string
): Promise<Map<number, Checkout>> {
  const map = new Map<number, Checkout>();
  const occ = normalizeOccurredAt(occurredAt);
  const val = nfcValue.trim();
  const ids = [...new Set(equipmentIds)].filter((id) => Number.isInteger(id) && id > 0);
  if (!occ || !val || ids.length === 0) return map;
  await ensureSchema();
  for (const part of chunk(ids, MAX_IN_PARAMS - 8)) {
    const marks = part.map(() => "?").join(", ");
    const { rows } =
      kind === "checkout"
        ? await query<Checkout>(
            `SELECT * FROM checkouts
             WHERE equipment_id IN (${marks})
               AND returned_at IS NULL
               AND (LOWER(nfc_value) = LOWER(?) OR LOWER(nfc_id) = LOWER(?))
               AND ABS(julianday(checked_out_at) - julianday(?)) * 86400 <= ?
             ORDER BY id ASC`,
            [...part, val, val, occ, REPLAY_MATCH_TOLERANCE_SECONDS]
          )
        : await query<Checkout>(
            `SELECT * FROM checkouts c
             WHERE c.equipment_id IN (${marks})
               AND c.returned_at IS NOT NULL
               AND (LOWER(c.nfc_value) = LOWER(?) OR LOWER(c.nfc_id) = LOWER(?))
               AND (
                 julianday(c.returned_at) = julianday(CASE
                   WHEN julianday(?) < julianday(c.checked_out_at) THEN c.checked_out_at
                   ELSE ?
                 END)
                 OR (
                   NOT EXISTS (
                     SELECT 1 FROM checkouts o WHERE o.equipment_id = c.equipment_id AND o.returned_at IS NULL
                   )
                   AND ABS(julianday(c.returned_at) - julianday(?)) * 86400 <= ?
                 )
               )
             ORDER BY c.id ASC`,
            [...part, val, val, occ, occ, occ, REPLAY_MATCH_TOLERANCE_SECONDS]
          );
    // Ascending id order: the newest matching row per item wins, as in the single-item helpers.
    for (const row of rows) map.set(row.equipment_id, row);
  }
  return map;
}

/**
 * Window (seconds) within which an existing record is considered the same action as a
 * replay. Covers a live request that reached the server but timed out on the station
 * and was then queued with the station's time instead of the server's.
 */
const REPLAY_MATCH_TOLERANCE_SECONDS = 120;

/**
 * Replay idempotency for offline NFC checkouts: returns the item's open checkout when it
 * is held by this card and started at `occurredAt` (within the tolerance), i.e. an
 * earlier delivery of the same queued action already succeeded. Only an *open* checkout
 * can match, so a later genuine checkout after a return is never mistaken for a replay.
 */
export async function findReplayedNfcCheckout(
  equipmentId: number,
  nfcValue: string,
  occurredAt: string
): Promise<Checkout | undefined> {
  const occ = normalizeOccurredAt(occurredAt);
  const val = nfcValue.trim();
  if (!occ || !val) return undefined;
  await ensureSchema();
  const { rows } = await sql<Checkout>`
    SELECT * FROM checkouts
    WHERE equipment_id = ${equipmentId}
      AND returned_at IS NULL
      AND (LOWER(nfc_value) = LOWER(${val}) OR LOWER(nfc_id) = LOWER(${val}))
      AND ABS(julianday(checked_out_at) - julianday(${occ})) * 86400 <= ${REPLAY_MATCH_TOLERANCE_SECONDS}
    ORDER BY id DESC
    LIMIT 1
  `;
  return rows[0];
}

/**
 * Replay idempotency for offline NFC returns: returns a checkout of this item by this
 * card that was already closed at exactly `occurredAt` (returnCheckout clamps a return
 * time that precedes the checkout time to the checkout time, so that case matches too).
 * When the item has no open checkout at all, a return by this card within the tolerance
 * also matches (the replay would be a no-op anyway).
 */
export async function findReplayedNfcReturn(
  equipmentId: number,
  nfcValue: string,
  occurredAt: string
): Promise<Checkout | undefined> {
  const occ = normalizeOccurredAt(occurredAt);
  const val = nfcValue.trim();
  if (!occ || !val) return undefined;
  await ensureSchema();
  const { rows } = await sql<Checkout>`
    SELECT * FROM checkouts c
    WHERE c.equipment_id = ${equipmentId}
      AND c.returned_at IS NOT NULL
      AND (LOWER(c.nfc_value) = LOWER(${val}) OR LOWER(c.nfc_id) = LOWER(${val}))
      AND (
        julianday(c.returned_at) = julianday(CASE
          WHEN julianday(${occ}) < julianday(c.checked_out_at) THEN c.checked_out_at
          ELSE ${occ}
        END)
        OR (
          NOT EXISTS (
            SELECT 1 FROM checkouts o WHERE o.equipment_id = ${equipmentId} AND o.returned_at IS NULL
          )
          AND ABS(julianday(c.returned_at) - julianday(${occ})) * 86400 <= ${REPLAY_MATCH_TOLERANCE_SECONDS}
        )
      )
    ORDER BY c.id DESC
    LIMIT 1
  `;
  return rows[0];
}

/** Throws if a queued NFC action's recorded member no longer owns the card. */
export function assertCardMember(card: NFCCard, expectedMemberName?: string | null): void {
  if (!expectedMemberName) return;
  if (card.member_name.trim().toLowerCase() !== expectedMemberName.trim().toLowerCase()) {
    throw new Error(
      `This NFC card now belongs to ${card.member_name}, not ${expectedMemberName}. The queued action was not applied.`
    );
  }
}

// ---------------------------------------------------------------------------
// Tag helpers
// ---------------------------------------------------------------------------

export async function getAllTags(): Promise<Tag[]> {
  await ensureSchema();
  const { rows } = await sql<Tag>`SELECT * FROM tags ORDER BY name ASC`;
  return rows;
}

export const TAG_NAME_MAX_LENGTH = 50;

/**
 * Canonical tag name: Unicode-normalised, trimmed, internal whitespace collapsed to one space.
 * Throws InvalidTagNameError if the result is empty or longer than TAG_NAME_MAX_LENGTH.
 */
export function normalizeTagName(name: unknown): string {
  const clean = typeof name === "string" ? name.normalize("NFC").replace(/\s+/g, " ").trim() : "";
  if (!clean) throw new InvalidTagNameError("Tag name cannot be empty.");
  if (clean.length > TAG_NAME_MAX_LENGTH) {
    throw new InvalidTagNameError(`Tag name cannot exceed ${TAG_NAME_MAX_LENGTH} characters.`);
  }
  // A comma separates tags in the spreadsheet's Tag column, so a tag containing one could
  // never survive an export followed by an import.
  if (clean.includes(",")) {
    throw new InvalidTagNameError("Tag name cannot contain a comma.");
  }
  return clean;
}

/** D1 allows at most 100 bound parameters per statement. */
const MAX_IN_PARAMS = 90;

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function tagKey(name: string): string {
  return name.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * All tags keyed by normalised lower-case name (lowest id wins). The tag list is small, and
 * matching in JS avoids SQLite's ASCII-only LOWER() for non-ASCII names.
 */
async function loadTagIndex(): Promise<Map<string, Tag>> {
  const { rows } = await sql<Tag>`SELECT id, name FROM tags ORDER BY id ASC`;
  const index = new Map<string, Tag>();
  for (const t of rows) {
    if (!t.name) continue;
    const key = tagKey(t.name);
    if (!index.has(key)) index.set(key, t);
  }
  return index;
}

/**
 * Resolves tag names to tag rows, reusing an existing tag on a case-insensitive match and
 * creating the rest. Blank names are skipped; duplicates (case-insensitive) collapse to one.
 * Returns tags in first-seen order. Throws InvalidTagNameError for an over-long name.
 */
export async function findOrCreateTags(names: readonly unknown[]): Promise<Tag[]> {
  const wanted: string[] = [];
  const seen = new Set<string>();
  for (const raw of names ?? []) {
    if (typeof raw !== "string" || !raw.trim()) continue;
    const clean = normalizeTagName(raw);
    const key = tagKey(clean);
    if (seen.has(key)) continue;
    seen.add(key);
    wanted.push(clean);
  }
  if (wanted.length === 0) return [];

  await ensureSchema();
  let found = await loadTagIndex();
  const missing = wanted.filter((n) => !found.has(tagKey(n)));
  if (missing.length > 0) {
    // ON CONFLICT DO NOTHING: a concurrent request (or a case variant, via the unique
    // LOWER(name) index from migration 0006) may have created the tag meanwhile.
    await batch(missing.map((n) => stmt`INSERT INTO tags (name) VALUES (${n}) ON CONFLICT DO NOTHING`));
    found = await loadTagIndex();
  }
  return wanted.map((n) => {
    const t = found.get(tagKey(n));
    if (!t) throw new Error(`Could not create tag "${n}".`);
    return t;
  });
}

/**
 * Creates a tag, or returns the existing tag whose name matches case-insensitively (after
 * trimming and collapsing whitespace). Throws InvalidTagNameError for an empty/over-long name.
 */
export async function createTag(name: string): Promise<Tag> {
  const clean = normalizeTagName(name);
  const [tag] = await findOrCreateTags([clean]);
  return tag;
}

export async function deleteTag(id: number): Promise<{ success: boolean; error?: string }> {
  await ensureSchema();
  const inUse = await sql`SELECT equipment_id FROM equipment_tags WHERE tag_id = ${id} LIMIT 1`;
  if (inUse.rows.length > 0) {
    return { success: false, error: "Cannot delete a tag that is in use by equipment." };
  }

  const { rowCount } = await sql`DELETE FROM tags WHERE id = ${id}`;
  if (rowCount === 0) {
    return { success: false, error: "Tag not found." };
  }

  return { success: true };
}

// ---------------------------------------------------------------------------
// Event helpers
// ---------------------------------------------------------------------------

function computeEventStatus(startTime: string, endTime: string): EventStatus {
  const now = Date.now();
  const start = parseDbDate(startTime)?.getTime() ?? new Date(startTime).getTime();
  const end = parseDbDate(endTime)?.getTime() ?? new Date(endTime).getTime();

  if (now < start) return "Upcoming";
  if (now >= start && now <= end) return "Ongoing";
  return "Completed";
}

type EventBaseRow = Omit<
  AppEvent,
  "oics" | "section_ics" | "section_equipment" | "section_deployments" | "section_rehearsals" | "status" | "has_rehearsal"
> & { has_rehearsal: boolean | number | null };

const EVENT_BASE_COLUMNS =
  "ev.id, ev.name, ev.description, ev.start_time, ev.end_time, ev.location, ev.created_by, ev.has_rehearsal, ev.rehearsal_start_time, ev.rehearsal_end_time, ev.created_at, ev.updated_at";

// Member columns embedded in event data. Event data is served to every logged-in user, so
// email, google_id and the RSVP response_token are deliberately NOT selected.
const EVENT_MEMBER_COLUMNS = "u.id, u.name, u.image, u.role, u.provider, u.created_at";

/**
 * Loads events and all their related rows with a fixed number of queries (6, regardless of how
 * many events) and assembles them. `eventId` restricts everything to one event; otherwise all
 * events are loaded. Shared by getEventById and getAllEvents so both produce identical output.
 */
async function loadAssembledEvents(eventId?: number): Promise<AppEvent[]> {
  const one = eventId !== undefined;
  const where = (col: string) => (one ? `WHERE ${col} = ?` : "");
  const params = one ? [eventId] : [];

  const { rows: eventRows } = await query<EventBaseRow>(
    `SELECT ${EVENT_BASE_COLUMNS} FROM events ev ${where("ev.id")} ORDER BY ev.start_time DESC, ev.id DESC`,
    params
  );
  if (eventRows.length === 0) return [];

  const { rows: oicRows } = await query<EventMember & { event_id: number }>(
    `SELECT eo.event_id, ${EVENT_MEMBER_COLUMNS}
     FROM event_oics eo JOIN users u ON u.id = eo.user_id
     ${where("eo.event_id")}
     ORDER BY u.name ASC, u.id ASC`,
    params
  );

  const { rows: icRows } = await query<EventMember & { event_id: number; section: EventSection }>(
    `SELECT ei.event_id, ${EVENT_MEMBER_COLUMNS}, ei.section
     FROM event_ics ei JOIN users u ON u.id = ei.user_id
     ${where("ei.event_id")}
     ORDER BY u.name ASC, u.id ASC`,
    params
  );

  const { rows: eqRows } = await query<
    EquipmentRawRow & { event_id: number; section: EventSection; used_for_rehearsal: boolean | number }
  >(
    `SELECT
       ee.event_id,
       e.id, e.name, e.description, e.serial_number,
       e.condition, e.location, e.status, e.created_at, e.updated_at,
       ee.section, ee.used_for_rehearsal,
       (SELECT GROUP_CONCAT(t.name, char(31)) FROM equipment_tags et JOIN tags t ON t.id = et.tag_id WHERE et.equipment_id = e.id) AS tags
     FROM event_equipment ee JOIN equipment e ON e.id = ee.equipment_id
     ${where("ee.event_id")}
     ORDER BY e.name ASC, e.id ASC, ee.section ASC`,
    params
  );

  const { rows: depRows } = await query<
    EventMember & {
      event_id: number;
      section: EventSection;
      attending_rehearsal: boolean | number;
      response_status?: DeploymentResponseStatus;
      responded_at?: string | null;
    }
  >(
    `SELECT ed.event_id, ${EVENT_MEMBER_COLUMNS},
       ed.section, ed.attending_rehearsal, ed.response_status, ed.responded_at
     FROM event_deployments ed JOIN users u ON u.id = ed.user_id
     ${where("ed.event_id")}
     ORDER BY u.name ASC, u.id ASC`,
    params
  );

  const { rows: rehRows } = await query<{ event_id: number; section: EventSection; participating: boolean | number }>(
    `SELECT er.event_id, er.section, er.participating FROM event_section_rehearsals er ${where("er.event_id")}`,
    params
  );

  const byId = new Map<number, AppEvent>();
  const events: AppEvent[] = eventRows.map((ev) => {
    const assembled: AppEvent = {
      ...ev,
      has_rehearsal: Boolean(ev.has_rehearsal),
      oics: [],
      section_ics: { photo: [], video: [], av: [] },
      section_equipment: { photo: [], video: [], av: [] },
      section_deployments: { photo: [], video: [], av: [] },
      section_rehearsals: {
        photo: { participating: false },
        video: { participating: false },
        av: { participating: false },
      },
      status: computeEventStatus(ev.start_time, ev.end_time),
    };
    byId.set(ev.id, assembled);
    return assembled;
  });

  for (const { event_id, ...member } of oicRows) {
    byId.get(event_id)?.oics.push(member);
  }
  for (const { event_id, ...ic } of icRows) {
    const list = byId.get(event_id)?.section_ics[ic.section];
    if (list) list.push(ic as EventMember & { section: EventSection });
  }
  for (const { event_id, ...item } of eqRows) {
    const list = byId.get(event_id)?.section_equipment[item.section];
    if (!list) continue;
    const formatted = formatEquipmentRow(item) as SectionEquipmentItem;
    formatted.used_for_rehearsal = Boolean(item.used_for_rehearsal);
    list.push(formatted);
  }
  for (const { event_id, ...dep } of depRows) {
    const list = byId.get(event_id)?.section_deployments[dep.section];
    if (!list) continue;
    list.push({
      ...dep,
      attending_rehearsal: Boolean(dep.attending_rehearsal),
      response_status: dep.response_status || "pending",
      responded_at: dep.responded_at || null,
    } as SectionDeploymentItem);
  }
  for (const reh of rehRows) {
    const cfg = byId.get(reh.event_id)?.section_rehearsals[reh.section];
    if (cfg) cfg.participating = Boolean(reh.participating);
  }

  return events;
}

export async function getAllEvents(): Promise<AppEvent[]> {
  await ensureSchema();
  return loadAssembledEvents();
}

export async function getEventById(id: number): Promise<AppEvent | undefined> {
  if (!Number.isInteger(id) || id <= 0) return undefined;
  await ensureSchema();
  const [event] = await loadAssembledEvents(id);
  return event;
}

export async function createEvent(params: {
  name: string;
  description?: string;
  start_time: string;
  end_time: string;
  location: string;
  created_by: number | null;
  has_rehearsal?: boolean;
  rehearsal_start_time?: string;
  rehearsal_end_time?: string;
  oic_user_ids?: number[];
  photo_ic_ids?: number[];
  video_ic_ids?: number[];
  av_ic_ids?: number[];
}): Promise<AppEvent> {
  await ensureSchema();
  const insertResult = await sql<{ id: number }>`
    INSERT INTO events (name, description, start_time, end_time, location, created_by, has_rehearsal, rehearsal_start_time, rehearsal_end_time)
    VALUES (${params.name}, ${params.description ?? null}, ${params.start_time}, ${params.end_time}, ${params.location}, ${params.created_by}, ${params.has_rehearsal ?? false}, ${params.rehearsal_start_time ?? null}, ${params.rehearsal_end_time ?? null})
    RETURNING id
  `;
  const newId = insertResult.rows[0].id;

  const statements: BoundStatement[] = [];

  for (const uid of params.oic_user_ids ?? []) {
    statements.push(
      stmt`INSERT INTO event_oics (event_id, user_id) VALUES (${newId}, ${uid}) ON CONFLICT DO NOTHING`
    );
  }

  const sectionMap: Record<EventSection, number[] | undefined> = {
    photo: params.photo_ic_ids,
    video: params.video_ic_ids,
    av: params.av_ic_ids,
  };

  for (const sec of ["photo", "video", "av"] as EventSection[]) {
    for (const uid of sectionMap[sec] ?? []) {
      statements.push(
        stmt`INSERT INTO event_ics (event_id, user_id, section) VALUES (${newId}, ${uid}, ${sec}) ON CONFLICT DO NOTHING`
      );
    }
    statements.push(
      stmt`INSERT INTO event_section_rehearsals (event_id, section, participating) VALUES (${newId}, ${sec}, FALSE) ON CONFLICT DO NOTHING`
    );
  }

  if (statements.length > 0) {
    await batch(statements);
  }

  return (await getEventById(newId))!;
}

export async function updateEvent(
  id: number,
  params: Partial<{
    name: string;
    description: string;
    start_time: string;
    end_time: string;
    location: string;
    has_rehearsal: boolean;
    rehearsal_start_time: string | null;
    rehearsal_end_time: string | null;
    oic_user_ids: number[];
    photo_ic_ids: number[];
    video_ic_ids: number[];
    av_ic_ids: number[];
  }>
): Promise<AppEvent | undefined> {
  await ensureSchema();
  const existing = await getEventById(id);
  if (!existing) return undefined;

  const { oic_user_ids, photo_ic_ids, video_ic_ids, av_ic_ids, ...scalars } = params;

  // All changes (event fields, OIC list, section IC lists) are applied atomically, so a failure
  // can't leave the event with its OICs / ICs wiped but not re-inserted.
  const statements: BoundStatement[] = [];

  if (Object.keys(scalars).length > 0) {
    if (scalars.name !== undefined) statements.push(stmt`UPDATE events SET name = ${scalars.name} WHERE id = ${id}`);
    if (scalars.description !== undefined) statements.push(stmt`UPDATE events SET description = ${scalars.description} WHERE id = ${id}`);
    if (scalars.start_time !== undefined) statements.push(stmt`UPDATE events SET start_time = ${scalars.start_time} WHERE id = ${id}`);
    if (scalars.end_time !== undefined) statements.push(stmt`UPDATE events SET end_time = ${scalars.end_time} WHERE id = ${id}`);
    if (scalars.location !== undefined) statements.push(stmt`UPDATE events SET location = ${scalars.location} WHERE id = ${id}`);
    if (scalars.has_rehearsal !== undefined) statements.push(stmt`UPDATE events SET has_rehearsal = ${scalars.has_rehearsal} WHERE id = ${id}`);
    if (scalars.rehearsal_start_time !== undefined) statements.push(stmt`UPDATE events SET rehearsal_start_time = ${scalars.rehearsal_start_time} WHERE id = ${id}`);
    if (scalars.rehearsal_end_time !== undefined) statements.push(stmt`UPDATE events SET rehearsal_end_time = ${scalars.rehearsal_end_time} WHERE id = ${id}`);
    statements.push(stmt`UPDATE events SET updated_at = CURRENT_TIMESTAMP WHERE id = ${id}`);
  }

  if (oic_user_ids !== undefined) {
    statements.push(stmt`DELETE FROM event_oics WHERE event_id = ${id}`);
    for (const uid of oic_user_ids) {
      statements.push(stmt`INSERT INTO event_oics (event_id, user_id) VALUES (${id}, ${uid}) ON CONFLICT DO NOTHING`);
    }
  }

  const sectionMap: Record<EventSection, number[] | undefined> = {
    photo: photo_ic_ids,
    video: video_ic_ids,
    av: av_ic_ids,
  };

  for (const sec of ["photo", "video", "av"] as EventSection[]) {
    const ids = sectionMap[sec];
    if (ids !== undefined) {
      statements.push(stmt`DELETE FROM event_ics WHERE event_id = ${id} AND section = ${sec}`);
      for (const uid of ids) {
        statements.push(stmt`INSERT INTO event_ics (event_id, user_id, section) VALUES (${id}, ${uid}, ${sec}) ON CONFLICT DO NOTHING`);
      }
    }
  }

  await batch(statements);

  return getEventById(id);
}

export async function deleteEvent(id: number): Promise<{ success: boolean; error?: string }> {
  await ensureSchema();
  if (!Number.isInteger(id) || id <= 0) {
    return { success: false, error: "Invalid event ID." };
  }
  const { rowCount } = await sql`DELETE FROM events WHERE id = ${id}`;
  if (!rowCount || rowCount === 0) {
    return { success: false, error: "Event not found." };
  }
  return { success: true };
}

export async function attachEquipmentToEventSection(
  eventId: number,
  equipmentId: number,
  section: EventSection,
  usedForRehearsal = false,
  addedBy: number | null = null
): Promise<{ success: boolean; error?: string }> {
  await ensureSchema();
  // Replace atomically: a failed insert must not leave the item detached.
  await batch([
    stmt`DELETE FROM event_equipment WHERE event_id = ${eventId} AND equipment_id = ${equipmentId} AND section = ${section}`,
    stmt`
      INSERT INTO event_equipment (event_id, equipment_id, section, used_for_rehearsal, added_by)
      VALUES (${eventId}, ${equipmentId}, ${section}, ${usedForRehearsal}, ${addedBy})
    `,
  ]);
  return { success: true };
}

export async function detachEquipmentFromEventSection(
  eventId: number,
  equipmentId: number,
  section: EventSection
): Promise<{ success: boolean; error?: string }> {
  await ensureSchema();
  await sql`DELETE FROM event_equipment WHERE event_id = ${eventId} AND equipment_id = ${equipmentId} AND section = ${section}`;
  return { success: true };
}

export async function addDeploymentToEventSection(
  eventId: number,
  userId: number,
  section: EventSection,
  attendingRehearsal = false,
  addedBy: number | null = null
): Promise<{ success: boolean; token: string; error?: string; alreadyDeployed?: boolean }> {
  await ensureSchema();
  const token = crypto.randomUUID();
  // Adding a member who is already deployed to this section must not throw their answer away:
  // the old code deleted the row and inserted a new one, which reset a confirmed RSVP to
  // "pending" and invalidated the link in the invitation email they had already received.
  // Now the existing row is kept as it is (answer, link and rehearsal flag; the flag has its
  // own action, "update_rehearsal"); a new row with a new link is created only when there
  // was none.
  const results = await batch<{ response_token: string | null }>([
    stmt`
      INSERT INTO event_deployments (event_id, user_id, section, attending_rehearsal, added_by, response_status, response_token)
      SELECT ${eventId}, ${userId}, ${section}, ${attendingRehearsal}, ${addedBy}, 'pending', ${token}
      WHERE NOT EXISTS (
        SELECT 1 FROM event_deployments WHERE event_id = ${eventId} AND user_id = ${userId} AND section = ${section}
      )
    `,
    stmt`
      UPDATE event_deployments
      SET response_token = COALESCE(response_token, ${token})
      WHERE event_id = ${eventId} AND user_id = ${userId} AND section = ${section}
    `,
    stmt`
      SELECT response_token FROM event_deployments
      WHERE event_id = ${eventId} AND user_id = ${userId} AND section = ${section}
    `,
  ]);
  const stored = results[2].rows[0]?.response_token ?? token;
  return { success: true, token: stored, alreadyDeployed: results[0].rowCount === 0 };
}

export interface DeploymentTokenDetails {
  event: AppEvent;
  user: User;
  section: EventSection;
  attending_rehearsal: boolean;
  response_status: DeploymentResponseStatus;
  response_token: string;
  responded_at: string | null;
}

export async function getDeploymentByToken(token: string): Promise<DeploymentTokenDetails | null> {
  await ensureSchema();
  const { rows } = await sql<{
    event_id: number;
    user_id: number;
    section: EventSection;
    attending_rehearsal: boolean;
    response_status: DeploymentResponseStatus;
    response_token: string;
    responded_at: string | null;
  }>`
    SELECT event_id, user_id, section, attending_rehearsal, response_status, response_token, responded_at
    FROM event_deployments
    WHERE response_token = ${token}
    LIMIT 1
  `;
  if (rows.length === 0) return null;
  const dep = rows[0];
  const event = await getEventById(dep.event_id);
  const user = await getUserById(dep.user_id);
  if (!event || !user) return null;

  return {
    event,
    user,
    section: dep.section,
    attending_rehearsal: Boolean(dep.attending_rehearsal),
    response_status: dep.response_status || "pending",
    response_token: dep.response_token,
    responded_at: dep.responded_at,
  };
}

export async function updateDeploymentRSVP(
  token: string,
  status: "confirmed" | "declined"
): Promise<{ success: boolean; error?: string }> {
  await ensureSchema();
  // Invitation links stop working once the event has ended.
  const { rowCount } = await sql`
    UPDATE event_deployments
    SET
      response_status = ${status},
      responded_at = CURRENT_TIMESTAMP
    WHERE response_token = ${token}
      AND EXISTS (
        SELECT 1 FROM events ev
        WHERE ev.id = event_deployments.event_id
          AND julianday('now') <= julianday(ev.end_time)
      )
  `;
  if (!rowCount || rowCount === 0) {
    const exists = await sql`SELECT 1 FROM event_deployments WHERE response_token = ${token} LIMIT 1`;
    if (exists.rows.length > 0) {
      return { success: false, error: "This event has ended, so RSVP is closed." };
    }
    return { success: false, error: "Invalid or expired invitation link" };
  }
  return { success: true };
}

export async function resendDeploymentEmail(
  eventId: number,
  userId: number,
  section: EventSection,
  origin?: string
): Promise<{ success: boolean; error?: string }> {
  await ensureSchema();
  const event = await getEventById(eventId);
  const user = await getUserById(userId);
  if (!event || !user) return { success: false, error: "Event or User not found" };

  const depItem = event.section_deployments[section]?.find((d) => d.id === userId);
  if (!depItem) return { success: false, error: "Deployment record not found" };

  const { rows: tokenRows } = await sql<{ response_token: string | null }>`
    SELECT response_token FROM event_deployments
    WHERE event_id = ${eventId} AND user_id = ${userId} AND section = ${section}
  `;
  let token = tokenRows[0]?.response_token;
  if (!token) {
    token = crypto.randomUUID();
    await sql`
      UPDATE event_deployments
      SET response_token = ${token}
      WHERE event_id = ${eventId} AND user_id = ${userId} AND section = ${section}
    `;
  }

  const rehConfig = event.section_rehearsals[section];

  return sendDeploymentInvitationEmail({
    toEmail: user.email,
    recipientName: user.name,
    eventName: event.name,
    eventDescription: event.description,
    section,
    startTime: event.start_time,
    endTime: event.end_time,
    location: event.location,
    hasRehearsal: event.has_rehearsal && rehConfig?.participating,
    rehearsalStartTime: event.rehearsal_start_time,
    rehearsalEndTime: event.rehearsal_end_time,
    attendingRehearsal: depItem.attending_rehearsal,
    token,
    origin,
  });
}

export async function removeDeploymentFromEventSection(
  eventId: number,
  userId: number,
  section: EventSection
): Promise<{ success: boolean; error?: string }> {
  await ensureSchema();
  await sql`DELETE FROM event_deployments WHERE event_id = ${eventId} AND user_id = ${userId} AND section = ${section}`;
  return { success: true };
}

export async function updateSectionRehearsalConfig(
  eventId: number,
  section: EventSection,
  participating: boolean,
  rehearsalEquipmentIds?: number[],
  rehearsalUserIds?: number[]
): Promise<{ success: boolean }> {
  await ensureSchema();
  // Applied atomically so the rehearsal flags can't be left half-reset.
  const statements: BoundStatement[] = [
    stmt`
      INSERT INTO event_section_rehearsals (event_id, section, participating)
      VALUES (${eventId}, ${section}, ${participating})
      ON CONFLICT (event_id, section) DO UPDATE SET participating = EXCLUDED.participating
    `,
  ];

  if (rehearsalEquipmentIds !== undefined) {
    statements.push(stmt`
      UPDATE event_equipment
      SET used_for_rehearsal = FALSE
      WHERE event_id = ${eventId} AND section = ${section}
    `);
    for (const eqId of rehearsalEquipmentIds) {
      statements.push(stmt`
        UPDATE event_equipment
        SET used_for_rehearsal = TRUE
        WHERE event_id = ${eventId} AND equipment_id = ${eqId} AND section = ${section}
      `);
    }
  }

  if (rehearsalUserIds !== undefined) {
    statements.push(stmt`
      UPDATE event_deployments
      SET attending_rehearsal = FALSE
      WHERE event_id = ${eventId} AND section = ${section}
    `);
    for (const uId of rehearsalUserIds) {
      statements.push(stmt`
        UPDATE event_deployments
        SET attending_rehearsal = TRUE
        WHERE event_id = ${eventId} AND user_id = ${uId} AND section = ${section}
      `);
    }
  }

  await batch(statements);
  return { success: true };
}

// ---------------------------------------------------------------------------
// SOP Document Helpers
// ---------------------------------------------------------------------------

async function ensureSOPTable(): Promise<void> {
  await ensureSchema();
}

export async function getAllSOPDocuments(): Promise<SOPDocument[]> {
  await ensureSOPTable();
  const { rows } = await sql<SOPDocument>`
    SELECT 
      s.id,
      s.title,
      s.category,
      s.content,
      s.file_name,
      s.file_type,
      s.file_size,
      s.r2_key,
      s.uploaded_by,
      u.name AS uploaded_by_name,
      s.created_at,
      s.updated_at
    FROM sop_documents s
    LEFT JOIN users u ON u.id = s.uploaded_by
    ORDER BY s.updated_at DESC
  `;
  return rows;
}

export async function getSOPDocumentById(id: number): Promise<SOPDocument | undefined> {
  if (!Number.isInteger(id) || id <= 0) return undefined;
  await ensureSOPTable();
  const { rows } = await sql<SOPDocument>`
    SELECT 
      s.id,
      s.title,
      s.category,
      s.content,
      s.file_name,
      s.file_type,
      s.file_size,
      s.r2_key,
      s.uploaded_by,
      u.name AS uploaded_by_name,
      s.created_at,
      s.updated_at
    FROM sop_documents s
    LEFT JOIN users u ON u.id = s.uploaded_by
    WHERE s.id = ${id}
  `;
  return rows[0];
}

export async function createSOPDocument(params: {
  title: string;
  category?: string;
  content: string;
  file_name?: string | null;
  file_type?: string | null;
  file_size?: number | null;
  r2_key?: string | null;
  uploaded_by?: number | null;
}): Promise<SOPDocument> {
  await ensureSOPTable();
  const category = params.category?.trim() || "General";

  let validUserId: number | null = null;
  if (params.uploaded_by) {
    try {
      const userExists = await getUserById(params.uploaded_by);
      if (userExists) validUserId = params.uploaded_by;
    } catch {
      validUserId = null;
    }
  }

  const { rows } = await sql<SOPDocument>`
    INSERT INTO sop_documents (
      title,
      category,
      content,
      file_name,
      file_type,
      file_size,
      r2_key,
      uploaded_by
    )
    VALUES (
      ${params.title},
      ${category},
      ${params.content},
      ${params.file_name ?? null},
      ${params.file_type ?? null},
      ${params.file_size ?? null},
      ${params.r2_key ?? null},
      ${validUserId}
    )
    RETURNING *
  `;
  return rows[0];
}

export async function updateSOPDocument(
  id: number,
  params: {
    title?: string;
    category?: string;
    content?: string;
    file_name?: string | null;
    file_type?: string | null;
    file_size?: number | null;
    r2_key?: string | null;
  }
): Promise<SOPDocument | undefined> {
  await ensureSOPTable();
  const existing = await getSOPDocumentById(id);
  if (!existing) return undefined;

  const title = params.title ?? existing.title;
  const category = params.category ?? existing.category;
  const content = params.content ?? existing.content;
  const file_name = params.file_name !== undefined ? params.file_name : existing.file_name;
  const file_type = params.file_type !== undefined ? params.file_type : existing.file_type;
  const file_size = params.file_size !== undefined ? params.file_size : existing.file_size;
  const r2_key = params.r2_key !== undefined ? params.r2_key : (existing.r2_key ?? null);

  const { rows } = await sql<SOPDocument>`
    UPDATE sop_documents
    SET 
      title = ${title},
      category = ${category},
      content = ${content},
      file_name = ${file_name},
      file_type = ${file_type},
      file_size = ${file_size},
      r2_key = ${r2_key},
      updated_at = CURRENT_TIMESTAMP
    WHERE id = ${id}
    RETURNING *
  `;
  if (
    params.r2_key !== undefined &&
    existing.r2_key &&
    existing.r2_key !== params.r2_key
  ) {
    await deleteSopFile(existing.r2_key);
  }
  return rows[0];
}

export async function deleteSOPDocument(id: number): Promise<{ success: boolean; error?: string }> {
  await ensureSOPTable();
  if (!Number.isInteger(id) || id <= 0) {
    return { success: false, error: "Invalid document ID." };
  }
  const existing = await getSOPDocumentById(id);
  if (!existing) {
    return { success: false, error: "SOP Document not found." };
  }
  const { rowCount } = await sql`DELETE FROM sop_documents WHERE id = ${id}`;
  if (!rowCount || rowCount === 0) {
    return { success: false, error: "SOP Document not found." };
  }
  if (existing.r2_key) {
    await deleteSopFile(existing.r2_key);
  }
  return { success: true };
}

export async function searchSOPDocuments(rawQuery: string): Promise<SOPDocument[]> {
  await ensureSOPTable();
  const query = (rawQuery || "").trim().slice(0, 200);
  if (!query) {
    return getAllSOPDocuments();
  }
  // Backslash-escape LIKE wildcards; the ESCAPE '\' clauses below make SQLite honour it.
  const escaped = query.replace(/[%_\\]/g, "\\$&");
  const pattern = `%${escaped}%`;
  const { rows } = await sql<SOPDocument>`
    SELECT 
      s.id,
      s.title,
      s.category,
      s.content,
      s.file_name,
      s.file_type,
      s.file_size,
      s.r2_key,
      s.uploaded_by,
      u.name AS uploaded_by_name,
      s.created_at,
      s.updated_at
    FROM sop_documents s
    LEFT JOIN users u ON u.id = s.uploaded_by
    WHERE s.title LIKE ${pattern} ESCAPE '\\'
       OR s.content LIKE ${pattern} ESCAPE '\\'
       OR s.category LIKE ${pattern} ESCAPE '\\'
    ORDER BY s.updated_at DESC
  `;
  return rows;
}

// ---------------------------------------------------------------------------
// Section Resource Bank Helpers (Session Materials / Slides stored in R2)
// ---------------------------------------------------------------------------

export async function getAllResources(section?: EventSection): Promise<ResourceItem[]> {
  await ensureSchema();
  if (section) {
    const { rows } = await sql<ResourceItem>`
      SELECT
        r.id,
        r.title,
        r.description,
        r.section,
        r.session_date,
        r.file_name,
        r.file_type,
        r.file_size,
        r.r2_key,
        r.uploaded_by,
        u.name AS uploaded_by_name,
        r.created_at,
        r.updated_at
      FROM resources r
      LEFT JOIN users u ON u.id = r.uploaded_by
      WHERE r.section = ${section}
      ORDER BY COALESCE(r.session_date, substr(r.created_at, 1, 10)) DESC, r.created_at DESC
    `;
    return rows;
  }

  const { rows } = await sql<ResourceItem>`
    SELECT
      r.id,
      r.title,
      r.description,
      r.section,
      r.session_date,
      r.file_name,
      r.file_type,
      r.file_size,
      r.r2_key,
      r.uploaded_by,
      u.name AS uploaded_by_name,
      r.created_at,
      r.updated_at
    FROM resources r
    LEFT JOIN users u ON u.id = r.uploaded_by
    ORDER BY COALESCE(r.session_date, substr(r.created_at, 1, 10)) DESC, r.created_at DESC
  `;
  return rows;
}

export async function getResourceById(id: number): Promise<ResourceItem | undefined> {
  if (!Number.isInteger(id) || id <= 0) return undefined;
  await ensureSchema();
  const { rows } = await sql<ResourceItem>`
    SELECT
      r.id,
      r.title,
      r.description,
      r.section,
      r.session_date,
      r.file_name,
      r.file_type,
      r.file_size,
      r.r2_key,
      r.uploaded_by,
      u.name AS uploaded_by_name,
      r.created_at,
      r.updated_at
    FROM resources r
    LEFT JOIN users u ON u.id = r.uploaded_by
    WHERE r.id = ${id}
  `;
  return rows[0];
}

export async function createResource(params: {
  title: string;
  description?: string | null;
  section: EventSection;
  session_date?: string | null;
  file_name: string;
  file_type: string;
  file_size: number;
  r2_key: string;
  uploaded_by?: number | null;
}): Promise<ResourceItem> {
  await ensureSchema();

  let validUserId: number | null = null;
  if (params.uploaded_by) {
    try {
      const userExists = await getUserById(params.uploaded_by);
      if (userExists) validUserId = params.uploaded_by;
    } catch {
      validUserId = null;
    }
  }

  const { rows } = await sql<{ id: number }>`
    INSERT INTO resources (
      title,
      description,
      section,
      session_date,
      file_name,
      file_type,
      file_size,
      r2_key,
      uploaded_by
    )
    VALUES (
      ${params.title},
      ${params.description ?? null},
      ${params.section},
      ${params.session_date ?? null},
      ${params.file_name},
      ${params.file_type},
      ${params.file_size},
      ${params.r2_key},
      ${validUserId}
    )
    RETURNING id
  `;
  const created = await getResourceById(rows[0].id);
  return created!;
}

export async function updateResource(
  id: number,
  params: {
    title?: string;
    description?: string | null;
    section?: EventSection;
    session_date?: string | null;
  }
): Promise<ResourceItem | undefined> {
  await ensureSchema();
  const existing = await getResourceById(id);
  if (!existing) return undefined;

  const title = params.title ?? existing.title;
  const description = params.description !== undefined ? params.description : existing.description;
  const section = params.section ?? existing.section;
  const session_date = params.session_date !== undefined ? params.session_date : existing.session_date;

  await sql`
    UPDATE resources
    SET
      title = ${title},
      description = ${description},
      section = ${section},
      session_date = ${session_date},
      updated_at = CURRENT_TIMESTAMP
    WHERE id = ${id}
  `;
  return getResourceById(id);
}

export async function deleteResource(id: number): Promise<{ success: boolean; error?: string }> {
  await ensureSchema();
  if (!Number.isInteger(id) || id <= 0) {
    return { success: false, error: "Invalid resource ID." };
  }
  const existing = await getResourceById(id);
  if (!existing) {
    return { success: false, error: "Resource not found." };
  }
  const { rowCount } = await sql`DELETE FROM resources WHERE id = ${id}`;
  if (!rowCount || rowCount === 0) {
    return { success: false, error: "Resource not found." };
  }
  if (existing.r2_key) {
    await deleteResourceFile(existing.r2_key);
  }
  return { success: true };
}

// ---------------------------------------------------------------------------
// Automated Overdue & Due-Soon Return Reminders
// ---------------------------------------------------------------------------

/**
 * Kept for backwards compatibility. checkout_reminders is created by the migrations (D1) and by
 * SCHEMA_SQL (better-sqlite3), so this no longer issues any DDL.
 */
export async function ensureRemindersTable(): Promise<void> {
  await ensureSchema();
}

let warnedMissingWindowKey = false;

function isMissingWindowKeyColumn(err: unknown): boolean {
  return err instanceof Error && /window_key/i.test(err.message);
}

/**
 * Records a reminder. `windowKey` identifies the reminder window; (checkout, type, window) is
 * UNIQUE (migration 0006), so recording the same window twice throws a UNIQUE error. Prefer
 * claimCheckoutReminder for the send path.
 */
export async function recordCheckoutReminder(
  checkoutId: number,
  reminderType: ReminderType,
  sentToEmail: string,
  windowKey: string | null = null
): Promise<CheckoutReminder> {
  await ensureRemindersTable();
  const cleanEmail = sentToEmail.trim().toLowerCase();
  const { rows } = await sql<CheckoutReminder>`
    INSERT INTO checkout_reminders (checkout_id, reminder_type, sent_to_email, window_key)
    VALUES (${checkoutId}, ${reminderType}, ${cleanEmail}, ${windowKey})
    RETURNING *
  `;
  return rows[0];
}

/**
 * Race-safe reminder claim: inserts the reminder record for (checkout, type, window) BEFORE the
 * email is sent. Returns the new record, or null when another run already claimed/sent this
 * window. On send failure the caller releases the claim with releaseCheckoutReminder.
 */
export async function claimCheckoutReminder(
  checkoutId: number,
  reminderType: ReminderType,
  sentToEmail: string,
  windowKey: string
): Promise<CheckoutReminder | null> {
  await ensureRemindersTable();
  const cleanEmail = sentToEmail.trim().toLowerCase();
  try {
    const { rows } = await sql<CheckoutReminder>`
      INSERT INTO checkout_reminders (checkout_id, reminder_type, sent_to_email, window_key)
      VALUES (${checkoutId}, ${reminderType}, ${cleanEmail}, ${windowKey})
      ON CONFLICT DO NOTHING
      RETURNING *
    `;
    return rows[0] ?? null;
  } catch (err) {
    if (!isMissingWindowKeyColumn(err)) throw err;
    // Migration 0006 not applied: fall back to a plain (not race-safe) insert.
    if (!warnedMissingWindowKey) {
      warnedMissingWindowKey = true;
      console.error("[DB] checkout_reminders.window_key is missing; apply migration 0006_data_layer_fixes.sql.");
    }
    const { rows } = await sql<CheckoutReminder>`
      INSERT INTO checkout_reminders (checkout_id, reminder_type, sent_to_email)
      VALUES (${checkoutId}, ${reminderType}, ${cleanEmail})
      RETURNING *
    `;
    return rows[0] ?? null;
  }
}

/** Removes a reminder claim whose email could not be sent, so a later run can retry. */
export async function releaseCheckoutReminder(reminderId: number): Promise<void> {
  await sql`DELETE FROM checkout_reminders WHERE id = ${reminderId}`;
}

export async function getCheckoutReminders(checkoutId: number): Promise<CheckoutReminder[]> {
  await ensureRemindersTable();
  const { rows } = await sql<CheckoutReminder>`
    SELECT * FROM checkout_reminders
    WHERE checkout_id = ${checkoutId}
    ORDER BY julianday(sent_at) DESC, id DESC
  `;
  return rows;
}

export interface PendingReturnReminderItem {
  checkout_id: number;
  equipment_id: number;
  equipment_name: string;
  equipment_serial_number: string | null;
  equipment_location: string;
  checked_out_at: string;
  expected_return_at: string;
  notes: string | null;
  checked_out_by: number | null;
  checked_out_by_name: string;
  borrower_name: string;
  /** Email of the account in checked_out_by; null when the checkout has no linked account. */
  borrower_email: string | null;
  /** Checkout made at the NFC station (no user account; never matched by name). */
  is_nfc_checkout: boolean;
  last_due_soon_sent: string | null;
  last_overdue_sent: string | null;
}

/**
 * Open checkouts with a due date, one row per checkout. The recipient is resolved ONLY through
 * checkouts.checked_out_by (the account that made the checkout). NFC-station checkouts have no
 * user link (nfc_cards has no user column) and are never matched to accounts by name.
 */
export async function getPendingReturnReminders(): Promise<PendingReturnReminderItem[]> {
  await ensureRemindersTable();
  const { rows } = await sql<Omit<PendingReturnReminderItem, "is_nfc_checkout"> & { is_nfc_checkout: number | boolean }>`
    SELECT
      c.id AS checkout_id,
      c.equipment_id,
      e.name AS equipment_name,
      e.serial_number AS equipment_serial_number,
      e.location AS equipment_location,
      c.checked_out_at,
      c.expected_return_at,
      c.notes,
      c.checked_out_by,
      c.checked_out_by_name,
      COALESCE(u.name, c.checked_out_by_name) AS borrower_name,
      u.email AS borrower_email,
      CASE WHEN c.nfc_value IS NOT NULL OR c.nfc_id IS NOT NULL THEN 1 ELSE 0 END AS is_nfc_checkout,
      (SELECT r.sent_at FROM checkout_reminders r WHERE r.checkout_id = c.id AND r.reminder_type = 'due_soon' ORDER BY julianday(r.sent_at) DESC LIMIT 1) AS last_due_soon_sent,
      (SELECT r.sent_at FROM checkout_reminders r WHERE r.checkout_id = c.id AND r.reminder_type = 'overdue' ORDER BY julianday(r.sent_at) DESC LIMIT 1) AS last_overdue_sent
    FROM checkouts c
    JOIN equipment e ON e.id = c.equipment_id
    LEFT JOIN users u ON u.id = c.checked_out_by
    WHERE c.returned_at IS NULL AND c.expected_return_at IS NOT NULL
    GROUP BY c.id
    ORDER BY julianday(c.expected_return_at) ASC, c.id ASC
  `;
  return rows.map((r) => ({ ...r, is_nfc_checkout: Boolean(r.is_nfc_checkout) }));
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Minimum time between two overdue reminders for the same loan. Deliberately shorter than a
 * day: the job runs once a day, and a run that starts a few seconds earlier than yesterday's
 * must not find "less than 24 hours since the last reminder" and skip every other day.
 */
const OVERDUE_MIN_GAP_MS = 20 * 60 * 60 * 1000;

/** Recipient recorded for the club-channel alert about overdue loans nobody can be emailed for. */
const CLUB_ALERT_RECIPIENT = "club-webhook";

export async function processReturnReminders(options?: {
  origin?: string;
  force?: boolean;
}): Promise<ReminderProcessResult> {
  const pendingRows = await getPendingReturnReminders();
  // At most one reminder per checkout per run, even if the query ever returned duplicates.
  const seen = new Set<number>();
  const pending = pendingRows.filter((p) => (seen.has(p.checkout_id) ? false : (seen.add(p.checkout_id), true)));
  const nowTime = Date.now();
  const today = new Date(nowTime).toISOString().slice(0, 10);

  let sentCount = 0;
  let skippedCount = 0;
  let errorCount = 0;
  let noLinkedAccountCount = 0;
  const remindersResult: ReminderProcessResult["reminders"] = [];

  const report = (
    item: PendingReturnReminderItem,
    type: ReminderType,
    status: "sent" | "skipped" | "failed",
    reason?: string,
    email = item.borrower_email || ""
  ) => {
    remindersResult.push({
      checkoutId: item.checkout_id,
      equipmentId: item.equipment_id,
      equipmentName: item.equipment_name,
      recipientName: item.borrower_name,
      recipientEmail: email,
      type,
      status,
      ...(reason ? { reason } : {}),
    });
  };
  const skip = (item: PendingReturnReminderItem, type: ReminderType, reason: string, email = item.borrower_email || "") => {
    skippedCount++;
    report(item, type, "skipped", reason, email);
  };

  // ---- 1. Decide what is due for whom (no database writes yet) -------------------------
  type Candidate = {
    item: PendingReturnReminderItem;
    type: ReminderType;
    windowKey: string;
    recipient: string;
    /** No account to email: goes into the one club-channel alert instead. */
    toClub: boolean;
  };
  const candidates: Candidate[] = [];
  const clubAlertsEnabled = isClubWebhookConfigured();

  for (const item of pending) {
    const expected = parseDueDate(item.expected_return_at);
    const expectedTime = expected ? expected.getTime() : NaN;
    if (isNaN(expectedTime)) {
      skip(item, "overdue", "Invalid expected_return_at timestamp");
      continue;
    }

    const diffMs = expectedTime - nowTime;
    let reminderType: ReminderType;
    let windowKey: string;

    if (diffMs < 0) {
      // Past due date => OVERDUE, at most once per calendar day (UTC) and never twice within
      // OVERDUE_MIN_GAP_MS.
      reminderType = "overdue";
      windowKey = `overdue:${item.expected_return_at}:${today}`;
      if (!options?.force && item.last_overdue_sent) {
        const lastSentTime = parseDbDate(item.last_overdue_sent)?.getTime() ?? NaN;
        if (!isNaN(lastSentTime) && nowTime - lastSentTime < OVERDUE_MIN_GAP_MS) {
          skip(item, "overdue", "Overdue reminder already sent in last 24 hours");
          continue;
        }
      }
    } else if (diffMs <= DAY_MS) {
      // Due within the next 24 hours => DUE SOON (once per due date).
      reminderType = "due_soon";
      windowKey = `due_soon:${item.expected_return_at}`;
      if (!options?.force && item.last_due_soon_sent) {
        skip(item, "due_soon", "Due soon reminder already dispatched");
        continue;
      }
    } else {
      skip(item, "due_soon", "Due date is more than 24 hours away");
      continue;
    }
    if (options?.force) {
      windowKey = `manual:${new Date(nowTime).toISOString()}`;
    }

    if (!item.borrower_email) {
      if (item.checked_out_by === null) {
        // Not attributed to any account (unlinked member barcode or a guest name): never guess
        // an address by name. Overdue ones are reported to the club channel instead, so they
        // are not simply forgotten.
        noLinkedAccountCount++;
        skip(
          item,
          reminderType,
          item.is_nfc_checkout
            ? `No email address found: NFC checkout by "${item.checked_out_by_name}" has no linked account`
            : `No email address found: checkout by "${item.checked_out_by_name}" has no linked account`,
          ""
        );
        if (reminderType === "overdue" && clubAlertsEnabled) {
          candidates.push({ item, type: reminderType, windowKey, recipient: CLUB_ALERT_RECIPIENT, toClub: true });
        }
      } else {
        skip(item, reminderType, `No email address found for borrower "${item.borrower_name}"`, "");
      }
      continue;
    }

    candidates.push({ item, type: reminderType, windowKey, recipient: item.borrower_email, toClub: false });
  }

  // ---- 2. Claim every (checkout, type, window) slot up front, in batches ----------------
  // One round trip per 50 loans instead of one per loan (the job has to fit in D1's per-request
  // query allowance). A slot that a concurrent run already claimed comes back empty.
  const claims: (CheckoutReminder | null | Error)[] = [];
  for (const part of chunk(candidates, 50)) {
    try {
      const results = await batch<CheckoutReminder>(
        part.map(
          (c) => stmt`
            INSERT INTO checkout_reminders (checkout_id, reminder_type, sent_to_email, window_key)
            VALUES (${c.item.checkout_id}, ${c.type}, ${c.recipient.trim().toLowerCase()}, ${c.windowKey})
            ON CONFLICT DO NOTHING
            RETURNING *
          `
        )
      );
      for (const r of results) claims.push(r.rows[0] ?? null);
    } catch {
      // Batch failed (e.g. migration 0006 missing): claim one by one so each gets its own result.
      for (const c of part) {
        try {
          claims.push(await claimCheckoutReminder(c.item.checkout_id, c.type, c.recipient, c.windowKey));
        } catch (err) {
          claims.push(err instanceof Error ? err : new Error("Could not record reminder"));
        }
      }
    }
  }

  // ---- 3. Send -------------------------------------------------------------------------
  const releaseIds: number[] = [];
  const clubItems: { candidate: Candidate; claimId: number }[] = [];

  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    const claim = claims[i];
    const { item } = c;

    if (c.toClub) {
      if (claim && !(claim instanceof Error)) clubItems.push({ candidate: c, claimId: claim.id });
      continue;
    }
    if (claim instanceof Error) {
      errorCount++;
      report(item, c.type, "failed", claim.message || "Could not record reminder", c.recipient);
      continue;
    }
    if (!claim) {
      skip(item, c.type, "Reminder for this window was already sent by another run", c.recipient);
      continue;
    }

    try {
      const emailRes = await sendOverdueReminderEmail({
        toEmail: c.recipient,
        recipientName: item.borrower_name,
        equipmentId: item.equipment_id,
        equipmentName: item.equipment_name,
        serialNumber: item.equipment_serial_number,
        location: item.equipment_location,
        checkedOutAt: item.checked_out_at,
        expectedReturnAt: item.expected_return_at,
        notes: item.notes,
        isOverdue: c.type === "overdue",
        origin: options?.origin,
      });

      if (emailRes.success) {
        sentCount++;
        report(item, c.type, "sent", undefined, c.recipient);
      } else {
        releaseIds.push(claim.id);
        errorCount++;
        report(item, c.type, "failed", emailRes.error || "Email transport failure", c.recipient);
      }
    } catch (err: unknown) {
      releaseIds.push(claim.id);
      errorCount++;
      report(item, c.type, "failed", err instanceof Error ? err.message : "Unexpected reminder dispatch error", c.recipient);
    }
  }

  // ---- 4. One club-channel alert for overdue loans that have nobody to email -------------
  let clubAlerted = 0;
  if (clubItems.length > 0) {
    const lines = clubItems.slice(0, 20).map(({ candidate: { item } }) => {
      const serial = item.equipment_serial_number ? ` (${item.equipment_serial_number})` : "";
      return `• **${item.equipment_name}**${serial}: ${item.checked_out_by_name}, due ${formatLongDateTime(item.expected_return_at)}`;
    });
    if (clubItems.length > 20) lines.push(`…and ${clubItems.length - 20} more.`);
    const res = await sendClubWebhook({
      event: "reminder.overdue",
      title: `⏰ ${clubItems.length} overdue loan${clubItems.length === 1 ? "" : "s"} with no account to email`,
      description:
        `These items are overdue and were borrowed with a member barcode or name that is not linked to an account, so no reminder email could be sent:\n` +
        lines.join("\n"),
    });
    if (res.success) {
      clubAlerted = clubItems.length;
    } else {
      // Not delivered: free the slots so the next run tries again.
      releaseIds.push(...clubItems.map((c) => c.claimId));
    }
  }

  // ---- 5. Free the slots of reminders that could not be delivered, so a later run retries -
  for (const part of chunk(releaseIds, MAX_IN_PARAMS)) {
    await query(`DELETE FROM checkout_reminders WHERE id IN (${part.map(() => "?").join(", ")})`, part).catch(
      () => undefined
    );
  }

  return {
    totalChecked: pending.length,
    sent: sentCount,
    skipped: skippedCount,
    errors: errorCount,
    noLinkedAccount: noLinkedAccountCount,
    clubAlerted,
    reminders: remindersResult,
  };
}

// ---------------------------------------------------------------------------
// Reservations (Feature 2)
// ---------------------------------------------------------------------------

/** Kept for backwards compatibility; the table comes from migrations / SCHEMA_SQL (no DDL here). */
export async function ensureReservationsTable(): Promise<void> {
  await ensureSchema();
}

/** Parses a reservation timestamp (ISO, or SQLite "YYYY-MM-DD HH:MM:SS" as UTC) to ISO-8601 UTC. */
function parseReservationTime(value: unknown, field: string): { iso: string; ms: number } {
  if (typeof value !== "string" && !(value instanceof Date)) {
    throw new ReservationValidationError(`${field} must be a date/time string.`);
  }
  const d = parseDbDate(value);
  if (!d) {
    throw new ReservationValidationError(`${field} is not a valid date/time.`);
  }
  return { iso: d.toISOString(), ms: d.getTime() };
}

/** Reservations may start at most this far in the past (clock skew between client and server). */
export const RESERVATION_PAST_SKEW_MS = 5 * 60 * 1000;
/** Longest allowed reservation. */
export const RESERVATION_MAX_DURATION_MS = 30 * 24 * 60 * 60 * 1000;
/** Max length of reservation notes / purpose. */
export const RESERVATION_NOTES_MAX_LENGTH = 1000;

const UNRESERVABLE_CONDITIONS = ["Retired", "Missing", "Broken"] as const;

/** SQL predicate (alias `e`): the item can be reserved (not retired/missing/broken/unavailable). */
const RESERVABLE_EQUIPMENT_SQL =
  "e.condition NOT IN ('Retired', 'Missing', 'Broken') AND e.status NOT LIKE 'Unavailable%'";

async function assertReservableEquipment(equipmentId: number): Promise<{ id: number; name: string; condition: Condition; status: EquipmentStatus }> {
  const { rows } = await sql<{ id: number; name: string; condition: Condition; status: EquipmentStatus }>`
    SELECT id, name, condition, status FROM equipment WHERE id = ${equipmentId}
  `;
  const eq = rows[0];
  if (!eq) throw new ReservationValidationError("Equipment not found.");
  if ((UNRESERVABLE_CONDITIONS as readonly string[]).includes(eq.condition)) {
    throw new ReservationValidationError(`"${eq.name}" cannot be reserved: its condition is ${eq.condition}.`);
  }
  if (eq.status.startsWith("Unavailable")) {
    throw new ReservationValidationError(`"${eq.name}" cannot be reserved: it is ${eq.status}.`);
  }
  return eq;
}

/**
 * Throws ReservationValidationError when the timestamps are invalid or the equipment id is not a
 * positive integer / does not exist.
 */
export async function checkReservationConflict(
  equipmentId: number,
  startTime: string,
  endTime: string,
  excludeReservationId?: number
): Promise<ReservationConflictCheck> {
  await ensureReservationsTable();
  if (!Number.isInteger(equipmentId) || equipmentId <= 0) {
    throw new ReservationValidationError("Invalid equipment ID.");
  }
  startTime = parseReservationTime(startTime, "start_time").iso;
  endTime = parseReservationTime(endTime, "end_time").iso;
  const exists = await sql`SELECT 1 FROM equipment WHERE id = ${equipmentId}`;
  if (exists.rows.length === 0) {
    throw new ReservationValidationError("Equipment not found.");
  }

  // 1. Conflicting active reservations. Timestamps are compared via julianday() so ISO
  // ("...T10:00:00.000Z") and SQLite ("... 10:00:00") formats compare correctly.
  const { rows: conflictingReservations } = await sql<Reservation>`
    SELECT r.*, e.name AS equipment_name, e.serial_number AS equipment_serial_number, e.location AS equipment_location
    FROM reservations r
    JOIN equipment e ON e.id = r.equipment_id
    WHERE r.equipment_id = ${equipmentId}
      AND r.status = 'confirmed'
      AND (${excludeReservationId ?? null} IS NULL OR r.id != ${excludeReservationId ?? null})
      AND julianday(r.start_time) < julianday(${endTime})
      AND julianday(r.end_time) > julianday(${startTime})
    ORDER BY julianday(r.start_time) ASC
  `;

  // 2. Active checkout check (if the reservation starts in the past or now, and item is currently out)
  const activeCheckoutRes = await sql<{
    id: number;
    checked_out_by_name: string;
    expected_return_at: string | null;
  }>`
    SELECT id, checked_out_by_name, expected_return_at
    FROM checkouts
    WHERE equipment_id = ${equipmentId} AND returned_at IS NULL
    LIMIT 1
  `;
  const activeCheckout = activeCheckoutRes.rows[0] ?? null;

  const hasConflict = conflictingReservations.length > 0;

  // 3. Find available alternatives with similar tags if conflict exists
  const alternatives: Equipment[] = [];
  if (hasConflict) {
    const allEq = await getAllEquipment();
    const targetEq = allEq.find((e) => e.id === equipmentId);
    if (targetEq && targetEq.tags.length > 0) {
      for (const candidate of allEq) {
        if (candidate.id === equipmentId) continue;
        if (candidate.status !== "Available" && candidate.status !== "Checked Out") continue;
        const hasCommonTag = candidate.tags.some((t) => targetEq.tags.includes(t));
        if (hasCommonTag) {
          const candConf = await sql`
            SELECT id FROM reservations
            WHERE equipment_id = ${candidate.id}
              AND status = 'confirmed'
              AND julianday(start_time) < julianday(${endTime})
              AND julianday(end_time) > julianday(${startTime})
            LIMIT 1
          `;
          if (candConf.rows.length === 0) {
            alternatives.push(candidate);
            if (alternatives.length >= 4) break;
          }
        }
      }
    }
  }

  return {
    hasConflict,
    conflictingReservations,
    activeCheckout,
    alternatives,
  };
}

function validateReservationText(value: unknown, field: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    throw new ReservationValidationError(`${field} must be a string.`);
  }
  const trimmed = value.trim();
  if (trimmed.length > RESERVATION_NOTES_MAX_LENGTH) {
    throw new ReservationValidationError(`${field} cannot exceed ${RESERVATION_NOTES_MAX_LENGTH} characters.`);
  }
  return trimmed || null;
}

/**
 * Creates a confirmed reservation.
 *
 * Throws ReservationValidationError (subclass of Error; map to 400) when: the equipment/user ids
 * are invalid, the equipment doesn't exist or is Retired/Missing/Broken/Unavailable, a timestamp
 * is invalid, start >= end, start is more than 5 minutes in the past, the duration exceeds
 * 30 days, or notes/purpose is not a string or is longer than 1000 characters.
 * Throws a plain Error whose message contains "already reserved" on an overlap (map to 409).
 */
export async function createReservation(params: {
  equipment_id: number;
  reserved_by: number;
  reserved_by_name: string;
  start_time: string;
  end_time: string;
  notes?: string | null;
  /** Optional alias for notes (used when notes is empty). Same validation as notes. */
  purpose?: string | null;
}): Promise<Reservation> {
  await ensureReservationsTable();
  if (!Number.isInteger(params.equipment_id) || params.equipment_id <= 0) {
    throw new ReservationValidationError("Invalid equipment ID.");
  }
  if (!Number.isInteger(params.reserved_by) || params.reserved_by <= 0) {
    throw new ReservationValidationError("Invalid user ID.");
  }
  const reservedByName =
    typeof params.reserved_by_name === "string" ? params.reserved_by_name.trim().slice(0, 200) : "";
  if (!reservedByName) {
    throw new ReservationValidationError("reserved_by_name is required.");
  }
  const notes = validateReservationText(params.notes, "notes") ?? validateReservationText(params.purpose, "purpose");

  const start = parseReservationTime(params.start_time, "start_time");
  const end = parseReservationTime(params.end_time, "end_time");
  if (start.ms >= end.ms) {
    throw new ReservationValidationError("Invalid timeframe: start_time must be strictly before end_time.");
  }
  if (start.ms < Date.now() - RESERVATION_PAST_SKEW_MS) {
    throw new ReservationValidationError("Reservations cannot start in the past.");
  }
  if (end.ms - start.ms > RESERVATION_MAX_DURATION_MS) {
    throw new ReservationValidationError("Reservations cannot be longer than 30 days.");
  }
  // Always store ISO-8601 UTC so every reservation timestamp has the same format.
  const startIso = start.iso;
  const endIso = end.iso;

  await assertReservableEquipment(params.equipment_id);

  const conflictError = (c: Reservation) =>
    new Error(
      `Equipment already reserved between ${formatLongDateTime(c.start_time)} and ${formatLongDateTime(c.end_time)}.`
    );

  const conflict = await checkReservationConflict(params.equipment_id, startIso, endIso);
  if (conflict.hasConflict) {
    throw conflictError(conflict.conflictingReservations[0]);
  }

  // The overlap and availability checks are repeated inside the INSERT itself, so two
  // concurrent requests for overlapping slots can't both pass the checks above and both be
  // inserted, and an item retired meanwhile can't be reserved.
  const { rows } = await query<Reservation>(
    `INSERT INTO reservations (equipment_id, reserved_by, reserved_by_name, start_time, end_time, status, notes)
     SELECT ?, ?, ?, ?, ?, 'confirmed', ?
     WHERE EXISTS (SELECT 1 FROM equipment e WHERE e.id = ? AND ${RESERVABLE_EQUIPMENT_SQL})
       AND NOT EXISTS (
         SELECT 1 FROM reservations r
         WHERE r.equipment_id = ?
           AND r.status = 'confirmed'
           AND julianday(r.start_time) < julianday(?)
           AND julianday(r.end_time) > julianday(?)
       )
     RETURNING *`,
    [
      params.equipment_id,
      params.reserved_by,
      reservedByName,
      startIso,
      endIso,
      notes,
      params.equipment_id,
      params.equipment_id,
      endIso,
      startIso,
    ]
  );

  if (rows.length === 0) {
    await assertReservableEquipment(params.equipment_id);
    const recheck = await checkReservationConflict(params.equipment_id, startIso, endIso);
    if (recheck.conflictingReservations.length > 0) {
      throw conflictError(recheck.conflictingReservations[0]);
    }
    throw new Error("Equipment already reserved for an overlapping timeframe.");
  }

  const newRes = rows[0];
  const eq = await getEquipmentById(params.equipment_id);

  // Send webhook notification (times in the club's time zone, not the Worker's UTC).
  await sendClubWebhook({
    event: "reservation.created",
    title: `📅 New Reservation: ${eq?.name || "Equipment"}`,
    description: `**${reservedByName}** has reserved **${eq?.name || "Equipment"}** from ${formatLongDateTime(startIso)} to ${formatLongDateTime(endIso)}.`,
    fields: [
      { name: "Equipment", value: eq?.name || "N/A" },
      { name: "Location", value: eq?.location || "Media Room" },
      { name: "Reserved By", value: reservedByName },
      { name: "Notes", value: notes || "None" },
    ],
  });

  return {
    ...newRes,
    equipment_name: eq?.name,
    equipment_serial_number: eq?.serial_number,
    equipment_location: eq?.location,
  };
}

export async function getReservations(filter?: {
  equipment_id?: number;
  reserved_by?: number;
  status?: ReservationStatus;
}): Promise<Reservation[]> {
  await ensureReservationsTable();
  try {
    const { rows } = await sql<Reservation>`
      SELECT 
        r.*,
        e.name AS equipment_name,
        e.serial_number AS equipment_serial_number,
        e.location AS equipment_location,
        u.email AS borrower_email
      FROM reservations r
      JOIN equipment e ON e.id = r.equipment_id
      JOIN users u ON u.id = r.reserved_by
      WHERE (${filter?.equipment_id ?? null} IS NULL OR r.equipment_id = ${filter?.equipment_id})
        AND (${filter?.reserved_by ?? null} IS NULL OR r.reserved_by = ${filter?.reserved_by})
        AND (${filter?.status ?? null} IS NULL OR r.status = ${filter?.status})
      ORDER BY r.start_time ASC
    `;
    return rows;
  } catch (err: any) {
    console.warn("Notice: getReservations fallback catch:", err);
    return [];
  }
}

export async function getReservationById(id: number): Promise<Reservation | undefined> {
  if (!Number.isInteger(id) || id <= 0) return undefined;
  await ensureReservationsTable();
  const { rows } = await sql<Reservation>`
    SELECT 
      r.*,
      e.name AS equipment_name,
      e.serial_number AS equipment_serial_number,
      e.location AS equipment_location,
      u.email AS borrower_email
    FROM reservations r
    JOIN equipment e ON e.id = r.equipment_id
    JOIN users u ON u.id = r.reserved_by
    WHERE r.id = ${id}
  `;
  return rows[0];
}

export async function cancelReservation(
  id: number,
  userId?: number,
  isAdmin?: boolean
): Promise<{ success: boolean; error?: string }> {
  const res = await getReservationById(id);
  if (!res) return { success: false, error: "Reservation not found." };
  // Fail closed: a non-admin must supply a valid user id that owns the reservation
  // (a missing / NaN / 0 id used to skip the ownership check entirely).
  if (!isAdmin) {
    if (typeof userId !== "number" || !Number.isInteger(userId) || userId <= 0 || res.reserved_by !== userId) {
      return { success: false, error: "Forbidden: You can only cancel your own reservations." };
    }
  }
  if (res.status !== "confirmed") {
    return { success: false, error: `Cannot cancel reservation in ${res.status} status.` };
  }

  // Atomic transition: fails if another request cancelled/fulfilled it meanwhile.
  const transition = await sql`UPDATE reservations SET status = 'cancelled' WHERE id = ${id} AND status = 'confirmed'`;
  if (transition.rowCount !== 1) {
    return { success: false, error: "Reservation is no longer confirmed." };
  }

  await sendClubWebhook({
    event: "reservation.cancelled",
    title: `❌ Reservation Cancelled: ${res.equipment_name || "Equipment"}`,
    description: `Reservation #${id} for **${res.equipment_name}** by **${res.reserved_by_name}** was cancelled.`,
  });

  return { success: true };
}

export async function fulfillReservation(
  id: number
): Promise<{ success: boolean; checkout?: Checkout; error?: string }> {
  const res = await getReservationById(id);
  if (!res) return { success: false, error: "Reservation not found." };
  if (res.status !== "confirmed") {
    return { success: false, error: `Reservation is already ${res.status}.` };
  }

  const eq = (
    await sql<{ status: EquipmentStatus }>`SELECT status FROM equipment WHERE id = ${res.equipment_id}`
  ).rows[0];
  if (!eq) return { success: false, error: "Equipment not found." };
  if (eq.status?.toLowerCase() !== "available") {
    return { success: false, error: `Equipment is not available for checkout (current status: ${eq.status}).` };
  }

  // One transaction: the checkout is opened only while the reservation is still confirmed and
  // the item is free; the reservation becomes "fulfilled" and the item "Checked Out" only once
  // that checkout exists. Two concurrent fulfils can't both win, and a failure can't leave a
  // fulfilled reservation with no checkout behind it.
  const notes = res.notes ? `[Fulfilled Reservation #${id}] ${res.notes}` : `Fulfilled Reservation #${id}`;
  let results;
  try {
    results = await batch<Checkout>([
      stmt`
        INSERT INTO checkouts (equipment_id, checked_out_by, checked_out_by_name, expected_return_at, notes)
        SELECT ${res.equipment_id}, ${res.reserved_by}, ${res.reserved_by_name}, ${res.end_time}, ${notes}
        WHERE EXISTS (SELECT 1 FROM reservations WHERE id = ${id} AND status = 'confirmed')
          AND EXISTS (SELECT 1 FROM equipment WHERE id = ${res.equipment_id} AND LOWER(status) = 'available')
          AND NOT EXISTS (SELECT 1 FROM checkouts WHERE equipment_id = ${res.equipment_id} AND returned_at IS NULL)
        RETURNING *
      `,
      stmt`
        UPDATE reservations SET status = 'fulfilled'
        WHERE id = ${id} AND status = 'confirmed'
          AND EXISTS (
            SELECT 1 FROM checkouts
            WHERE equipment_id = ${res.equipment_id} AND returned_at IS NULL
              AND checked_out_by = ${res.reserved_by} AND notes = ${notes}
          )
      `,
      stmt`
        UPDATE equipment SET status = 'Checked Out', updated_at = CURRENT_TIMESTAMP
        WHERE id = ${res.equipment_id} AND LOWER(status) = 'available'
          AND EXISTS (SELECT 1 FROM checkouts WHERE equipment_id = ${res.equipment_id} AND returned_at IS NULL)
      `,
    ]);
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Failed to convert reservation to checkout." };
  }

  const checkout = results[0].rows[0];
  if (!checkout) {
    const now = await getReservationById(id);
    if (now && now.status !== "confirmed") {
      return { success: false, error: "Reservation is no longer confirmed." };
    }
    return { success: false, error: "Equipment is already checked out." };
  }
  return { success: true, checkout };
}

// ---------------------------------------------------------------------------
// Handover Protocol (Feature 3)
// ---------------------------------------------------------------------------

/** Kept for backwards compatibility; the table comes from migrations / SCHEMA_SQL (no DDL here). */
export async function ensureHandoverTable(): Promise<void> {
  await ensureSchema();
}

/** "HD-" followed by 6 cryptographically random digits, e.g. "HD-048213". */
function generateRandomHandoverCode(): string {
  const buf = new Uint32Array(1);
  // Rejection sampling keeps every 6-digit value equally likely.
  const limit = Math.floor(0x100000000 / 1_000_000) * 1_000_000;
  do {
    crypto.getRandomValues(buf);
  } while (buf[0] >= limit);
  return `HD-${String(buf[0] % 1_000_000).padStart(6, "0")}`;
}

/**
 * Handovers are only allowed for checkouts made under an admin account, and never for
 * NFC-station checkouts. Returns an error message, or null if the checkout qualifies.
 */
async function getHandoverIneligibility(checkout: Checkout): Promise<string | null> {
  if (checkout.nfc_value || checkout.nfc_id || checkout.checked_out_by === null) {
    return "Handover is not available for equipment checked out through the NFC station.";
  }
  const borrower = await getUserById(checkout.checked_out_by);
  if (!isAdminRole(borrower?.role)) {
    return "Handover is only available for equipment checked out under an admin account.";
  }
  return null;
}

export async function createHandoverCode(
  checkoutId: number,
  fromUserId: number
): Promise<HandoverCode> {
  await ensureHandoverTable();
  const chRes = await sql<Checkout>`
    SELECT * FROM checkouts WHERE id = ${checkoutId} AND returned_at IS NULL
  `;
  if (chRes.rows.length === 0) {
    throw new Error("Cannot create handover: Active loan not found.");
  }
  const checkout = chRes.rows[0];
  const ineligible = await getHandoverIneligibility(checkout);
  if (ineligible) throw new Error(ineligible);
  if (checkout.checked_out_by !== fromUserId) {
    const userRes = await getUserById(fromUserId);
    if (!isAdminRole(userRes?.role)) {
      throw new Error("Forbidden: You can only handover equipment checked out to you.");
    }
  }

  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
  let inserted: HandoverCode | undefined;
  // Codes are UNIQUE across all historical rows, so retry on the rare collision.
  for (let attempt = 0; attempt < 8 && !inserted; attempt++) {
    const code = generateRandomHandoverCode();
    const qrPayload = JSON.stringify({
      type: "INVENTORY_TRACKER_HANDOVER",
      code,
      checkout_id: checkoutId,
      equipment_id: checkout.equipment_id,
      exp: expiresAt,
    });
    try {
      const { rows } = await sql<HandoverCode>`
        INSERT INTO handover_codes (checkout_id, equipment_id, from_user_id, code, qr_payload, expires_at, status)
        VALUES (${checkoutId}, ${checkout.equipment_id}, ${fromUserId}, ${code}, ${qrPayload}, ${expiresAt}, 'active')
        RETURNING *
      `;
      inserted = rows[0];
    } catch (err) {
      if (!(err instanceof Error) || !/UNIQUE/i.test(err.message)) throw err;
    }
  }
  if (!inserted) {
    throw new Error("Could not generate a unique handover code. Please try again.");
  }

  // Only one code per loan: revoke any earlier active codes now that the new one exists.
  await sql`UPDATE handover_codes SET status = 'revoked' WHERE checkout_id = ${checkoutId} AND status = 'active' AND id != ${inserted.id}`;

  const eq = await getEquipmentById(checkout.equipment_id);
  const fromUser = await getUserById(fromUserId);

  return {
    ...inserted,
    equipment_name: eq?.name,
    equipment_serial_number: eq?.serial_number,
    from_user_name: fromUser?.name ?? checkout.checked_out_by_name,
  };
}

/** Accepts "HD-123456", "hd-123456" or just "123456". */
export function normalizeHandoverCode(code: string): string {
  const clean = code.trim().toUpperCase();
  return /^\d{6}$/.test(clean) ? `HD-${clean}` : clean;
}

export async function getHandoverCodeByCode(code: string): Promise<HandoverCode | undefined> {
  await ensureHandoverTable();
  const cleanCode = normalizeHandoverCode(code);
  const { rows } = await sql<HandoverCode>`
    SELECT
      h.*,
      e.name AS equipment_name,
      e.serial_number AS equipment_serial_number,
      u1.name AS from_user_name,
      u2.name AS claimed_by_name
    FROM handover_codes h
    JOIN equipment e ON e.id = h.equipment_id
    JOIN users u1 ON u1.id = h.from_user_id
    LEFT JOIN users u2 ON u2.id = h.claimed_by
    WHERE UPPER(h.code) = ${cleanCode}
  `;
  return rows[0];
}

export const getHandoverCodeDetails = getHandoverCodeByCode;

export async function generateHandoverCode(params: {
  equipment_id: number;
  from_user_id: number;
}): Promise<HandoverCode> {
  const activeCheckout = await getActiveCheckoutByEquipmentId(params.equipment_id);
  if (!activeCheckout) {
    throw new Error("Cannot handover equipment that is not checked out.");
  }
  return createHandoverCode(activeCheckout.id, params.from_user_id);
}

export async function claimHandoverCode(params: {
  code: string;
  claimed_by_id: number;
  claimed_by_name: string;
  notes?: string | null;
}): Promise<{ success: boolean; checkout?: Checkout; error?: string }> {
  await ensureHandoverTable();
  const handover = await getHandoverCodeByCode(params.code);
  if (!handover) return { success: false, error: "Invalid handover code." };

  if (handover.status !== "active") {
    return { success: false, error: `Handover code is ${handover.status}.` };
  }

  if (new Date() > new Date(handover.expires_at)) {
    await sql`UPDATE handover_codes SET status = 'expired' WHERE id = ${handover.id} AND status = 'active'`;
    return { success: false, error: "Handover code has expired. Please ask the borrower to generate a fresh code." };
  }

  const chRes = await sql<Checkout>`SELECT * FROM checkouts WHERE id = ${handover.checkout_id}`;
  const oldCheckout = chRes.rows[0];
  if (!oldCheckout || oldCheckout.returned_at) {
    await sql`UPDATE handover_codes SET status = 'revoked' WHERE id = ${handover.id} AND status = 'active'`;
    return { success: false, error: "This loan has already ended, so the handover code is no longer valid." };
  }

  if (handover.from_user_id === params.claimed_by_id || oldCheckout.checked_out_by === params.claimed_by_id) {
    return { success: false, error: "Cannot handover equipment to yourself." };
  }

  const ineligible = await getHandoverIneligibility(oldCheckout);
  if (ineligible) {
    await sql`UPDATE handover_codes SET status = 'revoked' WHERE id = ${handover.id} AND status = 'active'`;
    return { success: false, error: ineligible };
  }

  // One transaction: the code is consumed, the old loan closed and the recipient's loan
  // opened together or not at all. Each step is conditional on the one before it, so a code
  // can be used once, only one concurrent claim wins, and a failure can't leave the item
  // "Checked Out" with no open loan (or a consumed code with nothing handed over).
  const claimedAt = new Date().toISOString();
  const expectedReturn = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const notesText = params.notes
    ? `[Handover from ${handover.from_user_name || "previous borrower"}] ${params.notes}`
    : `Handover from ${handover.from_user_name || "previous borrower"}`;
  // True only for the claim made by THIS call (claimed_at is set by the first statement).
  const wonSql = `EXISTS (
    SELECT 1 FROM handover_codes wh
    WHERE wh.id = ? AND wh.status = 'claimed' AND wh.claimed_by = ? AND wh.claimed_at = ?
  )`;
  const wonValues = [handover.id, params.claimed_by_id, claimedAt];

  const results = await batch<Checkout>([
    // 1. Consume the code (only while it is active, unexpired and its loan is still open).
    stmt`
      UPDATE handover_codes
      SET status = 'claimed', claimed_by = ${params.claimed_by_id}, claimed_at = ${claimedAt}
      WHERE id = ${handover.id}
        AND status = 'active'
        AND julianday(expires_at) > julianday('now')
        AND EXISTS (SELECT 1 FROM checkouts WHERE id = ${handover.checkout_id} AND returned_at IS NULL)
    `,
    // 2. Close the old loan with a transfer note.
    rawStmt(
      `UPDATE checkouts
       SET returned_at = datetime('now'),
           notes = COALESCE(notes || ' | ', '') || 'Handed over to ' || ?
       WHERE id = ? AND returned_at IS NULL AND ${wonSql}`,
      [params.claimed_by_name, handover.checkout_id, ...wonValues]
    ),
    // 3. Cancel any other outstanding codes for the loan that was just handed over.
    rawStmt(
      `UPDATE handover_codes SET status = 'revoked'
       WHERE checkout_id = ? AND status = 'active' AND ${wonSql}`,
      [handover.checkout_id, ...wonValues]
    ),
    // 4. Open the recipient's loan.
    rawStmt(
      `INSERT INTO checkouts (equipment_id, checked_out_by, checked_out_by_name, expected_return_at, notes, checkout_location)
       SELECT ?, ?, ?, ?, ?, 'Direct Handover'
       WHERE ${wonSql}
         AND NOT EXISTS (SELECT 1 FROM checkouts oc WHERE oc.equipment_id = ? AND oc.returned_at IS NULL)
       RETURNING *`,
      [
        handover.equipment_id,
        params.claimed_by_id,
        params.claimed_by_name,
        expectedReturn,
        notesText,
        ...wonValues,
        handover.equipment_id,
      ]
    ),
    // 5. The item stays out on loan, now to the recipient.
    rawStmt(
      `UPDATE equipment SET status = 'Checked Out', updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND ${wonSql}
         AND EXISTS (SELECT 1 FROM checkouts oc WHERE oc.equipment_id = ? AND oc.returned_at IS NULL)`,
      [handover.equipment_id, ...wonValues, handover.equipment_id]
    ),
  ]);

  const newCheckout = results[3].rows[0];
  if (!newCheckout) {
    const loan = (await sql<Checkout>`SELECT * FROM checkouts WHERE id = ${handover.checkout_id}`).rows[0];
    if (!loan || loan.returned_at) {
      await sql`UPDATE handover_codes SET status = 'revoked' WHERE id = ${handover.id} AND status = 'active'`;
      return { success: false, error: "This loan has already ended, so the handover code is no longer valid." };
    }
    return { success: false, error: "Handover code is no longer valid." };
  }

  // 5. Send club webhook alert
  await sendClubWebhook({
    event: "handover.completed",
    title: `🤝 Equipment Handover: ${handover.equipment_name || "Equipment"}`,
    description: `**${handover.from_user_name || "Borrower"}** transferred **${handover.equipment_name}** directly to **${params.claimed_by_name}**.`,
    fields: [
      { name: "Equipment", value: handover.equipment_name || "N/A" },
      { name: "From", value: handover.from_user_name || "N/A" },
      { name: "To", value: params.claimed_by_name },
      { name: "Expected Return", value: formatLongDateTime(expectedReturn) },
    ],
  });

  return { success: true, checkout: newCheckout };
}

// ---------------------------------------------------------------------------
// Physical Inventory Audit Mode (Feature 5)
// ---------------------------------------------------------------------------

/** Kept for backwards compatibility; the tables come from migrations / SCHEMA_SQL (no DDL here). */
export async function ensureAuditTables(): Promise<void> {
  await ensureSchema();
}

export async function startAuditSession(params: {
  name: string;
  started_by: number;
  notes?: string | null;
  /**
   * Cancel the audit that is in progress and start over. Without this, starting an audit while
   * one is running is refused, so one admin can't silently throw away another's scans.
   */
  replaceExisting?: boolean;
}): Promise<AuditSession> {
  await ensureAuditTables();

  // Keep the starter's name on the session so it survives the user being deleted.
  const starter = await getUserById(params.started_by);

  if (params.replaceExisting) {
    await sql`UPDATE audit_sessions SET status = 'cancelled' WHERE status = 'in_progress'`;
  }

  // The "nothing in progress" check is part of the INSERT, so two admins pressing Start at the
  // same moment can't both get a session.
  const { rows } = await sql<AuditSession>`
    INSERT INTO audit_sessions (name, started_by, started_by_name, status, notes)
    SELECT ${params.name}, ${params.started_by}, ${starter?.name ?? null}, 'in_progress', ${params.notes ?? null}
    WHERE NOT EXISTS (SELECT 1 FROM audit_sessions WHERE status = 'in_progress')
    RETURNING *
  `;
  const session = rows[0];
  if (!session) {
    const active = await getActiveAuditSession();
    const who = active?.started_by_name ? `, started by ${active.started_by_name}` : "";
    throw new Error(
      `An inventory audit is already in progress ("${active?.name ?? "unnamed"}"${who}). Complete it before starting a new one.`
    );
  }

  // Snapshot the catalogue and set the counters in one transaction.
  await batch([
    stmt`
      INSERT INTO audit_records (session_id, equipment_id, status)
      SELECT ${session.id}, id, 'missing' FROM equipment
      WHERE condition != 'Retired' AND status != 'Unavailable (Retired)'
      ON CONFLICT DO NOTHING
    `,
    recountAuditStatement(session.id),
  ]);
  const updated = (await sql<AuditSession>`SELECT * FROM audit_sessions WHERE id = ${session.id}`).rows[0];

  return updated ?? session;
}

function recountAuditStatement(sessionId: number): BoundStatement {
  return stmt`
    UPDATE audit_sessions
    SET
      total_items = (SELECT COUNT(*) FROM audit_records WHERE session_id = ${sessionId}),
      found_count = (SELECT COUNT(*) FROM audit_records WHERE session_id = ${sessionId} AND status = 'exists'),
      missing_count = (SELECT COUNT(*) FROM audit_records WHERE session_id = ${sessionId} AND status = 'missing')
    WHERE id = ${sessionId}
  `;
}

/** Recomputes a session's counters from its audit_records in one statement (race-safe). */
async function recountAuditSession(sessionId: number): Promise<void> {
  await batch([recountAuditStatement(sessionId)]);
}

/** Past and current audits, newest first (for the audit history list). Read-only. */
export async function getAuditSessions(limit = 200): Promise<AuditSession[]> {
  await ensureAuditTables();
  const capped = Math.max(1, Math.min(500, Math.floor(limit) || 200));
  const { rows } = await sql<AuditSession>`
    SELECT a.*, COALESCE(u.name, a.started_by_name) AS started_by_name
    FROM audit_sessions a
    LEFT JOIN users u ON u.id = a.started_by
    ORDER BY a.started_at DESC, a.id DESC
    LIMIT ${capped}
  `;
  return rows;
}

export async function getActiveAuditSession(): Promise<AuditSession | null> {
  await ensureAuditTables();
  try {
    const { rows } = await sql<AuditSession>`
      SELECT a.*, COALESCE(u.name, a.started_by_name) AS started_by_name
      FROM audit_sessions a
      LEFT JOIN users u ON u.id = a.started_by
      WHERE a.status = 'in_progress'
      ORDER BY a.started_at DESC
      LIMIT 1
    `;
    return rows[0] ?? null;
  } catch (err: any) {
    console.warn("Notice: getActiveAuditSession fallback catch:", err);
    return null;
  }
}

export async function recordAuditScan(params: {
  session_id: number;
  equipment_identifier: string;
  scanned_by: number;
  method: "nfc" | "qr" | "manual";
}): Promise<{ success: boolean; record?: AuditRecord; error?: string; alreadyScanned?: boolean }> {
  await ensureAuditTables();
  const rawId = params.equipment_identifier.trim();
  if (!rawId) return { success: false, error: "Empty equipment identifier." };

  const sessionCheck = await sql<{ status: AuditSessionStatus }>`
    SELECT status FROM audit_sessions WHERE id = ${params.session_id}
  `;
  if (sessionCheck.rows.length === 0) {
    return { success: false, error: "Audit session not found." };
  }
  if (sessionCheck.rows[0].status !== "in_progress") {
    return { success: false, error: `Audit session is ${sessionCheck.rows[0].status}; scans are no longer accepted.` };
  }

  // Same priority as everywhere else a code is resolved (lib/equipment-code.ts): serial,
  // then the printed "EQ-<id>" label, then name, and a bare number as a database id last, so
  // an item whose serial or name is "12" is never mistaken for item #12.
  const eq = await findEquipmentRowByCode(rawId);
  if (!eq) {
    return { success: false, error: `Equipment "${rawId}" not found in inventory.` };
  }

  // Single upsert: marks the item found only while the session is still in progress, and
  // only if it wasn't already found (changes = 0 in both of those cases).
  const upsert = await sql`
    INSERT INTO audit_records (session_id, equipment_id, status, scanned_at, scanned_by, method)
    SELECT ${params.session_id}, ${eq.id}, 'exists', CURRENT_TIMESTAMP, ${params.scanned_by}, ${params.method}
    WHERE EXISTS (SELECT 1 FROM audit_sessions WHERE id = ${params.session_id} AND status = 'in_progress')
    ON CONFLICT(session_id, equipment_id) DO UPDATE SET
      status = 'exists',
      scanned_at = excluded.scanned_at,
      scanned_by = excluded.scanned_by,
      method = excluded.method
    WHERE audit_records.status <> 'exists'
  `;

  if (upsert.rowCount === 0) {
    const existing = (
      await sql<AuditRecord>`SELECT * FROM audit_records WHERE session_id = ${params.session_id} AND equipment_id = ${eq.id}`
    ).rows[0];
    if (existing?.status === "exists") {
      return {
        success: true,
        alreadyScanned: true,
        record: {
          ...existing,
          equipment_name: eq.name,
          equipment_serial_number: eq.serial_number,
          equipment_location: eq.location,
        },
      };
    }
    // The session was completed/cancelled between the check above and the upsert.
    return { success: false, error: "Audit session is no longer in progress; scans are no longer accepted." };
  }

  // Recompute counters from the records instead of incrementing, so concurrent scans
  // can never drift the totals.
  await recountAuditSession(params.session_id);

  const updatedRec = (await sql<AuditRecord>`
    SELECT a.*, u.name AS scanned_by_name
    FROM audit_records a
    LEFT JOIN users u ON u.id = a.scanned_by
    WHERE a.session_id = ${params.session_id} AND a.equipment_id = ${eq.id}
  `).rows[0];

  return {
    success: true,
    record: {
      ...updatedRec,
      equipment_name: eq.name,
      equipment_serial_number: eq.serial_number,
      equipment_location: eq.location,
      equipment_condition: eq.condition,
      equipment_status: eq.status,
    },
  };
}

export async function completeAuditSession(
  sessionId: number,
  options?: { markMissingAsCatalogMissing?: boolean }
): Promise<{ success: boolean; session?: AuditSession; error?: string }> {
  await ensureAuditTables();
  const sessionRes = await sql<AuditSession>`SELECT * FROM audit_sessions WHERE id = ${sessionId}`;
  if (sessionRes.rows.length === 0) return { success: false, error: "Audit session not found." };
  const session = sessionRes.rows[0];
  if (session.status !== "in_progress") {
    return { success: false, error: `Audit session is already ${session.status}.` };
  }

  // One transaction: recount, complete the session (only one of several concurrent completes
  // can win) and, if asked, mark what was not found as Missing. The marking is one statement
  // for the whole catalogue (not a query per item) and applies only if THIS call completed
  // the session.
  const nowStr = new Date().toISOString();
  const statements: BoundStatement[] = [
    recountAuditStatement(sessionId),
    stmt`
      UPDATE audit_sessions
      SET status = 'completed', completed_at = ${nowStr}
      WHERE id = ${sessionId} AND status = 'in_progress'
      RETURNING id
    `,
  ];
  if (options?.markMissingAsCatalogMissing) {
    // "Not scanned" only means "lost" for an item that should have been on the shelf. Items
    // that are accounted for elsewhere are left alone: out on loan, in an event that is
    // running, away for repairs, or already written off.
    statements.push(
      rawStmt(
        `UPDATE equipment
         SET condition = 'Missing', status = 'Unavailable (Missing)', updated_at = CURRENT_TIMESTAMP
         WHERE id IN (SELECT ar.equipment_id FROM audit_records ar WHERE ar.session_id = ? AND ar.status = 'missing')
           AND EXISTS (SELECT 1 FROM audit_sessions s WHERE s.id = ? AND s.status = 'completed' AND s.completed_at = ?)
           AND NOT ${EQUIPMENT_BUSY_SQL("equipment")}
           AND status NOT IN ('Unavailable (In Repairs)', 'Unavailable (Retired)', 'Unavailable (Missing)')
           AND condition NOT IN ('Retired', 'Missing')`,
        [sessionId, sessionId, nowStr]
      )
    );
  }
  const results = await batch<{ id: number }>(statements);
  if (results[1].rows.length !== 1) {
    return { success: false, error: "Audit session is no longer in progress." };
  }

  const updatedSession = (await sql<AuditSession>`SELECT * FROM audit_sessions WHERE id = ${sessionId}`).rows[0];

  await sendClubWebhook({
    event: "audit.completed",
    title: `📋 Inventory Roll Call Completed: ${session.name}`,
    description: `Audit finished: **${updatedSession.found_count} verified (exists)**, **${updatedSession.missing_count} missing** out of ${updatedSession.total_items} total items.`,
    fields: [
      { name: "Total Items", value: String(updatedSession.total_items) },
      { name: "Verified / Exists", value: `✅ ${updatedSession.found_count}` },
      { name: "Missing", value: `❌ ${updatedSession.missing_count}` },
    ],
  });

  return { success: true, session: updatedSession };
}

export async function getAuditSessionDetails(sessionId: number): Promise<{
  session: AuditSession;
  records: AuditRecord[];
} | null> {
  await ensureAuditTables();
  const sessionRes = await sql<AuditSession>`
    SELECT a.*, COALESCE(u.name, a.started_by_name) AS started_by_name
    FROM audit_sessions a
    LEFT JOIN users u ON u.id = a.started_by
    WHERE a.id = ${sessionId}
  `;
  if (sessionRes.rows.length === 0) return null;

  const recordsRes = await sql<AuditRecord>`
    SELECT 
      ar.*,
      e.name AS equipment_name,
      e.serial_number AS equipment_serial_number,
      e.location AS equipment_location,
      e.condition AS equipment_condition,
      e.status AS equipment_status,
      u.name AS scanned_by_name
    FROM audit_records ar
    JOIN equipment e ON e.id = ar.equipment_id
    LEFT JOIN users u ON u.id = ar.scanned_by
    WHERE ar.session_id = ${sessionId}
    ORDER BY ar.status ASC, ar.scanned_at DESC, e.name ASC
  `;

  return {
    session: sessionRes.rows[0],
    records: recordsRes.rows,
  };
}

// ---------------------------------------------------------------------------
// Storage Map (Feature 8)
// ---------------------------------------------------------------------------
// Storage Map (Feature 8 & Drag-and-Drop Designer)
// ---------------------------------------------------------------------------

export const STORAGE_MAP_MAX_CABINETS = 50;
export const STORAGE_MAP_MAX_SHELVES = 50;
export const STORAGE_MAP_NAME_MAX_LENGTH = 60;
export const STORAGE_MAP_DESCRIPTION_MAX_LENGTH = 200;

function slugId(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "cabinet";
}

function cleanMapText(value: unknown): string {
  return typeof value === "string" ? value.normalize("NFC").replace(/\s+/g, " ").trim() : "";
}

/**
 * Validates and normalises a cabinets configuration. Throws StorageMapConfigError when it is not
 * an array of at most 50 `{ name, shelves }` objects where name is a non-empty string of at most
 * 60 characters and shelves is an array of at most 50 non-empty strings of at most 60
 * characters. Cabinet names (and shelf names within a cabinet) must be unique case-insensitively.
 * Names are trimmed with whitespace collapsed; ids default to a slug of the name.
 */
export function normalizeStorageMapConfig(input: unknown): StorageMapConfigCabinet[] {
  if (!Array.isArray(input)) {
    throw new StorageMapConfigError("Cabinets configuration must be an array.");
  }
  if (input.length > STORAGE_MAP_MAX_CABINETS) {
    throw new StorageMapConfigError(`A storage map can have at most ${STORAGE_MAP_MAX_CABINETS} cabinets.`);
  }
  const seenNames = new Set<string>();
  const seenIds = new Set<string>();
  return input.map((raw, i) => {
    const label = `Cabinet ${i + 1}`;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new StorageMapConfigError(`${label} must be an object with a name and shelves.`);
    }
    const cab = raw as Record<string, unknown>;
    const name = cleanMapText(cab.name);
    if (!name) throw new StorageMapConfigError(`${label} needs a name.`);
    if (name.length > STORAGE_MAP_NAME_MAX_LENGTH) {
      throw new StorageMapConfigError(`Cabinet name "${name.slice(0, 20)}…" exceeds ${STORAGE_MAP_NAME_MAX_LENGTH} characters.`);
    }
    if (seenNames.has(name.toLowerCase())) {
      throw new StorageMapConfigError(`Duplicate cabinet name "${name}".`);
    }
    seenNames.add(name.toLowerCase());

    if (!Array.isArray(cab.shelves)) {
      throw new StorageMapConfigError(`Cabinet "${name}" must have a shelves array.`);
    }
    if (cab.shelves.length > STORAGE_MAP_MAX_SHELVES) {
      throw new StorageMapConfigError(`Cabinet "${name}" can have at most ${STORAGE_MAP_MAX_SHELVES} shelves.`);
    }
    const seenShelves = new Set<string>();
    const shelves = cab.shelves.map((s, j) => {
      if (typeof s !== "string") {
        throw new StorageMapConfigError(`Shelf ${j + 1} of cabinet "${name}" must be a string.`);
      }
      const shelf = cleanMapText(s);
      if (!shelf) throw new StorageMapConfigError(`Shelf ${j + 1} of cabinet "${name}" needs a name.`);
      if (shelf.length > STORAGE_MAP_NAME_MAX_LENGTH) {
        throw new StorageMapConfigError(
          `Shelf name "${shelf.slice(0, 20)}…" in cabinet "${name}" exceeds ${STORAGE_MAP_NAME_MAX_LENGTH} characters.`
        );
      }
      if (seenShelves.has(shelf.toLowerCase())) {
        throw new StorageMapConfigError(`Duplicate shelf "${shelf}" in cabinet "${name}".`);
      }
      seenShelves.add(shelf.toLowerCase());
      return shelf;
    });

    if (cab.description !== undefined && cab.description !== null && typeof cab.description !== "string") {
      throw new StorageMapConfigError(`Description of cabinet "${name}" must be a string.`);
    }
    const description = cleanMapText(cab.description).slice(0, STORAGE_MAP_DESCRIPTION_MAX_LENGTH);

    let id = typeof cab.id === "string" ? cab.id.trim().slice(0, 100) : "";
    if (!id || seenIds.has(id)) {
      const base = slugId(name);
      id = base;
      for (let n = 2; seenIds.has(id); n++) id = `${base}-${n}`;
    }
    seenIds.add(id);

    const out: StorageMapConfigCabinet = { id, name, shelves };
    if (description) out.description = description;
    return out;
  });
}

/**
 * Lenient version for data already stored: skips malformed cabinets/shelves (and duplicates or
 * anything beyond the limits) instead of throwing.
 */
function sanitizeStoredStorageMapConfig(input: unknown): StorageMapConfigCabinet[] {
  if (!Array.isArray(input)) return [];
  const result: StorageMapConfigCabinet[] = [];
  const seenNames = new Set<string>();
  const seenIds = new Set<string>();
  for (const raw of input) {
    if (result.length >= STORAGE_MAP_MAX_CABINETS) break;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const cab = raw as Record<string, unknown>;
    const name = cleanMapText(cab.name).slice(0, STORAGE_MAP_NAME_MAX_LENGTH);
    if (!name || seenNames.has(name.toLowerCase())) continue;
    seenNames.add(name.toLowerCase());

    const shelves: string[] = [];
    const seenShelves = new Set<string>();
    for (const s of Array.isArray(cab.shelves) ? cab.shelves : []) {
      if (shelves.length >= STORAGE_MAP_MAX_SHELVES) break;
      const shelf = cleanMapText(s).slice(0, STORAGE_MAP_NAME_MAX_LENGTH);
      if (!shelf || seenShelves.has(shelf.toLowerCase())) continue;
      seenShelves.add(shelf.toLowerCase());
      shelves.push(shelf);
    }

    let id = typeof cab.id === "string" ? cab.id.trim().slice(0, 100) : "";
    if (!id || seenIds.has(id)) {
      const base = slugId(name);
      id = base;
      for (let n = 2; seenIds.has(id); n++) id = `${base}-${n}`;
    }
    seenIds.add(id);

    const description = cleanMapText(cab.description).slice(0, STORAGE_MAP_DESCRIPTION_MAX_LENGTH);
    const out: StorageMapConfigCabinet = { id, name, shelves };
    if (description) out.description = description;
    result.push(out);
  }
  return result;
}

/**
 * Returns the saved cabinets layout, or null when none is saved. Stored data that is malformed
 * (bad JSON, bad entries) is sanitised: bad entries are skipped, never thrown.
 */
export async function getStorageMapConfig(): Promise<StorageMapConfigCabinet[] | null> {
  await ensureSchema();
  let raw: string | undefined;
  try {
    const { rows } = await sql<{ value: string }>`
      SELECT value FROM storage_map_layout WHERE key = 'cabinets' LIMIT 1
    `;
    raw = rows[0]?.value;
  } catch (err) {
    console.error("[DB] Could not read storage_map_layout:", err);
    return null;
  }
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    console.error("[DB] storage_map_layout 'cabinets' value is not valid JSON; ignoring it.");
    return null;
  }
  return sanitizeStoredStorageMapConfig(parsed);
}

/**
 * Validates, normalises and saves the cabinets layout (an empty array resets to defaults).
 * Throws StorageMapConfigError (subclass of Error; map to 400) for an invalid configuration.
 */
export async function saveStorageMapConfig(cabinets: StorageMapConfigCabinet[]): Promise<StorageMapConfigCabinet[]> {
  const normalized = normalizeStorageMapConfig(cabinets);
  await ensureSchema();
  const val = JSON.stringify(normalized);
  await sql`
    INSERT INTO storage_map_layout (key, value)
    VALUES ('cabinets', ${val})
    ON CONFLICT (key) DO UPDATE SET value = ${val}, updated_at = CURRENT_TIMESTAMP
  `;
  return normalized;
}

export async function getStorageMapData(): Promise<StorageCabinet[]> {
  await ensureSchema();
  const allEquipment = await getAllEquipment();
  const customConfig = await getStorageMapConfig();

  const cabinetsMap = new Map<string, { description?: string; shelvesMap: Map<string, Equipment[]> }>();

  // getStorageMapConfig already drops malformed entries; stay defensive anyway.
  if (customConfig && customConfig.length > 0) {
    for (const cab of customConfig) {
      if (!cab || typeof cab.name !== "string" || !cab.name || cabinetsMap.has(cab.name)) continue;
      const shelvesMap = new Map<string, Equipment[]>();
      for (const s of Array.isArray(cab.shelves) ? cab.shelves : []) {
        if (typeof s === "string" && s) shelvesMap.set(s, []);
      }
      cabinetsMap.set(cab.name, { description: cab.description, shelvesMap });
    }
  }
  if (cabinetsMap.size === 0) {
    const defaultCabinets = [
      "Cabinet 1 (Cameras & Video)",
      "Cabinet 2 (Lenses & Glass)",
      "Audio Rack",
      "Lighting & Grip Bay",
      "Cable & Accessories Bay",
    ];
    for (const c of defaultCabinets) {
      cabinetsMap.set(c, { shelvesMap: new Map([["Shelf A", []], ["Shelf B", []]]) });
    }
  }

  function resolveCabinetAndShelf(locRaw: string): { cabinet: string; shelf: string } {
    const loc = (locRaw || "General Storage").trim();

    // 1. Direct match with "Cabinet - Shelf" format
    if (loc.includes(" - ")) {
      const parts = loc.split(" - ");
      const cabName = parts[0].trim();
      const shelfName = parts.slice(1).join(" - ").trim();

      for (const existingCab of cabinetsMap.keys()) {
        if (existingCab.toLowerCase() === cabName.toLowerCase()) {
          return { cabinet: existingCab, shelf: shelfName || "Shelf A" };
        }
      }
      return { cabinet: cabName, shelf: shelfName || "Shelf A" };
    }

    // 2. Keyword matching for known defaults
    const lower = loc.toLowerCase();
    if (lower.includes("cabinet 1")) {
      const shelf = lower.includes("shelf b") ? "Shelf B" : lower.includes("shelf c") ? "Shelf C" : "Shelf A";
      return { cabinet: "Cabinet 1 (Cameras & Video)", shelf };
    }
    if (lower.includes("cabinet 2")) {
      const shelf = lower.includes("shelf b") ? "Shelf B" : lower.includes("shelf c") ? "Shelf C" : "Shelf A";
      return { cabinet: "Cabinet 2 (Lenses & Glass)", shelf };
    }
    if (lower.includes("lens") || lower.includes("locker")) {
      const shelf = lower.includes("shelf b") ? "Shelf B" : "Shelf A";
      return { cabinet: "Lens Locker", shelf };
    }
    if (lower.includes("audio") || lower.includes("mic") || lower.includes("sound")) {
      const shelf = lower.includes("wireless") ? "Wireless Audio" : lower.includes("cable") ? "Cables & Mixers" : "Microphones";
      return { cabinet: "Audio Rack", shelf };
    }
    if (lower.includes("tripod") || lower.includes("stand") || lower.includes("grip")) {
      return { cabinet: "Lighting & Grip Bay", shelf: "Tripods & Stands" };
    }
    if (lower.includes("cable") || lower.includes("box") || lower.includes("bin") || lower.includes("tub")) {
      return { cabinet: "Cable & Accessories Bay", shelf: "Tubs & Bins" };
    }

    // 3. Fallback
    const firstCab = cabinetsMap.keys().next().value || "Media Room Storage";
    return { cabinet: firstCab, shelf: "Main Shelf" };
  }

  for (const item of allEquipment) {
    const { cabinet, shelf } = resolveCabinetAndShelf(item.location);
    if (!cabinetsMap.has(cabinet)) {
      cabinetsMap.set(cabinet, { shelvesMap: new Map() });
    }
    const cab = cabinetsMap.get(cabinet)!;
    if (!cab.shelvesMap.has(shelf)) {
      cab.shelvesMap.set(shelf, []);
    }
    cab.shelvesMap.get(shelf)!.push(item);
  }

  const result: StorageCabinet[] = [];
  for (const [cabName, { shelvesMap, description }] of cabinetsMap.entries()) {
    const shelves: StorageShelf[] = [];
    let cabTotal = 0;
    let cabAvail = 0;
    let cabChecked = 0;
    let cabOther = 0;

    for (const [shelfName, items] of shelvesMap.entries()) {
      shelves.push({
        id: `${cabName}-${shelfName}`.toLowerCase().replace(/[^a-z0-9]/g, "-"),
        name: shelfName,
        items,
      });
      cabTotal += items.length;
      for (const i of items) {
        if (i.status === "Available") cabAvail++;
        else if (i.status === "Checked Out") cabChecked++;
        else cabOther++;
      }
    }

    result.push({
      id: cabName.toLowerCase().replace(/[^a-z0-9]/g, "-"),
      name: cabName,
      description,
      shelves,
      totalItems: cabTotal,
      availableCount: cabAvail,
      checkedOutCount: cabChecked,
      otherCount: cabOther,
    });
  }

  return result;
}




// ---------------------------------------------------------------------------
// AI assistant usage cap
// ---------------------------------------------------------------------------

export const DEFAULT_AI_CHAT_DAILY_LIMIT = 50;
export const DEFAULT_AI_CHAT_DAILY_LIMIT_VIEWER = 10;

/**
 * Questions one account may ask the AI assistant per UTC day.
 * AI_CHAT_DAILY_LIMIT applies to members and admins (default 50); AI_CHAT_DAILY_LIMIT_VIEWER
 * to viewers, i.e. anyone who signed in but has not been verified (default 10).
 * 0 turns the assistant off for that group; "unlimited" (or any negative number) removes the cap.
 */
export function getAiChatDailyLimit(role: Role | null | undefined): number {
  const isViewer = !role || role === "viewer";
  const raw = (isViewer ? process.env.AI_CHAT_DAILY_LIMIT_VIEWER : process.env.AI_CHAT_DAILY_LIMIT)?.trim();
  const fallback = isViewer ? DEFAULT_AI_CHAT_DAILY_LIMIT_VIEWER : DEFAULT_AI_CHAT_DAILY_LIMIT;
  if (!raw) return fallback;
  if (/^unlimited$/i.test(raw)) return Infinity;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return n < 0 ? Infinity : Math.floor(n);
}

export interface AiChatQuotaResult {
  allowed: boolean;
  limit: number;
  /** Questions used today, including this one when it was allowed. */
  used: number;
}

/**
 * Counts one assistant question against the account's daily allowance. The check and the
 * increment are a single statement, so parallel requests cannot slip past the limit.
 * If the usage table is missing (migration 0011 not applied) the question is allowed and the
 * problem is logged, rather than breaking the assistant.
 */
export async function consumeAiChatQuota(userId: number, role: Role | null | undefined): Promise<AiChatQuotaResult> {
  const limit = getAiChatDailyLimit(role);
  if (limit === Infinity) return { allowed: true, limit, used: 0 };
  if (limit <= 0) return { allowed: false, limit: 0, used: 0 };
  if (!Number.isInteger(userId) || userId <= 0) return { allowed: false, limit, used: 0 };
  await ensureSchema();
  try {
    const { rows } = await sql<{ count: number }>`
      INSERT INTO ai_chat_usage (user_id, day, count) VALUES (${userId}, date('now'), 1)
      ON CONFLICT(user_id, day) DO UPDATE SET count = count + 1, updated_at = datetime('now')
      WHERE ai_chat_usage.count < ${limit}
      RETURNING count
    `;
    if (rows[0]) return { allowed: true, limit, used: Number(rows[0].count) };
    return { allowed: false, limit, used: limit };
  } catch (err) {
    if (err instanceof Error && /no such table/i.test(err.message)) {
      console.error("[DB] ai_chat_usage is missing; apply migration 0011_ai_chat_usage.sql. The AI assistant is running without a daily cap.");
      return { allowed: true, limit, used: 0 };
    }
    throw err;
  }
}

/** Gives back a question that was counted but could not be answered (provider error). */
export async function refundAiChatQuota(userId: number): Promise<void> {
  if (!Number.isInteger(userId) || userId <= 0) return;
  try {
    await sql`UPDATE ai_chat_usage SET count = count - 1 WHERE user_id = ${userId} AND day = date('now') AND count > 0`;
  } catch {
    // Best effort.
  }
}
