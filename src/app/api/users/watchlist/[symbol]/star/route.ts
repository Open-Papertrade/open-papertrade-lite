// POST /api/users/watchlist/[symbol]/star: star or unstar a watchlist symbol.
import { and, eq, not } from "drizzle-orm";
import { getDb } from "@/server/db";
import { watchlist } from "@/server/db/schema";
import { fail, handle, json, type RouteContext } from "@/server/http";
import { requireUser } from "@/server/auth/session";

/** Params can arrive still percent-encoded ("%5EGSPC" for "^GSPC"). */
function decoded(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export const POST = handle<RouteContext<{ symbol: string }>>(async (req, ctx) => {
  const user = await requireUser(req);
  const symbol = decoded((await ctx.params).symbol).trim().toUpperCase();
  const db = await getDb();
  const [item] = await db
    .update(watchlist)
    .set({ starred: not(watchlist.starred) })
    .where(and(eq(watchlist.userId, user.id), eq(watchlist.symbol, symbol)))
    .returning({ starred: watchlist.starred });
  if (!item) throw fail(404, "Not in watchlist");
  return json({ starred: item.starred });
});
