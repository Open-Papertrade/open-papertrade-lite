/**
 * GET /api/users/trades: trade history, newest first (Django's TradesView).
 * ?limit= (default 50, at most 1000) and ?offset=.
 */
import { desc, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getDb } from "@/server/db";
import { trades } from "@/server/db/schema";
import { fail, handle, json } from "@/server/http";
import { requireUser } from "@/server/auth/session";
import { tradeToDict } from "@/server/trading/serialize";

const MAX_LIMIT = 1000;

/** Python's int() on a query parameter: a whole number, or null. */
function wholeNumber(value: string | null, fallback: number): number | null {
  if (value === null) return fallback;
  const text = value.trim();
  if (!/^[+-]?\d+(_\d+)*$/.test(text)) return null;
  const n = Number(text.replace(/_/g, ""));
  return Math.max(-Number.MAX_SAFE_INTEGER, Math.min(n, Number.MAX_SAFE_INTEGER));
}

export const GET = handle(async (req: NextRequest) => {
  const user = await requireUser(req);
  const params = req.nextUrl.searchParams;
  const limit = wholeNumber(params.get("limit"), 50);
  const offset = wholeNumber(params.get("offset"), 0);
  if (limit === null || offset === null) throw fail(400, "limit and offset must be whole numbers");

  const db = await getDb();
  const rows = await db
    .select()
    .from(trades)
    .where(eq(trades.userId, user.id))
    .orderBy(desc(trades.executedAt), desc(trades.id))
    .limit(Math.max(1, Math.min(limit, MAX_LIMIT)))
    .offset(Math.max(0, offset));
  return json(rows.map(tradeToDict));
});
