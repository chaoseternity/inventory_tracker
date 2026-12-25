/**
 * Registering a member barcode at the station: what the form accepts and what is sent.
 * A barcode may be linked to an account, so loans made with it show up on that member's
 * profile and get reminders. A member may link only their own account; an admin may link
 * anyone (the server enforces both, see app/api/nfc/card).
 */
import { z } from "zod";

import type { RegisterInput } from "@/lib/client/kiosk/use-station";

export const RegisterFormSchema = z.object({
  nfc_value: z.string().trim().min(1, "Scan or type the barcode").max(100, "A barcode cannot exceed 100 characters"),
  member_name: z.string().trim().min(1, "Enter the member's name").max(100, "A name cannot exceed 100 characters"),
  notes: z.string().trim().max(500, "Notes cannot exceed 500 characters"),
});
export type RegisterFormValues = z.infer<typeof RegisterFormSchema>;

/** "none" = not linked to any account. */
export const NO_LINK = "none";

export interface LinkOption {
  value: string;
  label: string;
}

/** Accounts an admin can link the barcode to: nobody first, then members by name. */
export function linkOptions(directory: readonly { id: number; name: string; email?: string }[]): LinkOption[] {
  const members = [...directory]
    .filter((u) => !!u.name)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((u) => ({ value: String(u.id), label: u.email ? `${u.name} (${u.email})` : u.name }));
  return [{ value: NO_LINK, label: "No account (guest or shared barcode)" }, ...members];
}

export function buildRegisterInput(values: RegisterFormValues, link: string): RegisterInput {
  const linkUserId = link === NO_LINK ? undefined : Number(link);
  return {
    nfcValue: values.nfc_value.trim(),
    memberName: values.member_name.trim(),
    notes: values.notes.trim() || undefined,
    ...(linkUserId !== undefined && Number.isInteger(linkUserId) && linkUserId > 0 ? { linkUserId } : {}),
  };
}
