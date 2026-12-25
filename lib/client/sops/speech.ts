/**
 * Wording and text handling for voice input and "read aloud". The browser wiring is in
 * use-speech.ts; this file is pure so it can be tested.
 */

export const SPEECH_LANG = "en-SG";

export const VOICE_UNSUPPORTED_MESSAGE =
  "Voice input is not supported in this browser. Please use Chrome, Edge, or Safari.";
export const VOICE_START_FAILED_MESSAGE = "Could not access microphone.";

/** What to tell the person for a SpeechRecognition error code. `null` means stay quiet. */
export function voiceErrorMessage(code: string): string | null {
  if (code === "not-allowed" || code === "service-not-allowed") {
    return "Microphone permission was denied. Please allow microphone access in your browser address bar.";
  }
  if (code === "no-speech" || code === "aborted") return null;
  return `Voice input: ${code}`;
}

/** The box shows what was already typed, then what has been heard so far. */
export function mergeTranscript(typedBefore: string, finalTranscript: string, interim: string): string {
  const heard = (finalTranscript + (interim ? " " + interim : "")).trim();
  const before = typedBefore.trim();
  return before ? `${before} ${heard}`.trim() : heard;
}

/** Adds a finished phrase to what has been heard so far. */
export function appendFinal(finalTranscript: string, chunk: string): string {
  const clean = chunk.trim();
  if (!clean) return finalTranscript;
  return finalTranscript ? `${finalTranscript} ${clean}` : clean;
}

/** Markdown read out loud would say "asterisk asterisk": strip the marks, keep link text. */
export function speakableText(markdown: string): string {
  return markdown
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_#`~>]/g, "")
    .replace(/\n+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}
