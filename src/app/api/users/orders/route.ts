/**
 * GET /api/users/orders?status=PENDING: the account's limit orders, newest first.
 * POST /api/users/orders: place one (Django's LimitOrdersView).
 *
 * A BUY sets its cost at the limit price aside from buying power until it
 * fills or is cancelled. The order's currency is the stock's.
 */
import { and, desc, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getDb } from "@/server/db";
import { limitOrders } from "@/server/db/schema";
import { fail, handle, json, readBody } from "@/server/http";
import { requireUser } from "@/server/auth/session";
import { getSettings } from "@/server/serialize";
import { clip, num } from "@/server/trading/decimal";
import { loadFx } from "@/server/trading/fx";
import { syncLimitOrders } from "@/server/trading/limit-check";
import { placeLimitOrder } from "@/server/trading/limit-orders";
import { symbolMarketError } from "@/server/trading/markets";
import { parsePrice, parseQuantity } from "@/server/trading/parse";
import { cachedQuote, cannotBuyReason } from "@/server/trading/quotes";
import { limitOrderToDict } from "@/server/trading/serialize";
import { TradeRejected, rejectionBody } from "@/server/trading/trading";

export const GET = handle(async (req: NextRequest) => {
  const user = await requireUser(req);
  await syncLimitOrders(user.id);
  const status = req.nextUrl.searchParams.get("status") ?? "PENDING";
  const db = await getDb();
  const rows = await db
    .select()
    .from(limitOrders)
    .where(and(eq(limitOrders.userId, user.id), eq(limitOrders.status, status)))
    .orderBy(desc(limitOrders.createdAt));
  return json(rows.map(limitOrderToDict));
});

export const POST = handle(async (req: NextRequest) => {
  const user = await requireUser(req);
  const body = await readBody(req);
  const symbol = String(body.symbol || "").trim().toUpperCase();
  const side = String(body.type || "").trim().toUpperCase();
  const shares = parseQuantity(body.shares);
  const limitPrice = parsePrice(body.limitPrice);
  if (!symbol || (side !== "BUY" && side !== "SELL") || shares === null || limitPrice === null) {
    throw fail(400, "Invalid order parameters");
  }

  if (side === "BUY") {
    const db = await getDb();
    const wrongMarket = symbolMarketError(symbol, (await getSettings(db, user.id)).market);
    if (wrongMarket) throw fail(400, wrongMarket);
  }

  // The quote confirms the symbol exists and supplies its currency and name.
  const quote = await cachedQuote(symbol);
  if (!quote) throw fail(400, `No price found for ${symbol}. Check the symbol and try again.`);
  const cannotBuy = side === "BUY" ? cannotBuyReason(quote) : null;
  if (cannotBuy) throw fail(400, cannotBuy);
  const name = clip(String(body.name || quote.name), 200);

  try {
    const { order, buyingPower } = await placeLimitOrder({
      userId: user.id,
      symbol,
      side,
      shares,
      limitPrice,
      name,
      currency: quote.currency,
      fx: await loadFx(),
    });
    return json({ order: limitOrderToDict(order), buyingPower: num(buyingPower) }, 201);
  } catch (err) {
    if (err instanceof TradeRejected) return json(rejectionBody(err), 400);
    throw err;
  }
});
