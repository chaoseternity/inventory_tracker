/**
 * Resolving a scanned or typed code to an equipment item.
 *
 * Printed labels encode the serial number when the item has one, otherwise `EQ-<database id>`
 * (see PrintLabelModal / EquipmentGrid). Every place that turns a code back into an item must
 * therefore understand `EQ-<id>`, and must apply the same priority so the same code always
 * resolves to the same item:
 *
 *   1. serial number (exact, case-insensitive)
 *   2. `EQ-<id>` label
 *   3. name (exact, case-insensitive)
 *   4. bare number = database id (last, so a numeric serial or name always wins)
 *
 * No server-only imports: this module is used by client components too.
 */

const LABEL_RE = /^EQ-0*(\d{1,15})$/i;

/** `"EQ-12"` → 12. Returns null for anything that is not an `EQ-<id>` label. */
export function parseEquipmentLabelId(code: string | null | undefined): number | null {
  if (typeof code !== "string") return null;
  const m = LABEL_RE.exec(code.trim());
  if (!m) return null;
  const id = Number(m[1]);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** The code a label for this item carries (kept next to the parser so they cannot drift). */
export function equipmentLabelCode(item: { id: number; serial_number?: string | null }): string {
  const serial = item.serial_number?.trim();
  return serial ? serial : `EQ-${item.id}`;
}

/** A bare positive integer (`"42"`) → 42, else null. */
export function parseNumericEquipmentId(code: string | null | undefined): number | null {
  if (typeof code !== "string") return null;
  const clean = code.trim();
  if (!/^\d{1,15}$/.test(clean)) return null;
  const id = Number(clean);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** Finds the item a scanned/typed code refers to in an in-memory list (priority above). */
export function findEquipmentByCode<T extends { id: number; name: string; serial_number?: string | null }>(
  list: readonly T[],
  rawCode: string | null | undefined
): T | undefined {
  const code = typeof rawCode === "string" ? rawCode.trim().toLowerCase() : "";
  if (!code) return undefined;

  const bySerial = list.find((e) => !!e.serial_number && e.serial_number.trim().toLowerCase() === code);
  if (bySerial) return bySerial;

  const labelId = parseEquipmentLabelId(code);
  if (labelId !== null) {
    const byLabel = list.find((e) => e.id === labelId);
    if (byLabel) return byLabel;
  }

  const byName = list.find((e) => e.name.trim().toLowerCase() === code);
  if (byName) return byName;

  const numericId = parseNumericEquipmentId(code);
  if (numericId !== null) return list.find((e) => e.id === numericId);

  return undefined;
}
