/**
 * Scans are sent to the server one at a time, in the order they were read, so a fast barcode
 * scanner never loses or reorders a scan. Moved from the previous audit screen.
 */

export type ScanMethod = "qr" | "manual";

export interface ScanJob {
  code: string;
  method: ScanMethod;
}

export class ScanQueue {
  private jobs: ScanJob[] = [];
  private running = false;
  private stopped = false;

  constructor(
    private readonly process: (job: ScanJob) => Promise<void>,
    /** Called with the number of scans still waiting whenever it changes. */
    private readonly onPendingChange: (pending: number) => void = () => {}
  ) {}

  get pending(): number {
    return this.jobs.length;
  }

  /** Blank codes are ignored. */
  enqueue(code: string, method: ScanMethod): void {
    if (this.stopped || !code.trim()) return;
    this.jobs.push({ code, method });
    this.onPendingChange(this.jobs.length);
    void this.drain();
  }

  /** Drops what is waiting (the scan already being sent still finishes). */
  clear(): void {
    this.jobs = [];
    if (!this.stopped) this.onPendingChange(0);
  }

  /** For unmount: drops everything and stops reporting. */
  stop(): void {
    this.stopped = true;
    this.jobs = [];
  }

  private async drain(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      while (this.jobs.length > 0 && !this.stopped) {
        const next = this.jobs.shift()!;
        this.onPendingChange(this.jobs.length);
        try {
          await this.process(next);
        } catch {
          // One failed scan must not stop the ones behind it; `process` reports its own errors.
        }
      }
    } finally {
      this.running = false;
      if (!this.stopped) this.onPendingChange(this.jobs.length);
    }
  }
}

/**
 * A camera keeps reading the same code while it is in view. Returns a function that says
 * whether a code should be accepted: the same code is ignored for `windowMs` after it was
 * last accepted.
 */
export function createScanDebouncer(windowMs = 1800, now: () => number = Date.now): (code: string) => boolean {
  const lastAccepted = new Map<string, number>();
  return (code: string) => {
    const at = now();
    const last = lastAccepted.get(code);
    if (last !== undefined && at - last < windowMs) return false;
    lastAccepted.set(code, at);
    return true;
  };
}
