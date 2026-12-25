/**
 * Short synthesised tones (Web Audio, no audio files) so a scan can be confirmed without
 * looking at the screen. Same tones as the old station and scanner. Never throws: browsers
 * block audio until the page has been touched, and that must not break a scan.
 */
export type ScanSound = "success" | "warning" | "error" | "scan" | "return" | "beep";

interface Tone {
  wave?: OscillatorType;
  /** [frequency in Hz, seconds from start] steps. */
  steps: [number, number][];
  /** Slide to this frequency by `length` instead of stepping. */
  slideTo?: { frequency: number; exponential: boolean; at: number };
  volume: number;
  length: number;
  /** A second oscillator: [frequency, start, stop]. */
  second?: [number, number, number];
  firstStop?: number;
  floor?: number;
}

const TONES: Record<ScanSound, Tone> = {
  success: { steps: [[587.33, 0]], second: [880, 0.1, 0.35], firstStop: 0.12, volume: 0.18, length: 0.35 },
  return: { wave: "sine", steps: [[659.25, 0]], slideTo: { frequency: 523.25, exponential: true, at: 0.25 }, volume: 0.2, length: 0.3 },
  warning: { wave: "triangle", steps: [[440, 0], [554.37, 0.12]], volume: 0.25, length: 0.4 },
  error: { wave: "sawtooth", steps: [[160, 0]], slideTo: { frequency: 110, exponential: false, at: 0.25 }, volume: 0.2, length: 0.3 },
  scan: { wave: "sine", steps: [[784, 0]], volume: 0.15, length: 0.08 },
  beep: { wave: "sine", steps: [[880, 0]], volume: 0.15, length: 0.12, floor: 0.01 },
};

export function playSound(sound: ScanSound) {
  try {
    if (typeof window === "undefined") return;
    const AudioContextClass =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();
    const tone = TONES[sound];
    const now = ctx.currentTime;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(tone.volume, now);
    gain.gain.exponentialRampToValueAtTime(tone.floor ?? 0.001, now + tone.length);
    gain.connect(ctx.destination);

    const osc = ctx.createOscillator();
    if (tone.wave) osc.type = tone.wave;
    for (const [frequency, at] of tone.steps) osc.frequency.setValueAtTime(frequency, now + at);
    if (tone.slideTo) {
      if (tone.slideTo.exponential) osc.frequency.exponentialRampToValueAtTime(tone.slideTo.frequency, now + tone.slideTo.at);
      else osc.frequency.linearRampToValueAtTime(tone.slideTo.frequency, now + tone.slideTo.at);
    }
    osc.connect(gain);
    osc.start(now);
    osc.stop(now + (tone.firstStop ?? tone.length));

    if (tone.second) {
      const [frequency, start, stop] = tone.second;
      const osc2 = ctx.createOscillator();
      osc2.frequency.setValueAtTime(frequency, now + start);
      osc2.connect(gain);
      osc2.start(now + start);
      osc2.stop(now + stop);
    }
    osc.onended = () => {
      // Free the audio device once the last tone has finished.
      window.setTimeout(() => void ctx.close().catch(() => {}), 400);
    };
  } catch {
    // Audio is a nicety; a blocked or missing audio device must not stop a scan.
  }
}

/** A short pulse on phones that support it. */
export function vibrate(ms: number) {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") navigator.vibrate(ms);
  } catch {
    // Ignored.
  }
}
