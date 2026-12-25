/**
 * Logic behind the workspace SOP assistant (lib/client/sops/chat.ts, speech.ts, chat-image.ts):
 * how the thread changes, what is sent to POST /api/sop/chat, how answers, the daily allowance
 * and saved conversations are read, and the wording for voice input.
 */
import { ApiError } from "@/lib/client/api";
import {
  allowanceFromError,
  buildChatRequest,
  buildHistoryPayload,
  CHAT_STORAGE_KEY,
  chatReducer,
  countMessages,
  IMAGE_ONLY_QUESTION,
  initialChatState,
  isLocalOnlyMessage,
  loadChat,
  MAX_HISTORY_MESSAGES,
  MAX_MESSAGE_CHARS,
  prepareQuestion,
  readChatReply,
  restoreChat,
  saveChat,
  serializeChat,
  SUGGESTED_QUESTIONS,
  type ChatMessage,
  type ChatState,
} from "@/lib/client/sops/chat";
import { fitWithin, imageFromClipboard, isImageFile } from "@/lib/client/sops/chat-image";
import { appendFinal, mergeTranscript, speakableText, voiceErrorMessage } from "@/lib/client/sops/speech";

const user = (id: string, content: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({ id, role: "user", content, ...extra });
const bot = (id: string, content: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({ id, role: "assistant", content, ...extra });

describe("chatReducer", () => {
  const typed: ChatState = { ...initialChatState, hydrated: true, draft: "Where are the mics?", image: { dataUrl: "data:image/jpeg;base64,AA", name: "a.jpg" } };

  it("hydrates once with the saved thread", () => {
    const next = chatReducer(initialChatState, { type: "hydrate", messages: [user("u1", "hi")] });
    expect(next.hydrated).toBe(true);
    expect(next.messages).toHaveLength(1);
  });

  it("submitting adds the question, empties the box and waits", () => {
    const next = chatReducer(typed, { type: "submit", message: user("u1", "Where are the mics?") });
    expect(next.messages.map((m) => m.id)).toEqual(["u1"]);
    expect(next.draft).toBe("");
    expect(next.image).toBeNull();
    expect(next.pending).toBe(true);
  });

  it("an answer or a failure ends the wait and joins the thread", () => {
    const waiting = chatReducer(typed, { type: "submit", message: user("u1", "q") });
    const answered = chatReducer(waiting, { type: "answered", message: bot("a1", "In Cabinet C.") });
    expect(answered.pending).toBe(false);
    expect(answered.messages.map((m) => m.id)).toEqual(["u1", "a1"]);
    const failed = chatReducer(waiting, { type: "failed", message: bot("error-1", "The SOP assistant is not configured on this server.", { isError: true }) });
    expect(failed.pending).toBe(false);
    expect(failed.messages[1].isError).toBe(true);
  });

  it("a refused question (allowance used up) goes back into the box and leaves the thread", () => {
    const waiting = chatReducer(typed, { type: "submit", message: user("u1", "Where are the mics?", { image: "data:image/jpeg;base64,AA" }) });
    const notice = { message: "You have used today's AI assistant allowance (20 questions). It resets tomorrow.", limit: 20, off: false };
    const next = chatReducer(waiting, { type: "blocked", messageId: "u1", notice });
    expect(next.messages).toEqual([]);
    expect(next.draft).toBe("Where are the mics?");
    expect(next.image?.dataUrl).toBe("data:image/jpeg;base64,AA");
    expect(next.pending).toBe(false);
    expect(next.allowance).toEqual(notice);
  });

  it("does not put the stand-in text of a picture-only question back, and keeps what was typed meanwhile", () => {
    const waiting = chatReducer(typed, { type: "submit", message: user("u1", IMAGE_ONLY_QUESTION, { image: "data:x" }) });
    const notice = { message: "no", limit: 5, off: false };
    expect(chatReducer(waiting, { type: "blocked", messageId: "u1", notice }).draft).toBe("");
    const typedMeanwhile = chatReducer(waiting, { type: "draft", value: "another" });
    expect(chatReducer(typedMeanwhile, { type: "blocked", messageId: "u1", notice }).draft).toBe("another");
  });

  it("a limit notice is cleared by the next try, but 'turned off' stays", () => {
    const limited: ChatState = { ...typed, allowance: { message: "used up", limit: 20, off: false } };
    expect(chatReducer(limited, { type: "submit", message: user("u2", "again") }).allowance).toBeNull();
    const off: ChatState = { ...typed, allowance: { message: "not available", limit: 0, off: true } };
    expect(chatReducer(off, { type: "submit", message: user("u2", "again") }).allowance?.off).toBe(true);
  });

  it("clearing empties the thread only", () => {
    const state: ChatState = { ...typed, messages: [user("u1", "q"), bot("a1", "a")] };
    const next = chatReducer(state, { type: "clear" });
    expect(next.messages).toEqual([]);
    expect(next.draft).toBe(typed.draft);
  });

  it("attach, detach and draft", () => {
    let s = chatReducer(initialChatState, { type: "attach", image: { dataUrl: "data:x", name: "x" } });
    expect(s.image?.name).toBe("x");
    s = chatReducer(s, { type: "detach" });
    expect(s.image).toBeNull();
    expect(chatReducer(s, { type: "draft", value: "hello" }).draft).toBe("hello");
  });
});

describe("what is sent to the chat route", () => {
  it("history holds real turns only: no error notes, no greeting, no blanks", () => {
    const thread = [
      bot("welcome", "Hello!"),
      user("u1", "First"),
      bot("error-9", "Request failed"),
      bot("a1", "Answer", { isError: false }),
      bot("a2", "flagged", { isError: true }),
      user("u2", "   "),
    ];
    expect(buildHistoryPayload(thread)).toEqual([
      { role: "user", content: "First" },
      { role: "assistant", content: "Answer" },
    ]);
    expect(isLocalOnlyMessage(thread[0])).toBe(true);
    expect(countMessages(thread)).toBe(3);
  });

  it("keeps the newest turns and cuts each to the server limit", () => {
    const many = Array.from({ length: 30 }, (_, i) => user(`u${i}`, `q${i}`));
    const history = buildHistoryPayload(many);
    expect(history).toHaveLength(MAX_HISTORY_MESSAGES);
    expect(history[0].content).toBe("q10");
    const long = buildHistoryPayload([user("u", "x".repeat(MAX_MESSAGE_CHARS + 50))]);
    expect(long[0].content).toHaveLength(MAX_MESSAGE_CHARS);
  });

  it("the request repeats the question as `message` and leaves the image out when there is none", () => {
    const body = buildChatRequest("Where?", null, [user("u1", "Earlier")]);
    expect(body).toEqual({ question: "Where?", message: "Where?", image: undefined, history: [{ role: "user", content: "Earlier" }] });
    expect(buildChatRequest("q", "data:image/jpeg;base64,AA", []).image).toBe("data:image/jpeg;base64,AA");
  });

  it("checks the question before sending", () => {
    expect(prepareQuestion("   ", false)).toMatchObject({ ok: false, reason: "empty" });
    expect(prepareQuestion("", true)).toEqual({ ok: true, question: "", content: IMAGE_ONLY_QUESTION });
    expect(prepareQuestion("  hi  ", false)).toEqual({ ok: true, question: "hi", content: "hi" });
    const tooLong = prepareQuestion("x".repeat(4001), false);
    expect(tooLong).toMatchObject({ ok: false, reason: "too-long" });
    expect(tooLong.ok === false && tooLong.message).toBe("Your message is 4001 characters long. Please keep it under 4000 characters.");
    expect(prepareQuestion("x".repeat(4000), false).ok).toBe(true);
  });

  it("offers four starting questions", () => {
    expect(SUGGESTED_QUESTIONS).toHaveLength(4);
  });
});

describe("reading the answer", () => {
  it("takes `reply`, falls back to `answer`, and keeps well-formed citations", () => {
    const read = readChatReply({
      reply: "In Cabinet C.",
      answer: "ignored",
      citations: [
        { document_id: 2, document_title: "Wireless microphone kits", snippet: "Cabinet C" },
        { document_id: "2", document_title: "bad id" },
        { document_id: 3, document_title: "No snippet" },
        null,
      ],
    });
    expect(read.content).toBe("In Cabinet C.");
    expect(read.citations).toEqual([
      { document_id: 2, document_title: "Wireless microphone kits", snippet: "Cabinet C" },
      { document_id: 3, document_title: "No snippet", snippet: "" },
    ]);
    expect(readChatReply({ answer: "From answer" }).content).toBe("From answer");
    expect(readChatReply(null)).toEqual({ content: "No response received from AI assistant.", citations: [] });
  });

  it("a 429 with a limit is the daily allowance; limit 0 means turned off", () => {
    const used = allowanceFromError(new ApiError(429, "You have used today's AI assistant allowance (20 questions). It resets tomorrow.", { limit: 20 }));
    expect(used).toEqual({ message: "You have used today's AI assistant allowance (20 questions). It resets tomorrow.", limit: 20, off: false });
    const off = allowanceFromError(new ApiError(429, "The SOP assistant is not available for your account.", { limit: 0 }));
    expect(off).toEqual({ message: "The SOP assistant is not available for your account.", limit: 0, off: true });
  });

  it("other errors, and the site-wide throttle (429 without a limit), are not the allowance", () => {
    expect(allowanceFromError(new ApiError(429, "Too many requests", { error: "Too many requests" }))).toBeNull();
    expect(allowanceFromError(new ApiError(503, "The SOP assistant is not configured on this server."))).toBeNull();
    expect(allowanceFromError(new Error("boom"))).toBeNull();
    expect(allowanceFromError(null)).toBeNull();
  });
});

describe("the saved conversation", () => {
  it("round-trips a thread", () => {
    const thread = [user("u1", "q", { image: "data:x" }), bot("a1", "a", { citations: [{ document_id: 1, document_title: "T", snippet: "s" }] })];
    expect(restoreChat(serializeChat(thread))).toEqual([
      { id: "u1", role: "user", content: "q", image: "data:x", citations: undefined, created_at: undefined },
      { id: "a1", role: "assistant", content: "a", image: undefined, citations: [{ document_id: 1, document_title: "T", snippet: "s" }], created_at: undefined },
    ]);
  });

  it("ignores anything that is not a list of messages", () => {
    expect(restoreChat(null)).toEqual([]);
    expect(restoreChat("not json")).toEqual([]);
    expect(restoreChat('{"id":"x"}')).toEqual([]);
    expect(restoreChat(JSON.stringify([null, 5, { id: 1, content: "x", role: "user" }, { id: "s", content: "x", role: "system" }]))).toEqual([]);
  });

  it("drops the old greeting and cleans up old error notes", () => {
    const restored = restoreChat(
      JSON.stringify([
        { id: "welcome", role: "assistant", content: "Hello" },
        { id: "error-1", role: "assistant", content: "⚠️ **Error**: Something failed" },
      ])
    );
    expect(restored).toEqual([expect.objectContaining({ id: "error-1", content: "Something failed", isError: true })]);
  });

  it("saves without pictures when the browser's storage is full, and reports a total failure", () => {
    const thread = [user("u1", "q", { image: "data:big" })];
    const store = new Map<string, string>();
    const roomy = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    expect(saveChat(roomy, thread)).toBe("saved");
    expect(loadChat(roomy)[0].image).toBe("data:big");
    expect(store.has(CHAT_STORAGE_KEY)).toBe(true);

    const tight = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (v.includes("data:big")) throw new Error("QuotaExceededError");
        store.set(k, v);
      },
    };
    expect(saveChat(tight, thread)).toBe("saved-without-images");
    expect(loadChat(tight)[0].image).toBeUndefined();

    const full = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("full"); } };
    expect(saveChat(full, thread)).toBe("failed");
    expect(loadChat(full)).toEqual([]);
  });
});

describe("voice input and read aloud", () => {
  it("explains a denied microphone and stays quiet for silence", () => {
    expect(voiceErrorMessage("not-allowed")).toMatch(/permission was denied/);
    expect(voiceErrorMessage("service-not-allowed")).toMatch(/permission was denied/);
    expect(voiceErrorMessage("no-speech")).toBeNull();
    expect(voiceErrorMessage("aborted")).toBeNull();
    expect(voiceErrorMessage("network")).toBe("Voice input: network");
  });

  it("keeps what was typed in front of what is heard", () => {
    expect(mergeTranscript("Where are", "the mics", "stored")).toBe("Where are the mics stored");
    expect(mergeTranscript("", "", "hello")).toBe("hello");
    expect(mergeTranscript("typed", "", "")).toBe("typed");
    expect(appendFinal("", " one ")).toBe("one");
    expect(appendFinal("one", "two")).toBe("one two");
    expect(appendFinal("one", "  ")).toBe("one");
  });

  it("strips markdown marks before reading aloud and keeps link text", () => {
    expect(speakableText("## Steps\n\n1. **Stop** using it\n2. See [the form](https://example.com/f)")).toBe("Steps 1. Stop using it 2. See the form");
  });
});

describe("attached pictures", () => {
  it("shrinks the longer side to 1200 and never enlarges", () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: 1200, height: 900 });
    expect(fitWithin(3000, 4000)).toEqual({ width: 900, height: 1200 });
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(2000, 2000)).toEqual({ width: 1200, height: 1200 });
  });

  it("recognises pictures by type, also on the clipboard", () => {
    expect(isImageFile({ type: "image/png" })).toBe(true);
    expect(isImageFile({ type: "application/pdf" })).toBe(false);
    const picture = { name: "p.png" } as unknown as File;
    const items = [
      { type: "text/plain", getAsFile: () => null },
      { type: "image/png", getAsFile: () => picture },
    ] as unknown as DataTransferItemList;
    expect(imageFromClipboard(items)).toBe(picture);
    expect(imageFromClipboard(null)).toBeNull();
    expect(imageFromClipboard([{ type: "text/plain", getAsFile: () => null }] as unknown as DataTransferItemList)).toBeNull();
  });
});
