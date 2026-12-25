import { auth } from "@/lib/auth";
import { getAllSOPDocuments, getAllEquipment, getAllEvents, consumeAiChatQuota, refundAiChatQuota } from "@/lib/db";
import { askSOPAssistant } from "@/lib/gemini";
import { NextRequest, NextResponse } from "next/server";
import { ChatRequestSchema } from "./schema";

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = ChatRequestSchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]?.message || "Invalid request. Please provide a question.";
    return NextResponse.json({ error: issue }, { status: 400 });
  }

  // Every question costs the club model quota, and anyone who can sign in can reach this
  // endpoint, so each account has a daily allowance (see getAiChatDailyLimit).
  const userId = Number(session.user.id);
  let quota: Awaited<ReturnType<typeof consumeAiChatQuota>>;
  try {
    quota = await consumeAiChatQuota(userId, session.user.role);
  } catch (err) {
    console.error("SOP Chat quota check failed:", err);
    return NextResponse.json(
      { error: "The SOP assistant could not answer right now. Please try again in a moment." },
      { status: 503 }
    );
  }
  if (!quota.allowed) {
    return NextResponse.json(
      {
        error:
          quota.limit <= 0
            ? "The SOP assistant is not available for your account."
            : `You have reached today's limit of ${quota.limit} questions for the SOP assistant. It resets at midnight UTC.`,
        limit: quota.limit,
      },
      { status: 429 }
    );
  }

  try {
    const rawQuestion = (parsed.data.question || parsed.data.message || "").trim();
    const image = parsed.data.image;
    const question = rawQuestion || (image ? "Please inspect this image and provide relevant equipment, operational, or SOP guidance." : "");
    const history = parsed.data.history || [];

    // Fetch SOP documents, live equipment inventory, and events in parallel
    const [sopDocuments, equipmentList, events] = await Promise.all([
      getAllSOPDocuments().catch(() => []),
      getAllEquipment().catch(() => []),
      getAllEvents().catch(() => []),
    ]);

    const result = await askSOPAssistant({
      question,
      image,
      history,
      sopDocuments,
      equipmentList,
      events,
    });

    return NextResponse.json({
      reply: result.answer,
      answer: result.answer,
      citations: result.citations || [],
      modelUsed: result.modelUsed,
    });
  } catch (err: unknown) {
    // Model/provider errors can contain upstream details — log them, return a generic message.
    console.error("SOP Chat API Error:", err);
    // The question was not answered, so it does not count against the daily allowance.
    await refundAiChatQuota(userId);
    if (err instanceof Error && /GEMINI_API_KEY/.test(err.message)) {
      return NextResponse.json({ error: "The SOP assistant is not configured on this server." }, { status: 503 });
    }
    return NextResponse.json(
      { error: "The SOP assistant could not answer right now. Please try again in a moment." },
      { status: 502 }
    );
  }
}

