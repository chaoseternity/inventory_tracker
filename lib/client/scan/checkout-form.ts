/**
 * The short check-out form shown for a scanned item. The rules are the inventory page's
 * (lib/client/inventory/checkout.ts): one schema and one way of building the request, so the
 * two forms cannot drift apart. This file only adapts them to the scan page's simpler choice
 * of borrower: "myself", or a member an admin picked from the list.
 */
import {
  CHECKOUT_DEFAULTS,
  CheckoutFormSchema,
  buildCheckoutRequest,
  type CheckoutFormValues,
} from "@/lib/client/inventory/checkout";
import type { CheckOutInput } from "@/lib/client/scan/actions";

export const CheckOutFormSchema = CheckoutFormSchema;
export type CheckOutFormValues = CheckoutFormValues;
export const CHECK_OUT_DEFAULTS: CheckOutFormValues = CHECKOUT_DEFAULTS;

export interface BorrowerOption {
  id: number;
  name: string;
}

export function buildCheckOutInput(
  viewer: { id: number; name: string; isAdmin: boolean },
  /** The member an admin picked; null means "myself". Ignored for non-admins. */
  borrower: BorrowerOption | null,
  values: CheckOutFormValues
): CheckOutInput {
  return buildCheckoutRequest(
    viewer,
    borrower ? { kind: "member", id: borrower.id, name: borrower.name } : { kind: "self" },
    values
  );
}

/** Options for the "Checked out by" list: the admin first, then everyone else by name, no duplicates. */
export function borrowerOptions(viewer: BorrowerOption, directory: readonly BorrowerOption[]): BorrowerOption[] {
  const others = directory
    .filter((u) => u.id !== viewer.id && !!u.name)
    .sort((a, b) => a.name.localeCompare(b.name));
  return [{ id: viewer.id, name: viewer.name || "Me" }, ...others];
}
