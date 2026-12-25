/**
 * Rules of the add / edit item form, kept out of the markup: what each field accepts, which
 * statuses go with which condition, and what is sent to the server.
 *
 * Same rules as the previous AddEquipmentModal / EquipmentModal: condition and status move
 * together (Missing ⇄ Unavailable (Missing), Retired ⇄ Unavailable (Retired), Broken ⇒
 * Broken or In Repairs), and "Checked Out" / "In Event" are never chosen by hand because they
 * come from loans and events.
 */
import { z } from "zod";
import type { Condition, Equipment, EquipmentDetail, EquipmentStatus, Role } from "@/lib/types";

export const CONDITION_OPTIONS: Condition[] = ["Working", "Impaired", "Broken", "Missing", "Retired"];

export const MANUAL_STATUSES = [
  "Available",
  "Unavailable (In Repairs)",
  "Unavailable (Broken)",
  "Unavailable (Missing)",
  "Unavailable (Retired)",
] as const;
export type ManualStatus = (typeof MANUAL_STATUSES)[number];

/** Set by a loan or an event, never by an admin. */
export const DERIVED_STATUSES: ReadonlySet<EquipmentStatus> = new Set<EquipmentStatus>([
  "Checked Out",
  "In Event",
  "In Event (Rehearsal)",
]);

export function isDerivedStatus(status: EquipmentStatus | string | null | undefined): boolean {
  return !!status && DERIVED_STATUSES.has(status as EquipmentStatus);
}

/** The rooms offered before the shelf diagram existed; still valid home locations. */
export const ROOM_LOCATIONS = ["Media Room", "Showroom", "Control Room"];

export const TAG_NAME_MAX = 50;

/** Why a tag name would be refused, or null when it is fine (mirrors the server's rule). */
export function tagNameProblem(raw: string): string | null {
  const name = raw.normalize("NFC").replace(/\s+/g, " ").trim();
  if (!name) return "Tag name cannot be empty.";
  if (name.length > TAG_NAME_MAX) return `Tag name cannot exceed ${TAG_NAME_MAX} characters.`;
  if (name.includes(",")) return "Tag name cannot contain a comma.";
  return null;
}

const tagsField = z
  .array(z.string().trim().min(1).max(TAG_NAME_MAX))
  .min(1, "Choose at least one tag")
  .max(20, "An item can have at most 20 tags")
  .refine((tags) => tags.every((tag) => !tag.includes(",")), "Tag names cannot contain a comma");

export const EquipmentFormSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(200, "Name cannot exceed 200 characters"),
  tags: tagsField,
  description: z.string().trim().max(2000, "Description cannot exceed 2,000 characters"),
  serial_number: z.string().trim().max(100, "Label code cannot exceed 100 characters"),
  condition: z.enum(["Working", "Impaired", "Broken", "Missing", "Retired"]),
  location: z.string().trim().min(1, "Choose where this item is kept").max(200, "Location cannot exceed 200 characters"),
  status: z.enum([
    "Available",
    "Checked Out",
    "In Event",
    "In Event (Rehearsal)",
    "Unavailable (In Repairs)",
    "Unavailable (Broken)",
    "Unavailable (Missing)",
    "Unavailable (Retired)",
  ]),
});
export type EquipmentFormValues = z.infer<typeof EquipmentFormSchema>;

export const DescriptionFormSchema = z.object({
  description: z.string().trim().max(2000, "Description cannot exceed 2,000 characters"),
});
export type DescriptionFormValues = z.infer<typeof DescriptionFormSchema>;

export const NEW_EQUIPMENT_DEFAULTS: EquipmentFormValues = {
  name: "",
  tags: [],
  description: "",
  serial_number: "",
  condition: "Working",
  location: "",
  status: "Available",
};

/**
 * Label codes of the items most like the one being described: those sharing one of its tags
 * and those whose name starts with the same word. A new label most likely continues the
 * numbered series these use (lib/client/codes/series.ts picks it).
 */
export function codesOfSimilarItems(
  items: readonly Pick<Equipment, "name" | "tags" | "serial_number">[],
  like: { name: string; tags: readonly string[] }
): string[] {
  const tags = new Set(like.tags.map((tag) => tag.trim().toLowerCase()).filter(Boolean));
  const firstWord = like.name.trim().toLowerCase().split(/[\s\-_/]+/)[0] ?? "";
  const codes: string[] = [];
  for (const item of items) {
    const code = item.serial_number?.trim();
    if (!code) continue;
    const sharesTag = item.tags.some((tag) => tags.has(tag.trim().toLowerCase()));
    const sharesWord = firstWord.length >= 2 && item.name.trim().toLowerCase().split(/[\s\-_/]+/)[0] === firstWord;
    if (sharesTag || sharesWord) codes.push(code);
  }
  return codes;
}

export function formValuesFromEquipment(
  item: Pick<EquipmentDetail, "name" | "tags" | "description" | "serial_number" | "condition" | "location" | "status">
): EquipmentFormValues {
  return {
    name: item.name,
    tags: item.tags,
    description: item.description ?? "",
    serial_number: item.serial_number ?? "",
    condition: item.condition,
    location: item.location,
    status: item.status,
  };
}

/** The statuses an admin may pick for a condition. */
export function statusOptionsFor(condition: Condition): ManualStatus[] {
  if (condition === "Missing") return ["Unavailable (Missing)"];
  if (condition === "Retired") return ["Unavailable (Retired)"];
  if (condition === "Broken") return ["Unavailable (Broken)", "Unavailable (In Repairs)"];
  if (condition === "Impaired") return ["Available", "Unavailable (In Repairs)", "Unavailable (Missing)"];
  return ["Available", "Unavailable (Missing)"];
}

/** Missing and Retired leave only one possible status, so the status field is locked. */
export function statusLockedByCondition(condition: Condition): boolean {
  return condition === "Missing" || condition === "Retired";
}

/** The status that goes with a newly chosen condition. Derived statuses are left alone. */
export function statusAfterConditionChange(condition: Condition, status: EquipmentStatus): EquipmentStatus {
  if (isDerivedStatus(status)) return status;
  if (condition === "Missing") return "Unavailable (Missing)";
  if (condition === "Retired") return "Unavailable (Retired)";
  if (condition === "Broken") return status === "Unavailable (In Repairs)" ? status : "Unavailable (Broken)";
  if (
    status === "Unavailable (Broken)" ||
    status === "Unavailable (Missing)" ||
    status === "Unavailable (Retired)"
  ) {
    return "Available";
  }
  if (status === "Unavailable (In Repairs)" && condition === "Working") return "Available";
  return status;
}

/** The condition that goes with a newly chosen status. */
export function conditionAfterStatusChange(status: EquipmentStatus, condition: Condition): Condition {
  if (status === "Unavailable (Missing)") return "Missing";
  if (status === "Unavailable (Retired)") return "Retired";
  if (condition === "Missing" || condition === "Retired") return "Working";
  return condition;
}

/** Body of `POST /api/equipment`. */
export function toCreatePayload(values: EquipmentFormValues) {
  return { ...values };
}

/**
 * Body of `PUT /api/equipment/:id` for an admin. A status that comes from a loan or an event
 * is not sent back, so saving other fields never tries to overwrite it.
 */
export function toUpdatePayload(values: EquipmentFormValues): Partial<EquipmentFormValues> {
  const payload: Partial<EquipmentFormValues> = { ...values };
  if (isDerivedStatus(payload.status)) delete payload.status;
  return payload;
}

export type EditScope = "all" | "description" | "none";

/** Admins edit everything, verified members only the description, viewers nothing. */
export function editScopeFor(role: Role): EditScope {
  if (role === "admin" || role === "developer") return "all";
  if (role === "verified") return "description";
  return "none";
}
