/**
 * POST /api/users/trades/execute: a market order at the server's live price
 * (Django's ExecuteTradeView).
 *
 * Body: {"symbol", "type": "BUY" | "SELL", "shares", "name"?}. A "price" or
 * "currency" sent by the client is ignored: the fill uses a fresh quote. The
 * cost comes out of buying power in the account's currency.
 */
import { NextRequest } from "next/server";
import { getDb } from "@/server/db";
import { fail, handle, json, readBody } from "@/server/http";
import { requireUser } from "@/server/auth/session";
import { marketOpenNow } from "@/server/market/service";
import { getSettings } from "@/server/serialize";
import { clip, num } from "@/server/trading/decimal";
import { loadFx } from "@/server/trading/fx";
import { syncLimitOrders } from "@/server/trading/limit-check";
import { symbolMarketError } from "@/server/trading/markets";
import { parseQuantity } from "@/server/trading/parse";
import { cannotBuyReason, liveQuote } from "@/server/trading/quotes";
import { NO_REWARDS, tradeToDict } from "@/server/trading/serialize";
import { TradeRejected, applyFill, rejectionBody } from "@/server/trading/trading";

export const POST = handle(async (req: NextRequest) => {
  const user = await requireUser(req);
  const body = await readBody(req);
  const symbol = String(body.symbol || "").trim().toUpperCase();
  const side = String(body.type || "").trim().toUpperCase();
  const shares = parseQuantity(body.shares);
  if (!symbol || (side !== "BUY" && side !== "SELL") || shares === null) {
    throw fail(400, "Invalid trade parameters");
  }

  // Limit orders that have reached their price fill first, as they would have.
  await syncLimitOrders(user.id);

  const db = await getDb();
  const settings = await getSettings(db, user.id);
  // Crypto is always open; other symbols trade on their own market's hours.
  const market = await marketOpenNow(symbol);
  if (!market.isOpen) throw fail(400, market.reason, { marketClosed: true });

  // Buys must be on the account's market; sells may liquidate holdings from another.
  if (side === "BUY") {
    const wrongMarket = symbolMarketError(symbol, settings.market);
    if (wrongMarket) throw fail(400, wrongMarket);
  }

  const quote = await liveQuote(symbol);
  if (!quote) throw fail(400, `No live price for ${symbol} right now. Try again in a moment.`);
  const cannotBuy = side === "BUY" ? cannotBuyReason(quote) : null;
  if (cannotBuy) throw fail(400, cannotBuy);
  const name = clip(String(body.name || quote.name), 200);

  const fx = await loadFx();
  try {
    const fill = await applyFill(db, {
      userId: user.id,
      symbol,
      side,
      shares,
      price: quote.price,
      currency: quote.currency,
      name,
      fx,
    });
    return json({ trade: tradeToDict(fill.trade), buyingPower: num(fill.buyingPower), ...NO_REWARDS }, 201);
  } catch (err) {
    if (err instanceof TradeRejected) return json(rejectionBody(err), 400);
    throw err;
  }
});
