/**
 * GET /api/users/watchlist: the watchlist, starred first, newest first.
 * POST /api/users/watchlist: add {symbol, name}.
 * DELETE /api/users/watchlist?symbol=AAPL: remove a symbol.
 */
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/server/db";
import { watchlist } from "@/server/db/schema";
import { fail, handle, json, readBody } from "@/server/http";
import { requireUser } from "@/server/auth/session";

const MAX_SYMBOL = 20;

export const GET = handle(async (req) => {
  const user = await requireUser(req);
  const db = await getDb();
  const items = await db
    .select()
    .from(watchlist)
    .where(eq(watchlist.userId, user.id))
    .orderBy(desc(watchlist.starred), desc(watchlist.addedAt));
  return json(
    items.map((w) => ({ symbol: w.symbol, name: w.name, starred: w.starred, addedAt: w.addedAt.toISOString() })),
  );
});

export const POST = handle(async (req) => {
  const user = await requireUser(req);
  const body = await readBody(req);
  const symbol = (typeof body.symbol === "string" ? body.symbol : "").trim().toUpperCase();
  if (!symbol) throw fail(400, "Symbol required");
  if (symbol.length > MAX_SYMBOL) throw fail(400, `Symbol must be ${MAX_SYMBOL} characters or fewer.`);
  const name = (typeof body.name === "string" ? body.name : symbol).slice(0, 200);

  const db = await getDb();
  const [item] = await db
    .insert(watchlist)
    .values({ userId: user.id, symbol, name })
    .onConflictDoNothing()
    .returning();
  if (!item) throw fail(400, "Already in watchlist");

  // The full app reports achievements unlocked by adding; the lite app has none.
  return json({ symbol: item.symbol, name: item.name, starred: item.starred, newAchievements: [] }, 201);
});

export const DELETE = handle(async (req) => {
  const user = await requireUser(req);
  const symbol = (req.nextUrl.searchParams.get("symbol") ?? "").trim().toUpperCase();
  const db = await getDb();
  const deleted = await db
    .delete(watchlist)
    .where(and(eq(watchlist.userId, user.id), eq(watchlist.symbol, symbol)))
    .returning({ id: watchlist.id });
  if (!deleted.length) throw fail(404, "Not in watchlist");
  return json({ success: true });
});
