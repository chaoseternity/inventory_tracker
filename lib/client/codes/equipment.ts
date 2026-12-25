/**
 * Equipment and member barcodes as searchable entries (lib/client/codes/search.ts).
 */
import type { CodeEntry } from "@/lib/client/codes/search";
import { equipmentLabelCode } from "@/lib/equipment-code";

type SearchableItem = { id: number; name: string; serial_number?: string | null; tags?: readonly string[] };

/**
 * One entry per item: found by its label code (the serial number, or "EQ-<id>" when it has
 * none), its name or a tag; the bare item number and "EQ-<id>" count only when typed exactly,
 * as they do when a code is looked up (lib/equipment-code.ts).
 */
export function equipmentEntries<T extends SearchableItem>(items: readonly T[], later?: (item: T) => boolean): CodeEntry<T>[] {
  return items.map((item) => ({
    item,
    code: equipmentLabelCode(item),
    name: item.name,
    keywords: item.tags ?? [],
    aliases: [`EQ-${item.id}`, String(item.id)],
    later: later?.(item) ?? false,
  }));
}

type SearchableCard = { nfc_value: string; member_name: string };

/** Member barcodes: found by the member's name or the barcode. */
export function memberEntries<T extends SearchableCard>(cards: readonly T[]): CodeEntry<T>[] {
  return cards.map((card) => ({ item: card, code: card.nfc_value, name: card.member_name }));
}
