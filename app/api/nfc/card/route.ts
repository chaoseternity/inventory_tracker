import { auth } from "@/lib/auth";
import { createNfcCard, getNfcCardByValue, updateNfcCard } from "@/lib/db";
import { isAdminRole } from "@/lib/utils";
import { NextRequest, NextResponse } from "next/server";
import { validationErrorResponse } from "@/lib/api-errors";
import { z } from "zod";
import { nfcErrorResponse } from "../errors";

const CreateCardSchema = z.object({
  nfc_value: z.string().trim().min(1).max(100),
  member_name: z.string().trim().min(1).max(100),
  notes: z.string().trim().max(500).optional(),
  /**
   * Account the barcode belongs to. Loans made with a linked barcode appear on that member's
   * profile, can be returned from their account and get overdue reminders by email.
   */
  user_id: z.number().int().positive().optional(),
});

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (session.user.role === "viewer") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = CreateCardSchema.safeParse(body);
  if (!parsed.success) {
    return validationErrorResponse(parsed.error);
  }

  // Linking a barcode decides whose name loans are recorded under, so only an admin may link
  // it to someone else's account; a member may link a barcode to their own.
  const linkUserId = parsed.data.user_id;
  if (linkUserId !== undefined && !isAdminRole(session.user.role) && String(linkUserId) !== String(session.user.id)) {
    return NextResponse.json(
      { error: "Forbidden: only an admin can link a barcode to another member's account." },
      { status: 403 }
    );
  }

  try {
    // Idempotent (e.g. an offline registration replayed after an earlier delivery
    // succeeded): the same card already registered to the same member is a success.
    const existing = await getNfcCardByValue(parsed.data.nfc_value);
    if (
      existing &&
      existing.member_name.trim().toLowerCase() === parsed.data.member_name.trim().toLowerCase()
    ) {
      // A replay that carries the account link fills it in if the card has none yet.
      if (linkUserId !== undefined && existing.user_id == null) {
        const linked = await updateNfcCard(existing.id, { user_id: linkUserId });
        return NextResponse.json({ success: true, card: linked ?? existing, already_applied: 1 });
      }
      return NextResponse.json({ success: true, card: existing, already_applied: 1 });
    }

    const card = await createNfcCard({
      nfc_value: parsed.data.nfc_value,
      member_name: parsed.data.member_name,
      notes: parsed.data.notes,
      user_id: linkUserId,
    });
    return NextResponse.json({ success: true, card }, { status: 201 });
  } catch (err: unknown) {
    return nfcErrorResponse(err, "Failed to register NFC card");
  }
}
