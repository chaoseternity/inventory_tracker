/**
 * Every server call the inventory and tag screens make, in one place. Request and response
 * shapes follow the route handlers under app/api/equipment, app/api/handover and app/api/tags.
 */
import { api, ApiError } from "@/lib/client/api";
import type { Checkout, Equipment, EquipmentDetail, HandoverCode, Tag } from "@/lib/types";
import type { EquipmentFormValues } from "@/lib/client/inventory/equipment-form";

export const EQUIPMENT_KEY = "/api/equipment";
export const TAGS_KEY = "/api/tags";
export const USERS_KEY = "/api/users";
export const equipmentKey = (id: number) => `/api/equipment/${id}`;

export function createEquipment(values: EquipmentFormValues): Promise<Equipment> {
  return api<Equipment>(EQUIPMENT_KEY, { method: "POST", json: values });
}

export function updateEquipment(id: number, changes: Partial<EquipmentFormValues>): Promise<EquipmentDetail> {
  return api<EquipmentDetail>(equipmentKey(id), { method: "PUT", json: changes });
}

export interface DeleteEquipmentResult {
  success: boolean;
  /** True when the item had history, so the server retired it instead of deleting it. */
  retired: boolean;
  message?: string;
}

export function deleteEquipment(id: number): Promise<DeleteEquipmentResult> {
  return api<DeleteEquipmentResult>(equipmentKey(id), { method: "DELETE" });
}

export interface CheckoutRequest {
  checked_out_by_name: string;
  /** Admins only: the account the loan is for (names are not unique). */
  checked_out_by_id?: number;
  /** A calendar date, "YYYY-MM-DD". */
  expected_return_at?: string;
  notes: string;
  checkout_location?: string;
}

export function checkOutEquipment(id: number, request: CheckoutRequest): Promise<Checkout> {
  const body: CheckoutRequest = {
    checked_out_by_name: request.checked_out_by_name,
    notes: request.notes,
  };
  if (request.checked_out_by_id !== undefined) body.checked_out_by_id = request.checked_out_by_id;
  if (request.expected_return_at) body.expected_return_at = request.expected_return_at;
  if (request.checkout_location?.trim()) body.checkout_location = request.checkout_location.trim();
  return api<Checkout>(`${equipmentKey(id)}/checkout`, { method: "POST", json: body });
}

export interface NameCandidate {
  id: number;
  name: string;
  email?: string;
}

/**
 * When an admin checks out for a name that several members share, the server answers 409 with
 * the members to choose from. Returns them, or null for any other error.
 */
export function ambiguousNameCandidates(error: unknown): NameCandidate[] | null {
  if (!(error instanceof ApiError) || error.status !== 409 || error.body.ambiguous_name !== true) return null;
  const raw = error.body.candidates;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const { id, name, email } = entry as Record<string, unknown>;
    if (typeof id !== "number" || typeof name !== "string") return [];
    return [{ id, name, email: typeof email === "string" ? email : undefined }];
  });
}

export function returnEquipment(id: number): Promise<Checkout> {
  return api<Checkout>(`${equipmentKey(id)}/return`, { method: "POST" });
}

/** Makes a new 15-minute handover code for the item's current loan; any earlier code stops working. */
export function createHandover(equipmentId: number): Promise<HandoverCode> {
  return api<HandoverCode>(`${equipmentKey(equipmentId)}/handover`, { method: "POST" });
}

export function getHandover(code: string, signal?: AbortSignal): Promise<HandoverCode> {
  return api<HandoverCode>(`/api/handover/${encodeURIComponent(code)}`, { signal, headers: { "Cache-Control": "no-store" } });
}

export function createTag(name: string): Promise<Tag> {
  return api<Tag>(TAGS_KEY, { method: "POST", json: { name } });
}

export function deleteTag(id: number): Promise<{ success: boolean }> {
  return api(`${TAGS_KEY}/${id}`, { method: "DELETE" });
}

export function addTagToEquipment(tagId: number, equipmentId: number): Promise<{ success: boolean }> {
  return api(`${TAGS_KEY}/${tagId}/equipment`, { method: "POST", json: { equipmentId } });
}

export function removeTagFromEquipment(tagId: number, equipmentId: number): Promise<{ success: boolean }> {
  return api(`${TAGS_KEY}/${tagId}/equipment/${equipmentId}`, { method: "DELETE" });
}

export interface ReminderRunResult {
  totalChecked: number;
  sent: number;
  skipped: number;
  errors: number;
}

const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);

/** Checks every open loan and emails the borrowers whose return is due (admins only). */
export async function sendReturnReminders(): Promise<ReminderRunResult> {
  const data = await api<Record<string, unknown>>("/api/cron/reminders", { method: "POST" });
  return {
    totalChecked: count(data?.totalChecked),
    sent: count(data?.sent),
    skipped: count(data?.skipped),
    errors: count(data?.errors),
  };
}
