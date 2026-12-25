/**
 * Builds the internal request that runs the daily reminder job.
 *
 * Cloudflare fires cron triggers at the Worker's `scheduled` handler, not at a URL (Vercel
 * Cron calls the URL itself, see vercel.json). custom-worker.ts turns the trigger into this
 * request and hands it to the app, so both platforms end up in /api/cron/reminders with the
 * same secret check.
 *
 * Dependency-free on purpose: it is bundled into the Worker entry by wrangler.
 */

export const REMINDER_CRON_PATH = "/api/cron/reminders";

export interface CronEnv {
  CRON_SECRET?: string;
  AUTH_URL?: string;
  NEXTAUTH_URL?: string;
}

export type CronRequestPlan =
  | { ok: true; url: string; headers: Record<string, string> }
  | { ok: false; reason: string };

export function planReminderCronRequest(env: CronEnv): CronRequestPlan {
  const secret = env.CRON_SECRET?.trim();
  if (!secret) {
    return {
      ok: false,
      reason: "CRON_SECRET is not set, so the reminder job cannot run. Set it with `npx wrangler secret put CRON_SECRET`.",
    };
  }
  // The site's public address: reminder emails link back to it.
  const base = (env.AUTH_URL || env.NEXTAUTH_URL || "").trim();
  let origin: string;
  try {
    origin = new URL(base).origin;
  } catch {
    return {
      ok: false,
      reason: "AUTH_URL is not set to the site's address (e.g. https://example.org), so reminder emails could not link back to the site.",
    };
  }
  return {
    ok: true,
    url: `${origin}${REMINDER_CRON_PATH}`,
    headers: { authorization: `Bearer ${secret}`, "user-agent": "inventory-tracker-cron" },
  };
}
