/**
 * GET /api/cron/tick: the scheduled jobs (Django's run_worker, minus the
 * features the lite app leaves out). Fills limit orders whose price was
 * reached, triggers price alerts, records the day's portfolio snapshots after
 * the US close and clears expired cache rows. Answers with counts.
 *
 * Authorised by `Authorization: Bearer <CRON_SECRET>`, which Vercel Cron
 * sends when CRON_SECRET is set. The work stops being started after about 45
 * seconds, inside the free plan's 60-second limit; the next tick carries on.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { NextRequest } from "next/server";
import { fail, handle, json } from "@/server/http";
import { runTick } from "@/server/trading/jobs";

export const maxDuration = 60;

const BUDGET_MS = 45_000;

function sameSecret(given: string, expected: string): boolean {
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/** The app's address for links in emails: APP_URL, or where this request came in. */
function appUrl(req: NextRequest): string {
  const configured = process.env.APP_URL?.trim();
  return (configured || req.nextUrl.origin).replace(/\/+$/, "");
}

export const GET = handle(async (req: NextRequest) => {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    throw fail(
      500,
      "CRON_SECRET is not set. Add it to the project's environment variables; Vercel Cron sends it with each scheduled request.",
    );
  }
  if (!sameSecret(req.headers.get("authorization") ?? "", `Bearer ${secret}`)) {
    throw fail(401, "This endpoint is for the scheduler. Send Authorization: Bearer <CRON_SECRET>.");
  }
  return json(await runTick({ appUrl: appUrl(req), budgetMs: BUDGET_MS }));
});
