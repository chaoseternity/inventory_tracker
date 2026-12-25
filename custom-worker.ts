/**
 * Worker entry point (wrangler.toml `main`).
 *
 * `opennextjs-cloudflare build` generates `.open-next/worker.js`, which only answers HTTP
 * requests. wrangler.toml also declares a cron trigger (`[triggers] crons`), and Cloudflare
 * delivers those to a `scheduled` handler; without one every scheduled run fails and the
 * daily due-soon / overdue reminders are never sent. This file re-uses the generated fetch
 * handler and adds the scheduled handler, as described in
 * https://opennext.js.org/cloudflare/howtos/custom-worker
 *
 * If the app ever uses OpenNext's Durable Object queue or tag cache, re-export them here:
 *   export { DOQueueHandler, DOShardedTagCache } from "./.open-next/worker.js";
 */
// This file is bundled by wrangler, not by Next.js, and is listed under "exclude" in
// tsconfig.json on purpose: once a build has produced `.open-next/`, type-checking this import
// would pull the generated bundle (and its global type declarations) into the app's own
// type-check and break `next build`. Keep the logic in lib/cron-trigger.ts, which is
// type-checked and unit-tested, and keep this file to wiring only.
// The module exists only after a build, so editors may or may not resolve it; "ignore" (not
// "expect error") is right here.
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore `.open-next/worker.js` is generated at build time
import { default as handler } from "./.open-next/worker.js";
import { planReminderCronRequest, type CronEnv } from "./lib/cron-trigger";

interface WorkerContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException?(): void;
}

type FetchHandler = (request: Request, env: unknown, ctx: WorkerContext) => Promise<Response>;

const appFetch = (handler as { fetch: FetchHandler }).fetch;

const worker = {
  fetch: appFetch,

  async scheduled(_controller: unknown, env: CronEnv, ctx: WorkerContext): Promise<void> {
    const plan = planReminderCronRequest(env);
    if (!plan.ok) {
      // Thrown so the run shows as failed in the Cloudflare dashboard instead of passing silently.
      throw new Error(`[cron] ${plan.reason}`);
    }
    // Handed straight to the app (no network round trip, no public exposure of the secret).
    const response = await appFetch(new Request(plan.url, { method: "GET", headers: plan.headers }), env, ctx);
    const body = await response.text();
    if (!response.ok) {
      throw new Error(`[cron] reminder job failed: HTTP ${response.status} ${body.slice(0, 300)}`);
    }
    console.log(`[cron] reminder job finished: ${body.slice(0, 500)}`);
  },
};

export default worker;
