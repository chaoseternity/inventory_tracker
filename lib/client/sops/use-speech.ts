"use client";

/**
 * Browser speech for the assistant: dictating a question (SpeechRecognition) and having an
 * answer read out (speechSynthesis). Both are optional browser features, so each hook reports
 * whether it is supported.
 */
import { useCallback, useEffect, useRef, useState } from "react";

import {
  appendFinal,
  mergeTranscript,
  speakableText,
  SPEECH_LANG,
  VOICE_START_FAILED_MESSAGE,
  VOICE_UNSUPPORTED_MESSAGE,
  voiceErrorMessage,
} from "@/lib/client/sops/speech";

interface RecognitionAlternative {
  transcript: string;
}
interface RecognitionResult {
  isFinal: boolean;
  0: RecognitionAlternative;
}
interface RecognitionEvent {
  resultIndex: number;
  results: { length: number; [index: number]: RecognitionResult };
}
interface Recognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onstart: (() => void) | null;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}
type RecognitionConstructor = new () => Recognition;

function recognitionConstructor(): RecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: RecognitionConstructor;
    webkitSpeechRecognition?: RecognitionConstructor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export interface VoiceInput {
  supported: boolean;
  listening: boolean;
  error: string | null;
  dismissError: () => void;
  /** Starts listening, or stops if already listening. `typedBefore` is kept in front of what is heard. */
  toggle: (typedBefore: string) => void;
  stop: () => void;
}

export function useVoiceInput(onTranscript: (text: string) => void): VoiceInput {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recognitionRef = useRef<Recognition | null>(null);
  const onTranscriptRef = useRef(onTranscript);

  useEffect(() => {
    onTranscriptRef.current = onTranscript;
  }, [onTranscript]);

  useEffect(() => {
    setSupported(recognitionConstructor() !== null);
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // Already stopped.
      }
    };
  }, []);

  const stop = useCallback(() => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // Already stopped.
    }
    setListening(false);
  }, []);

  const toggle = useCallback(
    (typedBefore: string) => {
      const Constructor = recognitionConstructor();
      if (!Constructor) {
        setError(VOICE_UNSUPPORTED_MESSAGE);
        return;
      }
      if (recognitionRef.current) {
        stop();
        return;
      }
      try {
        const recognition = new Constructor();
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.lang = SPEECH_LANG;
        let finalTranscript = "";

        recognition.onstart = () => {
          setListening(true);
          setError(null);
        };
        recognition.onresult = (event) => {
          let interim = "";
          for (let i = event.resultIndex; i < event.results.length; i++) {
            const chunk = event.results[i][0].transcript;
            if (event.results[i].isFinal) finalTranscript = appendFinal(finalTranscript, chunk);
            else interim += chunk;
          }
          onTranscriptRef.current(mergeTranscript(typedBefore, finalTranscript, interim));
        };
        recognition.onerror = (event) => {
          const message = voiceErrorMessage(event.error);
          if (message) setError(message);
          setListening(false);
        };
        recognition.onend = () => {
          setListening(false);
          recognitionRef.current = null;
        };
        recognitionRef.current = recognition;
        recognition.start();
      } catch {
        recognitionRef.current = null;
        setListening(false);
        setError(VOICE_START_FAILED_MESSAGE);
      }
    },
    [stop]
  );

  const dismissError = useCallback(() => setError(null), []);

  return { supported, listening, error, dismissError, toggle, stop };
}

export interface ReadAloud {
  supported: boolean;
  /** The id of the message being read, if any. */
  speakingId: string | null;
  /** Reads the message, or stops if it is the one being read. */
  toggle: (id: string, markdown: string) => void;
}

export function useReadAloud(): ReadAloud {
  const [supported, setSupported] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const speakingRef = useRef<string | null>(null);

  useEffect(() => {
    const available = typeof window !== "undefined" && "speechSynthesis" in window;
    setSupported(available);
    return () => {
      if (available) window.speechSynthesis.cancel();
    };
  }, []);

  const toggle = useCallback((id: string, markdown: string) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const wasSpeaking = speakingRef.current;
    window.speechSynthesis.cancel();
    speakingRef.current = null;
    setSpeakingId(null);
    if (wasSpeaking === id) return;

    const text = speakableText(markdown);
    if (!text) return;
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = SPEECH_LANG;
    utterance.rate = 1.0;
    const finished = () => {
      // A newer message may have started in the meantime; only clear our own.
      if (speakingRef.current === id) {
        speakingRef.current = null;
        setSpeakingId(null);
      }
    };
    utterance.onend = finished;
    utterance.onerror = finished;
    speakingRef.current = id;
    setSpeakingId(id);
    window.speechSynthesis.speak(utterance);
  }, []);

  return { supported, speakingId, toggle };
}
