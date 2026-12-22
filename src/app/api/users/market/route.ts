/**
 * GET /api/users/market: the markets on offer (no sign-in needed, as in Django).
 * POST /api/users/market: set the user's market.
 */
import { getDb } from "@/server/db";
import { userSettings } from "@/server/db/schema";
import { fail, handle, json, readBody } from "@/server/http";
import { requireUser } from "@/server/auth/session";

const MARKETS: Record<string, { name: string; exchanges: string[]; defaultCurrency: string }> = {
  US: { name: "United States", exchanges: ["NASDAQ", "NYSE", "AMEX"], defaultCurrency: "USD" },
  IN: { name: "India", exchanges: ["NSE", "BSE"], defaultCurrency: "INR" },
};

export const GET = handle(async () => {
  return json({ markets: Object.entries(MARKETS).map(([code, info]) => ({ code, ...info })) });
});

export const POST = handle(async (req) => {
  const user = await requireUser(req);
  const body = await readBody(req);
  const raw = body.market ?? "US";
  const market = typeof raw === "string" ? raw.toUpperCase() : "";
  if (!Object.hasOwn(MARKETS, market)) {
    throw fail(400, `Invalid market. Valid options: ${Object.keys(MARKETS).join(", ")}`);
  }

  const db = await getDb();
  await db
    .insert(userSettings)
    .values({ userId: user.id, market })
    .onConflictDoUpdate({ target: userSettings.userId, set: { market } });
  return json({ success: true, market, marketInfo: MARKETS[market] });
});
