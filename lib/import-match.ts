/**
 * Which existing item each spreadsheet row refers to.
 *
 * Used by BOTH the import dialog (preview counts, "missing" list) and the server
 * (batchUpsertEquipment), so what the dialog promises is what the import does.
 *
 * Rules, row by row in sheet order:
 *  - A row WITH a serial number refers to the item with that serial (case-insensitive), or
 *    to a new item when no item has it. The name is never used for such a row.
 *  - A row WITHOUT a serial number refers to an item with the same name (case-insensitive).
 *    Each item can be taken by only ONE such row: five "Tripod" rows refer to five different
 *    "Tripod" items (items without a serial first, then lowest id), and any rows left over
 *    become new items. They never all collapse onto the first "Tripod".
 *
 * No server-only imports: this module is used by client components too.
 */

export interface ImportMatchExisting {
  id: number;
  name: string;
  serial_number?: string | null;
}

export interface ImportMatchRow {
  name: string;
  serial_number?: string | null;
  /**
   * The import dialog's own pairing for a row without a serial, so that a sheet uploaded in
   * several chunks is paired exactly as previewed: an item id, or null for "new item".
   * Absent = decide here.
   */
  match_id?: number | null;
}

export interface ImportMatch {
  /** Matched item id, or null when the row will create a new item. */
  id: number | null;
  /** How the match was made. */
  by: "serial" | "name" | "new";
  /** For name matches: how many items share that name (>1 means the name alone is ambiguous). */
  sameNameCount: number;
}

const norm = (v: string | null | undefined) => (typeof v === "string" ? v.trim().toLowerCase() : "");

/**
 * Stateful matcher: feed it rows in sheet order. `register` adds an item created during the
 * import (already taken, so later same-name rows do not match it).
 */
export function createImportMatcher(existing: readonly ImportMatchExisting[]) {
  const byId = new Map<number, ImportMatchExisting>();
  const bySerial = new Map<string, number>();
  const byName = new Map<string, number[]>();
  /** Items already taken by a row of this import. */
  const taken = new Set<number>();

  const index = (item: ImportMatchExisting) => {
    byId.set(item.id, item);
    const serial = norm(item.serial_number);
    if (serial) bySerial.set(serial, item.id);
    const name = norm(item.name);
    if (name) {
      const list = byName.get(name) ?? [];
      list.push(item.id);
      byName.set(name, list);
    }
  };
  // Lowest id first, so "the first Tripod" is stable between the preview and the server.
  for (const item of [...existing].sort((a, b) => a.id - b.id)) index(item);

  function match(row: ImportMatchRow): ImportMatch {
    const serial = norm(row.serial_number);
    if (serial) {
      const id = bySerial.get(serial);
      if (id === undefined) return { id: null, by: "new", sameNameCount: 0 };
      taken.add(id);
      return { id, by: "serial", sameNameCount: 0 };
    }

    const name = norm(row.name);
    const sameName = name ? byName.get(name) ?? [] : [];
    if (row.match_id === null) return { id: null, by: "new", sameNameCount: sameName.length };
    const free = sameName.filter((id) => !taken.has(id));
    if (free.length === 0) return { id: null, by: "new", sameNameCount: sameName.length };

    // The dialog's own choice wins when it is still valid; otherwise items that have no serial
    // number come first (a row without a serial most likely describes one of those).
    let chosen: number | undefined;
    if (typeof row.match_id === "number" && free.includes(row.match_id)) {
      chosen = row.match_id;
    } else {
      chosen = free.find((id) => !norm(byId.get(id)?.serial_number)) ?? free[0];
    }
    taken.add(chosen);
    return { id: chosen, by: "name", sameNameCount: sameName.length };
  }

  /** Records an item created by this import; it is not available to later name matches. */
  function register(item: ImportMatchExisting): void {
    index(item);
    taken.add(item.id);
  }


  return { match, register };
}

/** Convenience: match every row of a sheet at once (used by the import dialog). */
export function matchImportRows(
  rows: readonly ImportMatchRow[],
  existing: readonly ImportMatchExisting[]
): ImportMatch[] {
  const matcher = createImportMatcher(existing);
  return rows.map((row) => matcher.match(row));
}
