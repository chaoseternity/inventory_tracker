/**
 * The SOP assistant conversation as plain data: what is sent to POST /api/sop/chat, what comes
 * back, and how the thread changes. No markup and no browser APIs live here, so every rule can
 * be unit-tested (see __tests__/lib/workspace-sops-chat.test.ts).
 */
import { ApiError } from "@/lib/client/api";
import type { AIChatMessage, SOPCitation } from "@/lib/types";

/** Per-tab conversation, kept in sessionStorage so a reload does not lose it. */
export const CHAT_STORAGE_KEY = "workspace_sop_chat_v1";

// Limits enforced by POST /api/sop/chat (history <= 50 messages, each <= 4000 chars).
// Only the most recent turns are sent, well under the server cap.
export const MAX_HISTORY_MESSAGES = 20;
export const MAX_MESSAGE_CHARS = 4000;

/** Sent as the question when a picture is attached without any text. */
export const IMAGE_ONLY_QUESTION = "Please inspect this image and provide relevant SOP guidance.";

export const SUGGESTED_QUESTIONS = [
  "What is our procedure for returning damaged equipment?",
  "Which cameras and lenses are currently available in inventory?",
  "What is the mass/weight and specs of a Sony FX3 camera?",
  "Where are our wireless microphone kits stored?",
];

/** A message in the thread. `isError` marks local error notes that must never be sent as history. */
export type ChatMessage = AIChatMessage & { isError?: boolean };

export interface ChatImage {
  dataUrl: string;
  name: string;
}

/** The server said "no more questions today" (429). `off` means the role has no allowance at all. */
export interface AllowanceNotice {
  message: string;
  limit: number;
  off: boolean;
}

export interface ChatState {
  messages: ChatMessage[];
  draft: string;
  image: ChatImage | null;
  pending: boolean;
  allowance: AllowanceNotice | null;
  /** False until the saved conversation of this tab has been read (avoids overwriting it). */
  hydrated: boolean;
}

export const initialChatState: ChatState = {
  messages: [],
  draft: "",
  image: null,
  pending: false,
  allowance: null,
  hydrated: false,
};

export type ChatAction =
  | { type: "hydrate"; messages: ChatMessage[] }
  | { type: "draft"; value: string }
  | { type: "attach"; image: ChatImage }
  | { type: "detach" }
  | { type: "submit"; message: ChatMessage }
  | { type: "answered"; message: ChatMessage }
  | { type: "failed"; message: ChatMessage }
  | { type: "blocked"; messageId: string; notice: AllowanceNotice }
  | { type: "clear" };

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case "hydrate":
      return { ...state, messages: action.messages, hydrated: true };
    case "draft":
      return { ...state, draft: action.value };
    case "attach":
      return { ...state, image: action.image };
    case "detach":
      return { ...state, image: null };
    case "submit":
      // A limit notice is cleared when the person tries again; "turned off" stays.
      return {
        ...state,
        messages: [...state.messages, action.message],
        draft: "",
        image: null,
        pending: true,
        allowance: state.allowance?.off ? state.allowance : null,
      };
    case "answered":
    case "failed":
      return { ...state, messages: [...state.messages, action.message], pending: false };
    case "blocked": {
      // The question was not accepted, so it leaves the thread and goes back into the box
      // (unless the person has already started typing something else).
      const rejected = state.messages.find((m) => m.id === action.messageId);
      const restoredText = rejected && rejected.content !== IMAGE_ONLY_QUESTION ? rejected.content : "";
      return {
        ...state,
        messages: state.messages.filter((m) => m.id !== action.messageId),
        draft: state.draft || restoredText,
        image: state.image ?? (rejected?.image ? { dataUrl: rejected.image, name: "Attached image" } : null),
        pending: false,
        allowance: action.notice,
      };
    }
    case "clear":
      return { ...state, messages: [], pending: state.pending };
  }
}

export function isLocalOnlyMessage(message: ChatMessage): boolean {
  // Sessions saved by the previous screen stored error notes without the flag and a greeting
  // with the id "welcome", so the id is checked as well.
  return message.isError === true || message.id === "welcome" || message.id.startsWith("error-");
}

/** History for the request: real user/assistant turns only, newest N, each cut to the server limit. */
export function buildHistoryPayload(messages: ChatMessage[]): { role: "user" | "assistant"; content: string }[] {
  return messages
    .filter(
      (m): m is ChatMessage & { role: "user" | "assistant" } =>
        (m.role === "user" || m.role === "assistant") && !isLocalOnlyMessage(m) && m.content.trim().length > 0
    )
    .slice(-MAX_HISTORY_MESSAGES)
    .map((m) => ({
      role: m.role,
      content: m.content.length > MAX_MESSAGE_CHARS ? m.content.slice(0, MAX_MESSAGE_CHARS) : m.content,
    }));
}

export type PreparedQuestion =
  | { ok: true; question: string; content: string }
  | { ok: false; reason: "empty" | "too-long"; message: string };

/** Checks what is about to be sent. `content` is what the thread shows for it. */
export function prepareQuestion(text: string, hasImage: boolean): PreparedQuestion {
  const question = text.trim();
  if (!question && !hasImage) {
    return { ok: false, reason: "empty", message: "Type a question or attach a picture first." };
  }
  if (question.length > MAX_MESSAGE_CHARS) {
    return { ok: false, reason: "too-long", message: tooLongMessage(question.length) };
  }
  return { ok: true, question, content: question || IMAGE_ONLY_QUESTION };
}

export function tooLongMessage(length: number): string {
  return `Your message is ${length} characters long. Please keep it under ${MAX_MESSAGE_CHARS} characters.`;
}

export interface ChatRequestBody {
  question: string;
  message: string;
  image?: string;
  history: { role: "user" | "assistant"; content: string }[];
}

/** `earlier` is the thread before this question was added. */
export function buildChatRequest(question: string, image: string | null, earlier: ChatMessage[]): ChatRequestBody {
  return {
    question,
    message: question,
    image: image || undefined,
    history: buildHistoryPayload(earlier),
  };
}

function isCitation(value: unknown): value is SOPCitation {
  if (!value || typeof value !== "object") return false;
  const c = value as Record<string, unknown>;
  return typeof c.document_id === "number" && typeof c.document_title === "string";
}

/** Reads a successful answer. The route sends the text as both `reply` and `answer`. */
export function readChatReply(data: unknown): { content: string; citations: SOPCitation[] } {
  const body = data && typeof data === "object" ? (data as Record<string, unknown>) : {};
  const text = [body.reply, body.answer].find((v): v is string => typeof v === "string" && v.length > 0);
  const citations = Array.isArray(body.citations)
    ? body.citations.filter(isCitation).map((c) => ({ ...c, snippet: typeof c.snippet === "string" ? c.snippet : "" }))
    : [];
  return { content: text ?? "No response received from AI assistant.", citations };
}

/**
 * A 429 from the chat route that carries a `limit` is the daily allowance, not a failure:
 * the body holds the message and the limit (0 = the assistant is turned off for this role).
 * A 429 without `limit` is the site-wide request throttle and is reported like any other error.
 */
export function allowanceFromError(error: unknown): AllowanceNotice | null {
  if (!(error instanceof ApiError) || error.status !== 429) return null;
  const limit = error.body.limit;
  if (typeof limit !== "number" || !Number.isFinite(limit)) return null;
  return { message: error.message, limit, off: limit <= 0 };
}

/** How many real messages (questions and answers) the thread holds. */
export function countMessages(messages: ChatMessage[]): number {
  return messages.filter((m) => !isLocalOnlyMessage(m)).length;
}

const LEGACY_ERROR_PREFIX = /^⚠️\s*\*\*Error\*\*:\s*/;

/** Reads a saved conversation. Anything that is not a list of messages is ignored. */
export function restoreChat(raw: string | null | undefined): ChatMessage[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const messages: ChatMessage[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    const m = item as Record<string, unknown>;
    if (typeof m.id !== "string" || typeof m.content !== "string") continue;
    if (m.role !== "user" && m.role !== "assistant") continue;
    if (m.id === "welcome") continue;
    const isError = m.isError === true || m.id.startsWith("error-");
    messages.push({
      id: m.id,
      role: m.role,
      content: isError ? m.content.replace(LEGACY_ERROR_PREFIX, "") : m.content,
      image: typeof m.image === "string" ? m.image : undefined,
      citations: Array.isArray(m.citations) ? m.citations.filter(isCitation) : undefined,
      created_at: typeof m.created_at === "string" ? m.created_at : undefined,
      ...(isError ? { isError: true } : {}),
    });
  }
  return messages;
}

/** `withImages: false` drops attached pictures, for when the browser's storage is full. */
export function serializeChat(messages: ChatMessage[], options: { withImages?: boolean } = {}): string {
  const withImages = options.withImages ?? true;
  return JSON.stringify(withImages ? messages : messages.map((m) => (m.image ? { ...m, image: undefined } : m)));
}

export interface ChatStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Saves the thread; if the pictures make it too big for the browser, saves it without them. */
export function saveChat(storage: ChatStorage, messages: ChatMessage[]): "saved" | "saved-without-images" | "failed" {
  try {
    storage.setItem(CHAT_STORAGE_KEY, serializeChat(messages));
    return "saved";
  } catch {
    try {
      storage.setItem(CHAT_STORAGE_KEY, serializeChat(messages, { withImages: false }));
      return "saved-without-images";
    } catch {
      return "failed";
    }
  }
}

export function loadChat(storage: ChatStorage): ChatMessage[] {
  try {
    return restoreChat(storage.getItem(CHAT_STORAGE_KEY));
  } catch {
    return [];
  }
}
