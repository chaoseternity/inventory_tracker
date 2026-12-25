/**
 * The check-out form: what it accepts and what is sent. An admin may check out for another
 * member; the member is chosen from the directory and sent by account id, because names are
 * not unique. If only a name is known and several members share it, the server asks which one
 * (see `ambiguousNameCandidates` in ./api) and the form sends the chosen account id.
 */
import { z } from "zod";
import type { CheckoutRequest } from "@/lib/client/inventory/api";

export const CheckoutFormSchema = z.object({
  notes: z.string().trim().min(1, "Say what it is for").max(500, "Purpose cannot exceed 500 characters"),
  /** A calendar date from the date field ("YYYY-MM-DD"), or empty for no due date. */
  expected_return_at: z
    .string()
    .refine((value) => !value || (/^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value))), "Enter a valid date"),
  checkout_location: z.string().trim().max(200, "Location cannot exceed 200 characters"),
});
export type CheckoutFormValues = z.infer<typeof CheckoutFormSchema>;

export const CHECKOUT_DEFAULTS: CheckoutFormValues = { notes: "", expected_return_at: "", checkout_location: "" };

export interface CheckoutViewer {
  id: number;
  name: string;
  email?: string;
  isAdmin: boolean;
}

/** Who the loan is for, as chosen in the form. */
export type Borrower =
  | { kind: "self" }
  /** A member picked from the directory (or from the server's list of same-named members). */
  | { kind: "member"; id: number; name: string }
  /** A name typed by hand because the directory could not be loaded. */
  | { kind: "name"; name: string };

/** The name the server records when a member checks out for themselves. */
export function ownName(viewer: Pick<CheckoutViewer, "name" | "email">): string {
  return viewer.name.trim() || viewer.email?.trim() || "Member";
}

/** Why the chosen borrower cannot be sent, or null. */
export function borrowerProblem(borrower: Borrower): string | null {
  if (borrower.kind === "name" && !borrower.name.trim()) return "Enter the member's name";
  return null;
}

export function buildCheckoutRequest(
  viewer: CheckoutViewer,
  borrower: Borrower,
  values: CheckoutFormValues
): CheckoutRequest {
  const request: CheckoutRequest = { checked_out_by_name: ownName(viewer), notes: values.notes.trim() };
  // Only admins may check out for someone else; for everyone else the server uses the session.
  if (viewer.isAdmin) {
    if (borrower.kind === "name") {
      request.checked_out_by_name = borrower.name.trim();
    } else {
      // Always by account id for an admin (their own included), so the loan cannot land on a
      // namesake or be recorded as a guest's.
      request.checked_out_by_id = borrower.kind === "member" ? borrower.id : viewer.id;
      if (borrower.kind === "member") request.checked_out_by_name = borrower.name.trim() || request.checked_out_by_name;
    }
  }
  if (values.expected_return_at) request.expected_return_at = values.expected_return_at;
  if (values.checkout_location.trim()) request.checkout_location = values.checkout_location.trim();
  return request;
}
