import { auth } from "@/lib/auth";
import { createCheckout, getEquipmentById, getUserByEmail, getUserById, getUsersByName } from "@/lib/db";
import { NextRequest, NextResponse } from "next/server";
import { toErrorResponse, validationErrorResponse } from "@/lib/api-errors";
import { isAdminRole } from "@/lib/utils";
import { z } from "zod";

const CheckoutSchema = z.object({
  checked_out_by_name: z.string().trim().min(1).max(100),
  /** Admin only: the account the loan is for. Unambiguous, unlike a name (names are not unique). */
  checked_out_by_id: z.number().int().positive().optional(),
  expected_return_at: z
    .string()
    .max(100)
    .optional()
    .refine((v) => !v || !isNaN(Date.parse(v)), { message: "Invalid date format" }),
  notes: z.string().trim().min(1).max(500),
  checkout_location: z.string().trim().max(200).optional(),
});

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (session.user.role === "viewer") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;
  const eqId = Number(id);
  if (!Number.isInteger(eqId) || eqId <= 0) {
    return NextResponse.json({ error: "Invalid equipment ID" }, { status: 400 });
  }

  const equipment = await getEquipmentById(eqId);
  if (!equipment) return NextResponse.json({ error: "Not found" }, { status: 404 });

  if (equipment.status?.toLowerCase() !== "available") {
    return NextResponse.json(
      { error: `Equipment is not available (current status: ${equipment.status})` },
      { status: 409 }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = CheckoutSchema.safeParse(body);
  if (!parsed.success) {
    return validationErrorResponse(parsed.error);
  }

  try {
    const dbUser = session.user.email ? await getUserByEmail(session.user.email) : null;
    const isAdmin = isAdminRole(session.user.role) || isAdminRole(dbUser?.role);
    let finalCheckedOutByName =
      isAdmin && parsed.data.checked_out_by_name?.trim()
        ? parsed.data.checked_out_by_name.trim()
        : session.user.name || dbUser?.name || "Member";

    // Whose loan is it? The loan must end up on the right account: that account's profile
    // shows it, only that account can return it, and it receives the reminders.
    let targetUserId: number | null = dbUser?.id ?? null;
    if (isAdmin && parsed.data.checked_out_by_id !== undefined) {
      // Explicit account chosen by the admin.
      const selectedUser = await getUserById(parsed.data.checked_out_by_id);
      if (!selectedUser) {
        return NextResponse.json({ error: "The selected member was not found." }, { status: 404 });
      }
      targetUserId = selectedUser.id;
      finalCheckedOutByName = selectedUser.name;
    } else if (isAdmin && finalCheckedOutByName && finalCheckedOutByName !== (session.user.name || dbUser?.name)) {
      // Only a name was given. One account with that name: the loan is theirs. Several: refuse
      // rather than pick one. None: a guest name, recorded as written and NOT filed under the
      // admin's own account (it used to be, which put strangers' loans on the admin's profile).
      const matches = await getUsersByName(finalCheckedOutByName);
      if (matches.length > 1) {
        return NextResponse.json(
          {
            error: `${matches.length} members are named "${finalCheckedOutByName}". Choose the member from the list so the loan goes to the right account.`,
            ambiguous_name: true,
            candidates: matches.map((u) => ({ id: u.id, name: u.name, email: u.email })),
          },
          { status: 409 }
        );
      }
      targetUserId = matches.length === 1 ? matches[0].id : null;
    }

    const checkout = await createCheckout({
      equipment_id: Number(id),
      checked_out_by: targetUserId,
      checked_out_by_name: finalCheckedOutByName,
      expected_return_at: parsed.data.expected_return_at,
      notes: parsed.data.notes,
      checkout_location: parsed.data.checkout_location,
    });
    return NextResponse.json(checkout, { status: 201 });
  } catch (err: unknown) {
    // "not available" / "already checked out" → 409, "Equipment not found." → 404.
    return toErrorResponse(err, "Checkout failed");
  }
}
