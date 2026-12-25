/**
 * Turning what a scanner, camera or keyboard produced into the identifier sent to
 * POST /api/audit/scan. Moved from the previous audit screen, with one addition: printed
 * `EQ-<id>` labels are passed through untouched, because the server resolves them itself
 * (serial, then `EQ-<id>`, then name, then a bare database id — see lib/equipment-code.ts).
 */
import { parseEquipmentLabelId } from "@/lib/equipment-code";

/** The few catalogue fields needed to recognise a code on the client. */
export interface CatalogueEntry {
  id: number;
  name: string;
  serial_number: string | null;
}

export function extractIdentifier(rawCode: string, catalogue: readonly CatalogueEntry[]): string {
  const code = rawCode.trim();
  if (!code) return "";
  const lowerCode = code.toLowerCase();

  // 1. Serial number.
  const bySerial = catalogue.find((e) => e.serial_number && e.serial_number.toLowerCase() === lowerCode);
  if (bySerial) return bySerial.serial_number || String(bySerial.id);

  // 2. Printed label for an item without a serial: the server understands it as it is.
  if (parseEquipmentLabelId(code) !== null) return code;

  // 3. Exact name.
  const byName = catalogue.find((e) => e.name.toLowerCase() === lowerCode);
  if (byName) return byName.serial_number || String(byName.id);

  // 4. A bare database id.
  if (/^\d+$/.test(code)) return code;

  // 5. A QR code that holds a link: take the id or serial out of the query string or the path.
  try {
    if (code.startsWith("http://") || code.startsWith("https://")) {
      const url = new URL(code);
      const urlId = url.searchParams.get("id");
      if (urlId) return urlId;
      const urlEq = url.searchParams.get("eq") || url.searchParams.get("serial");
      if (urlEq) return urlEq;

      const segments = url.pathname.split("/").filter(Boolean);
      const last = segments[segments.length - 1];
      if (
        last &&
        (/^\d+$/.test(last) ||
          parseEquipmentLabelId(last) !== null ||
          catalogue.some((e) => e.serial_number?.toLowerCase() === last.toLowerCase()))
      ) {
        return last;
      }
    }
  } catch {
    // Not a usable link: fall through and send the code as it was read.
  }

  return code;
}
