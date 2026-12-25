/**
 * Tag management helpers: which items carry a tag, which can still be added, and how the
 * in-memory lists change after a call succeeds (so the screen updates without a reload).
 */
import type { Equipment, Tag } from "@/lib/types";

export function itemsForTag(equipment: readonly Equipment[], tagName: string): Equipment[] {
  return equipment.filter((item) => item.tags.includes(tagName));
}

export interface TagRow {
  tag: Tag;
  items: Equipment[];
}

/** Every tag with the items that carry it, filtered by tag name. */
export function tagRows(tags: readonly Tag[], equipment: readonly Equipment[], search = ""): TagRow[] {
  const q = search.trim().toLowerCase();
  return tags
    .filter((tag) => !q || tag.name.toLowerCase().includes(q))
    .map((tag) => ({ tag, items: itemsForTag(equipment, tag.name) }));
}

/** Items that do not carry the tag yet (the choices of "add equipment"). */
export function addableEquipment(equipment: readonly Equipment[], tagName: string): Equipment[] {
  return equipment.filter((item) => !item.tags.includes(tagName));
}

export function withTagAdded(tags: readonly Tag[], tag: Tag): Tag[] {
  const rest = tags.filter((existing) => existing.id !== tag.id);
  return [...rest, tag].sort((a, b) => a.name.localeCompare(b.name));
}

export function withTagRemoved(tags: readonly Tag[], tagId: number): Tag[] {
  return tags.filter((tag) => tag.id !== tagId);
}

export function withEquipmentTagged(equipment: readonly Equipment[], equipmentId: number, tagName: string): Equipment[] {
  return equipment.map((item) =>
    item.id === equipmentId && !item.tags.includes(tagName) ? { ...item, tags: [...item.tags, tagName] } : item
  );
}

export function withEquipmentUntagged(equipment: readonly Equipment[], equipmentId: number, tagName: string): Equipment[] {
  return equipment.map((item) =>
    item.id === equipmentId ? { ...item, tags: item.tags.filter((tag) => tag !== tagName) } : item
  );
}
