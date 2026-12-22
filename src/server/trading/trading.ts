/**
 * Order execution: one path for every fill. Market orders and limit-order
 * fills both move cash and shares through `applyFill`, and prices always come
 * from the server (a quote, or a price bar): a client says what it wants to
 * trade, never at what price.
 *
 * Cash is held in the account's currency; a stock is priced in its own. When
 * they differ, the cost or proceeds are converted (see fx.ts): a dollar
 * account buying 6,678 rupees of an Indian stock pays about 84 dollars.
 * `trades.total` stays in the stock's currency and `trades.settled_amount`
 * records what the account paid or received.
 */
import type Decimal from "decimal.js";
import { and, eq } from "drizzle-orm";
import type { Queryable, Tx } from "../db";
import { holdings, trades, users, userSettings, type HoldingRow, type TradeRow, type User } from "../db/schema";
import { PRICE_STEP, ROUND_HALF_UP, ZERO, clip, dec, num, quantize, sqlNum, type Rounding } from "./decimal";
import { CHARGE, CREDIT, FxNotTrusted, FxUnavailable, accountCurrency, normalize, type Fx } from "./fx";
import { orderTotal } from "./parse";

/** A fill that can't happen. `code` is machine-readable; `extra` carries the numbers. */
export class TradeRejected extends Error {
  constructor(
    public code: string,
    message: string,
    public extra: { cost?: Decimal; buyingPower?: Decimal; available?: Decimal; currency?: string } = {},
  ) {
    super(message);
  }
}

/** The response body for a refused order. Amounts are in the account's currency. */
export function rejectionBody(rejected: TradeRejected): Record<string, unknown> {
  const body: Record<string, unknown> = { error: rejected.message, code: rejected.code };
  const { cost, buyingPower, available, currency } = rejected.extra;
  if (cost !== undefined) body.cost = num(cost);
  if (buyingPower !== undefined) body.buyingPower = num(buyingPower);
  if (available !== undefined) body.available = num(available);
  if (currency !== undefined) body.currency = currency;
  return body;
}

/** `amount` in the account's currency. Rejects the trade when no exchange rate, or no current one, is known. */
export function settle(fx: Fx, amount: Decimal, from: string, to: string, rounding: Rounding): Decimal {
  try {
    const converted = fx.convert(amount, from, to, rounding);
    fx.requireTrusted(from, to);
    return converted;
  } catch (err) {
    if (err instanceof FxUnavailable) {
      throw new TradeRejected(
        "unsupported_currency",
        `${err.currency} can't be traded yet: no exchange rate is available for it.`,
        { currency: err.currency },
      );
    }
    if (err instanceof FxNotTrusted) {
      throw new TradeRejected(
        "fx_unavailable",
        `Current exchange rates can't be fetched right now, so trades between ${normalize(from)} and ` +
          `${normalize(to)} are paused. Trades in ${normalize(to)} still work. Try again in a few minutes.`,
        { currency: normalize(from) },
      );
    }
    throw err;
  }
}

/** The user row, locked until the transaction ends. */
export async function lockUser(tx: Tx, userId: string): Promise<User> {
  const [user] = await tx.select().from(users).where(eq(users.id, userId)).for("update");
  if (!user) throw new Error(`user ${userId} not found`);
  return user;
}

/** The account's currency, read inside a transaction (missing settings: dollars). */
export async function cashCurrencyOf(tx: Tx, userId: string): Promise<string> {
  const [row] = await tx.select({ currency: userSettings.currency }).from(userSettings).where(eq(userSettings.userId, userId)).limit(1);
  return accountCurrency(row);
}

export interface FillRequest {
  userId: string;
  symbol: string;
  side: string;
  shares: Decimal;
  /** The stock's price, in `currency`. */
  price: Decimal;
  currency: string;
  name: string;
  /** Buying power already set aside for this fill (a limit order's reservation), in the account's currency. */
  prepaid?: Decimal;
  /** When the fill happened (a limit order filled by a past price bar); default now. */
  executedAt?: Date;
  fx: Fx;
}

export interface Fill {
  trade: TradeRow;
  /** Buying power after the fill. */
  buyingPower: Decimal;
  /** null once a sell closes the position. */
  holding: HoldingRow | null;
}

/**
 * Moves cash and shares for one fill under the user's row lock, and records
 * the trade. Runs in its own transaction, or in a savepoint when given one, so
 * a rejection changes nothing. Throws TradeRejected when the fill can't happen.
 */
export async function applyFill(db: Queryable, request: FillRequest): Promise<Fill> {
  const side = request.side.toUpperCase();
  const symbol = request.symbol.toUpperCase();
  if (side !== "BUY" && side !== "SELL") throw new TradeRejected("invalid_side", "side must be BUY or SELL.");
  const price = quantize(dec(request.price), PRICE_STEP, ROUND_HALF_UP);
  const prepaid = dec(request.prepaid ?? ZERO);
  const executedAt = request.executedAt ?? new Date();
  const { fx } = request;

  return db.transaction(async (tx) => {
    // Lock order: limit order (when filling one), then user, then holding.
    const user = await lockUser(tx, request.userId);
    const cashCurrency = await cashCurrencyOf(tx, user.id);
    const buyingPower = dec(user.buyingPower);
    const shares = dec(request.shares);
    let currency = normalize(request.currency);
    let name = request.name;
    let total: Decimal;
    let settled: Decimal;
    let cashAfter: Decimal;
    let holding: HoldingRow | null;

    const [held] = await tx
      .select()
      .from(holdings)
      .where(and(eq(holdings.userId, user.id), eq(holdings.symbol, symbol)))
      .for("update");

    if (side === "BUY") {
      total = orderTotal(shares, price);
      settled = settle(fx, total, currency, cashCurrency, CHARGE); // what the account pays
      if (total.lte(0) || settled.lte(0)) {
        throw new TradeRejected("too_small", `${shares.toFixed()} ${symbol} is worth less than one cent.`);
      }
      const available = buyingPower.plus(prepaid);
      if (settled.gt(available)) {
        throw new TradeRejected("insufficient_buying_power", "Insufficient buying power", {
          cost: settled,
          buyingPower,
          currency: cashCurrency,
        });
      }
      cashAfter = available.minus(settled);
      const heldShares = held ? dec(held.shares) : ZERO;
      const heldCost = held ? dec(held.avgCost) : ZERO;
      const newShares = heldShares.plus(shares);
      const avgCost = quantize(heldShares.times(heldCost).plus(total).div(newShares), PRICE_STEP);
      if (held) {
        [holding] = await tx
          .update(holdings)
          .set({ shares: sqlNum(newShares), avgCost: sqlNum(avgCost), name: held.name || clip(name, 200) })
          .where(eq(holdings.id, held.id))
          .returning();
      } else {
        [holding] = await tx
          .insert(holdings)
          .values({
            userId: user.id,
            symbol,
            name: clip(name, 200),
            shares: sqlNum(newShares),
            avgCost: sqlNum(avgCost),
            currency,
          })
          .returning();
      }
    } else {
      const heldShares = held ? dec(held.shares) : ZERO;
      if (!held || heldShares.lte(0)) throw new TradeRejected("no_position", `No holdings for ${symbol}`);
      if (shares.gt(heldShares)) throw new TradeRejected("insufficient_shares", "Insufficient shares");
      total = orderTotal(shares, price);
      currency = normalize(held.currency || currency);
      settled = settle(fx, total, currency, cashCurrency, CREDIT); // what the account receives
      cashAfter = buyingPower.plus(prepaid).plus(settled);
      name = held.name || name;
      const left = heldShares.minus(shares);
      if (left.lte(0)) {
        await tx.delete(holdings).where(eq(holdings.id, held.id));
        holding = null;
      } else {
        [holding] = await tx.update(holdings).set({ shares: sqlNum(left) }).where(eq(holdings.id, held.id)).returning();
      }
    }

    await tx
      .update(users)
      .set({ buyingPower: sqlNum(cashAfter), updatedAt: new Date() })
      .where(eq(users.id, user.id));
    const [trade] = await tx
      .insert(trades)
      .values({
        userId: user.id,
        symbol,
        name: clip(name, 200),
        tradeType: side,
        shares: sqlNum(shares),
        price: sqlNum(price),
        total: sqlNum(total),
        currency,
        settledAmount: sqlNum(settled),
        settledCurrency: cashCurrency,
        executedAt,
      })
      .returning();
    return { trade, buyingPower: cashAfter, holding };
  });
}
