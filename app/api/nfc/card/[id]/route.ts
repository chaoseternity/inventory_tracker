import { auth } from "@/lib/auth";
import { deleteNfcCard, updateNfcCard } from "@/lib/db";
import { NextRequest, NextResponse } from "next/server";
import { validationErrorResponse } from "@/lib/api-errors";
import { isAdminRole } from "@/lib/utils";
import { z } from "zod";
import { nfcErrorResponse } from "../../errors";

/**
 * Admin maintenance of a member barcode. Until this route existed a barcode could only ever
 * be created: a typo in the name, a member who left or a lost card could not be corrected.
 *
 *   PATCH  { member_name?, notes?, user_id? }   user_id: null unlinks the account
 *   DELETE                                      refused while the barcode still holds equipment
 */
const UpdateCardSchema = z
  .object({
    member_name: z.string().trim().min(1).max(100).optional(),
    notes: z.string().trim().max(500).nullable().optional(),
    user_id: z.number().int().positive().nullable().optional(),
  })
  .refine((v) => v.member_name !== undefined || v.notes !== undefined || v.user_id !== undefined, {
    message: "Nothing to update: send member_name, notes or user_id",
  });

async function requireAdminAndId(params: Promise<{ id: string }>) {
  const session = await auth();
  if (!session) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  if (!isAdminRole(session.user.role)) {
    return { error: NextResponse.json({ error: "Forbidden. Admin role required." }, { status: 403 }) };
  }
  const { id } = await params;
  const cardId = Number(id);
  if (!Number.isInteger(cardId) || cardId <= 0) {
    return { error: NextResponse.json({ error: "Invalid NFC card ID" }, { status: 400 }) };
  }
  return { cardId };
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireAdminAndId(params);
  if (gate.error) return gate.error;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = UpdateCardSchema.safeParse(body);
  if (!parsed.success) return validationErrorResponse(parsed.error);

  try {
    const card = await updateNfcCard(gate.cardId, parsed.data);
    if (!card) return NextResponse.json({ error: "Member barcode not found." }, { status: 404 });
    return NextResponse.json({ success: true, card });
  } catch (err: unknown) {
    return nfcErrorResponse(err, "Failed to update NFC card");
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireAdminAndId(params);
  if (gate.error) return gate.error;

  try {
    const result = await deleteNfcCard(gate.cardId);
    if (!result.success) {
      const status = /not found/i.test(result.error ?? "") ? 404 : 409;
      return NextResponse.json({ error: result.error ?? "Failed to delete NFC card" }, { status });
    }
    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    return nfcErrorResponse(err, "Failed to delete NFC card");
  }
}
