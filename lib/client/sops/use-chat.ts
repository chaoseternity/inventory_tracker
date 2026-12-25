"use client";

/**
 * The assistant conversation for one browser tab: state (chat.ts), saved to sessionStorage,
 * and the one network call. Screens only render what this returns.
 */
import { useCallback, useEffect, useReducer, useRef, useState } from "react";

import { api, errorMessage } from "@/lib/client/api";
import {
  allowanceFromError,
  buildChatRequest,
  chatReducer,
  initialChatState,
  loadChat,
  prepareQuestion,
  readChatReply,
  saveChat,
  type ChatState,
  type PreparedQuestion,
} from "@/lib/client/sops/chat";
import { prepareChatImage } from "@/lib/client/sops/chat-image";

export interface SopChat {
  state: ChatState;
  /** Why the last picture could not be attached, in words for the person. */
  imageError: string | null;
  setDraft: (value: string) => void;
  attachImage: (file: File) => Promise<void>;
  removeImage: () => void;
  /** Sends the box (or `text`, for a suggested question). Returns why nothing was sent, if so. */
  send: (text?: string) => Promise<PreparedQuestion | null>;
  clear: () => void;
}

export function useSopChat(): SopChat {
  const [state, dispatch] = useReducer(chatReducer, initialChatState);
  const [imageError, setImageError] = useState<string | null>(null);
  const sequence = useRef(0);

  // Server and first client render must match, so the saved thread is read after mount.
  useEffect(() => {
    dispatch({ type: "hydrate", messages: loadChat(window.sessionStorage) });
  }, []);

  useEffect(() => {
    if (!state.hydrated) return;
    saveChat(window.sessionStorage, state.messages);
  }, [state.messages, state.hydrated]);

  const setDraft = useCallback((value: string) => dispatch({ type: "draft", value }), []);

  const attachImage = useCallback(async (file: File) => {
    try {
      const image = await prepareChatImage(file);
      setImageError(null);
      dispatch({ type: "attach", image });
    } catch (error) {
      setImageError(errorMessage(error, "That picture could not be attached."));
    }
  }, []);

  const removeImage = useCallback(() => {
    setImageError(null);
    dispatch({ type: "detach" });
  }, []);

  const send = useCallback(
    async (text?: string) => {
      if (state.pending || state.allowance?.off) return null;
      const image = state.image?.dataUrl ?? null;
      const prepared = prepareQuestion(text || state.draft, image !== null);
      if (!prepared.ok) return prepared;

      const stamp = `${Date.now()}-${++sequence.current}`;
      const messageId = `user-${stamp}`;
      const earlier = state.messages;
      dispatch({
        type: "submit",
        message: {
          id: messageId,
          role: "user",
          content: prepared.content,
          image: image ?? undefined,
          created_at: new Date().toISOString(),
        },
      });

      try {
        const data = await api<unknown>("/api/sop/chat", {
          json: buildChatRequest(prepared.question, image, earlier),
        });
        const reply = readChatReply(data);
        dispatch({
          type: "answered",
          message: {
            id: `assistant-${stamp}`,
            role: "assistant",
            content: reply.content,
            citations: reply.citations,
            created_at: new Date().toISOString(),
          },
        });
      } catch (error) {
        const notice = allowanceFromError(error);
        if (notice) {
          dispatch({ type: "blocked", messageId, notice });
        } else {
          dispatch({
            type: "failed",
            message: {
              id: `error-${stamp}`,
              role: "assistant",
              content: errorMessage(error, "The assistant could not answer. Try again in a moment."),
              created_at: new Date().toISOString(),
              isError: true,
            },
          });
        }
      }
      return null;
    },
    [state.pending, state.allowance, state.image, state.draft, state.messages]
  );

  const clear = useCallback(() => dispatch({ type: "clear" }), []);

  return { state, imageError, setDraft, attachImage, removeImage, send, clear };
}
