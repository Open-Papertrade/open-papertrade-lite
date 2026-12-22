/**
 * Limit orders: placing, cancelling and filling them.
 *
 * A pending BUY sets its cost at the limit price aside from buying power
 * (`reserved_amount`, in the account's currency, at the rate when it was
 * placed). When it fills, the reservation is released and the real cost, at
 * the fill price and that moment's rate, is charged.
 *
 * Fills come from two places: `tryFillLimitOrder` (the web app asking to fill
 * now, at the live price) and limit-check.ts (price bars since the last check).
 * Both go through `fillPendingOrder`.
 */
import type Decimal from "decimal.js";
import { and, eq } from "drizzle-orm";
import { getDb, type Tx } from "../db";
import { holdings, limitOrders, users, type LimitOrderRow } from "../db/schema";
import { marketOpenNow } from "../market/service";
import { ZERO, clip, dec, sqlNum } from "./decimal";
import { CHARGE, loadFx, normalize, type Fx } from "./fx";
import { orderTotal } from "./parse";
import { liveQuote } from "./quotes";
import { TradeRejected, applyFill, cashCurrencyOf, lockUser, settle, type Fill } from "./trading";

/** Buying power set aside while a BUY is pending (none for a SELL), in the account's currency. */
export function limitReservation(order: Pick<LimitOrderRow, "tradeType" | "reservedAmount" | "shares" | "limitPrice">): Decimal {
  if (order.tradeType !== "BUY") return ZERO;
  if (order.reservedAmount !== null) return dec(order.reservedAmount);
  // Placed before conversion existed: the raw total was set aside.
  return orderTotal(dec(order.shares), dec(order.limitPrice));
}

/**
 * Creates a pending limit order. A BUY sets its cost at the limit price aside
 * from buying power. Returns the order and the buying power afterwards.
 */
export async function placeLimitOrder(args: {
  userId: string;
  symbol: string;
  side: "BUY" | "SELL";
  shares: Decimal;
  limitPrice: Decimal;
  name: string;
  currency: string;
  fx: Fx;
}): Promise<{ order: LimitOrderRow; buyingPower: Decimal }> {
  const currency = normalize(args.currency);
  const db = await getDb();
  return db.transaction(async (tx) => {
    const user = await lockUser(tx, args.userId);
    let buyingPower = dec(user.buyingPower);
    let reserved: Decimal | null = null;
    if (args.side === "BUY") {
      const cashCurrency = await cashCurrencyOf(tx, user.id);
      const total = orderTotal(args.shares, args.limitPrice);
      reserved = settle(args.fx, total, currency, cashCurrency, CHARGE);
      if (total.lte(0) || reserved.lte(0)) throw new TradeRejected("too_small", "This order is worth less than one cent.");
      if (reserved.gt(buyingPower)) {
        throw new TradeRejected("insufficient_buying_power", "Insufficient buying power", {
          cost: reserved,
          buyingPower,
          currency: cashCurrency,
        });
      }
      buyingPower = buyingPower.minus(reserved);
      await tx.update(users).set({ buyingPower: sqlNum(buyingPower), updatedAt: new Date() }).where(eq(users.id, user.id));
    } else {
      const [held] = await tx
        .select({ shares: holdings.shares })
        .from(holdings)
        .where(and(eq(holdings.userId, user.id), eq(holdings.symbol, args.symbol)))
        .limit(1);
      if (!held || dec(held.shares).lte(0)) throw new TradeRejected("no_position", `No holdings for ${args.symbol}`);
      if (args.shares.gt(dec(held.shares))) throw new TradeRejected("insufficient_shares", "Insufficient shares");
    }
    const [order] = await tx
      .insert(limitOrders)
      .values({
        userId: user.id,
        symbol: args.symbol,
        name: clip(args.name, 200),
        tradeType: args.side,
        shares: sqlNum(args.shares),
        limitPrice: sqlNum(args.limitPrice),
        currency,
        reservedAmount: reserved === null ? null : sqlNum(reserved),
        createdAt: new Date(),
      })
      .returning();
    return { order, buyingPower };
  });
}

/** Gives a pending order's reservation back to the account. Call with the order row locked. */
async function releaseReservation(tx: Tx, order: LimitOrderRow): Promise<void> {
  const reserved = limitReservation(order);
  if (reserved.isZero()) return;
  const user = await lockUser(tx, order.userId);
  await tx
    .update(users)
    .set({ buyingPower: sqlNum(dec(user.buyingPower).plus(reserved)), updatedAt: new Date() })
    .where(eq(users.id, user.id));
}

/** Cancels or expires a pending order and releases its reservation. null if it wasn't pending. */
export async function closeLimitOrder(
  orderId: string,
  status: "CANCELLED" | "EXPIRED",
  userId?: string,
): Promise<LimitOrderRow | null> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const conditions = [eq(limitOrders.id, orderId), eq(limitOrders.status, "PENDING")];
    if (userId !== undefined) conditions.push(eq(limitOrders.userId, userId));
    const [order] = await tx.select().from(limitOrders).where(and(...conditions)).for("update");
    if (!order) return null;
    await releaseReservation(tx, order);
    const [closed] = await tx.update(limitOrders).set({ status }).where(eq(limitOrders.id, order.id)).returning();
    return closed;
  });
}

export type LimitFillStatus = "filled" | "waiting" | "expired" | "cancelled" | "not_pending";

/** What happened when a pending limit order was checked. */
export interface LimitFillOutcome {
  status: LimitFillStatus;
  reason: string;
  order: LimitOrderRow | null;
  fill?: Fill;
  price?: Decimal;
}

const outcome = (
  status: LimitFillStatus,
  reason: string,
  order: LimitOrderRow | null,
  extra: { fill?: Fill; price?: Decimal } = {},
): LimitFillOutcome => ({ status, reason, order, ...extra });

/**
 * Fills a pending order at `price`, as of `at`, releasing its reservation.
 *
 * A refusal cancels the order and gives the reservation back (a SELL whose
 * shares were sold some other way, or a BUY the exchange rate has made cost
 * more than the account can pay), except when exchange rates are only
 * briefly unavailable: then the order keeps waiting.
 */
export async function fillPendingOrder(
  orderId: string,
  price: Decimal,
  at: Date,
  fx: Fx,
  quoteName?: string,
): Promise<LimitFillOutcome> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const [order] = await tx.select().from(limitOrders).where(eq(limitOrders.id, orderId)).for("update");
    if (!order || order.status !== "PENDING") return outcome("not_pending", "Order not found or not pending", order ?? null);
    let fill: Fill;
    try {
      fill = await applyFill(tx, {
        userId: order.userId,
        symbol: order.symbol,
        side: order.tradeType,
        shares: dec(order.shares),
        price,
        currency: order.currency,
        name: order.name || quoteName || order.symbol,
        prepaid: limitReservation(order),
        executedAt: at,
        fx,
      });
    } catch (err) {
      if (!(err instanceof TradeRejected)) throw err;
      if (err.code === "fx_unavailable") return outcome("waiting", err.message, order, { price });
      await releaseReservation(tx, order);
      const [cancelled] = await tx
        .update(limitOrders)
        .set({ status: "CANCELLED" })
        .where(eq(limitOrders.id, order.id))
        .returning();
      return outcome("cancelled", err.message, cancelled, { price });
    }
    const [filled] = await tx
      .update(limitOrders)
      .set({ status: "FILLED", filledAt: at, checkedThrough: at })
      .where(eq(limitOrders.id, order.id))
      .returning();
    return outcome("filled", "", filled, { fill, price });
  });
}

function priceMeetsLimit(order: LimitOrderRow, price: Decimal): boolean {
  return order.tradeType === "BUY" ? price.lte(dec(order.limitPrice)) : price.gte(dec(order.limitPrice));
}

/**
 * Fills a pending order now if the live price has reached its limit and its
 * market is open. The fill uses a fresh quote.
 */
export async function tryFillLimitOrder(orderId: string, now: Date = new Date()): Promise<LimitFillOutcome> {
  const db = await getDb();
  const [order] = await db.select().from(limitOrders).where(eq(limitOrders.id, orderId)).limit(1);
  if (!order || order.status !== "PENDING") return outcome("not_pending", "Order not found or not pending", order ?? null);
  if (order.expiresAt && order.expiresAt <= now) {
    const closed = await closeLimitOrder(order.id, "EXPIRED");
    return outcome("expired", "The order expired", closed ?? order);
  }

  const market = await marketOpenNow(order.symbol, now);
  if (!market.isOpen) return outcome("waiting", market.reason, order);
  const quote = await liveQuote(order.symbol);
  if (!quote) return outcome("waiting", `No live price for ${order.symbol} right now`, order);
  if (!priceMeetsLimit(order, quote.price)) {
    return outcome("waiting", "The price has not reached the limit", order, { price: quote.price });
  }

  const fx = await loadFx();
  const result = await fillPendingOrder(order.id, quote.price, now, fx, quote.name);
  if (result.status === "filled") {
    console.info(
      `[trading] filled limit order ${order.id} ${order.tradeType} ${order.shares} ${order.symbol} @ ${quote.price.toFixed()}`,
    );
  }
  return result;
}
