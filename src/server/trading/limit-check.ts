/**
 * Filling limit orders without a worker watching prices.
 *
 * Each check reads the price bars that start at or after the point the order
 * was last checked from (`checked_through`, or when it was placed). The first
 * bar whose low reached a BUY's limit (or whose high reached a SELL's) fills
 * the order, as of that bar's start: at the limit price, or at the bar's open
 * when it opened past the limit (the better price). A bar that started before
 * the order was placed is never used: it may hold prices from before the
 * order existed.
 *
 * When nothing touched the limit, `checked_through` moves to the start of the
 * last bar read, not its end: that bar may still have been forming, so the
 * next check reads it again in full. When the bars can't be read (Yahoo is
 * down), the order waits as it is.
 *
 * The check runs for one account at the start of the requests that show or
 * change its portfolio (`syncLimitOrders`), and for everyone from the
 * scheduled tick.
 */
import type Decimal from "decimal.js";
import { and, asc, eq, lte, sql } from "drizzle-orm";
import { getDb } from "../db";
import { cacheEntries, limitOrders, type LimitOrderRow } from "../db/schema";
import { getIntradayBars } from "../market/service";
import type { IntradayBar } from "../market/types";
import type { Deadline } from "./deadline";
import { PRICE_STEP, ROUND_HALF_UP, dec, quantize } from "./decimal";
import { loadFx, type Fx } from "./fx";
import { closeLimitOrder, fillPendingOrder } from "./limit-orders";
import { MINOR_UNIT_CURRENCIES, rawQuotes } from "./quotes";

/** Symbols whose bars are fetched at once. */
const PARALLEL_SYMBOLS = 4;

export type LimitCheckCounts = Partial<Record<"filled" | "expired" | "cancelled" | "errors" | "deferred", number>>;

/** A bar in the stock's main currency unit, as decimals. */
interface Bar {
  time: Date;
  open: Decimal;
  high: Decimal;
  low: Decimal;
}

interface Plan {
  order: LimitOrderRow;
  touch?: { time: Date; price: Decimal };
  /** Where the next check starts reading, when nothing touched the limit. */
  checkedThrough?: Date;
  overdue: boolean;
}

/**
 * Checks pending limit orders against the price bars since their last check:
 * fills those whose limit was reached, expires overdue ones and records how
 * far each was checked. `userId` limits it to one account. Stops starting new
 * symbols once `deadline` has passed; the orders left are counted as deferred.
 */
export async function checkLimitOrders(
  opts: { userId?: string; now?: Date; deadline?: Deadline } = {},
): Promise<LimitCheckCounts> {
  const now = opts.now ?? new Date();
  const db = await getDb();
  const conditions = [eq(limitOrders.status, "PENDING")];
  if (opts.userId) conditions.push(eq(limitOrders.userId, opts.userId));
  const pending = await db
    .select()
    .from(limitOrders)
    .where(and(...conditions))
    .orderBy(asc(limitOrders.createdAt));
  if (pending.length === 0) return {};

  const bySymbol = new Map<string, LimitOrderRow[]>();
  for (const order of pending) {
    const symbol = order.symbol.toUpperCase();
    bySymbol.set(symbol, [...(bySymbol.get(symbol) ?? []), order]);
  }

  const counts: Required<LimitCheckCounts> = { filled: 0, expired: 0, cancelled: 0, errors: 0, deferred: 0 };
  let fx: Fx | null = null;
  const symbols = [...bySymbol.keys()];

  for (let i = 0; i < symbols.length; i += PARALLEL_SYMBOLS) {
    if (opts.deadline?.passed()) {
      for (const symbol of symbols.slice(i)) counts.deferred += bySymbol.get(symbol)!.length;
      break;
    }
    const chunk = symbols.slice(i, i + PARALLEL_SYMBOLS);
    // Network first, in parallel; the database work after it, one order at a time.
    const units = await unitsPerMainUnit(chunk.filter((s) => needsBars(bySymbol.get(s)!, now)));
    const barsBySymbol = await Promise.all(
      chunk.map((symbol) => readBars(symbol, bySymbol.get(symbol)!, now, units.get(symbol))),
    );

    for (const [index, symbol] of chunk.entries()) {
      const bars = barsBySymbol[index];
      const orders = bySymbol.get(symbol)!;
      if (bars === null) continue; // no bars to judge by: the orders wait as they are
      // Fill in the order the limits were reached, so the earlier fill comes first.
      const plans = orders.map((order) => plan(order, bars, now));
      plans.sort((a, b) => (a.touch?.time.getTime() ?? Infinity) - (b.touch?.time.getTime() ?? Infinity));
      for (const p of plans) {
        try {
          if (p.touch) {
            fx ??= await loadFx();
            const result = await fillPendingOrder(p.order.id, p.touch.price, p.touch.time, fx);
            if (result.status === "filled" || result.status === "cancelled") counts[result.status] += 1;
            if (result.status === "cancelled") {
              console.info(`[trading] cancelled limit order ${p.order.id}: ${result.reason}`);
            }
          } else if (p.overdue) {
            if (await closeLimitOrder(p.order.id, "EXPIRED")) counts.expired += 1;
          } else if (p.checkedThrough) {
            await advanceCheckedThrough(p.order.id, p.checkedThrough);
          }
        } catch (err) {
          console.error(`[trading] checking limit order ${p.order.id} failed:`, err);
          counts.errors += 1;
        }
      }
    }
  }

  return Object.fromEntries(Object.entries(counts).filter(([, n]) => n > 0));
}

/** Where an order's unread bars start, and where they end (now, or when it expired). */
function window(order: LimitOrderRow, now: Date): { from: Date; to: Date } {
  const from = order.checkedThrough ?? order.createdAt;
  const to = order.expiresAt && order.expiresAt < now ? order.expiresAt : now;
  return { from, to };
}

function needsBars(orders: LimitOrderRow[], now: Date): boolean {
  return orders.some((o) => {
    const { from, to } = window(o, now);
    return from < to;
  });
}

/**
 * How many quote units make one main unit of the symbol's currency (100 for
 * a London stock quoted in pence, else 1); left out when no quote answers,
 * since bars in pence read as pounds would fill at a hundred times the price.
 */
async function unitsPerMainUnit(symbols: string[]): Promise<Map<string, number>> {
  const results = await rawQuotes(symbols);
  const units = new Map<string, number>();
  for (const [symbol, result] of results) {
    if (!result.success || !result.quote) continue;
    units.set(symbol, MINOR_UNIT_CURRENCIES[String(result.quote.currency || "").trim()] ? 100 : 1);
  }
  return units;
}

/**
 * The symbol's bars starting from the earliest unread point, oldest first;
 * [] when none are needed; null when they (or the quote unit) can't be read.
 */
async function readBars(
  symbol: string,
  orders: LimitOrderRow[],
  now: Date,
  units: number | undefined,
): Promise<Bar[] | null> {
  if (!needsBars(orders, now)) return [];
  if (units === undefined) return null;
  const from = new Date(Math.min(...orders.map((o) => window(o, now).from.getTime())));
  let raw: IntradayBar[];
  try {
    raw = await getIntradayBars(symbol, from, now);
  } catch (err) {
    console.error(`[trading] price bars for ${symbol} failed:`, err);
    return null;
  }
  const bars: Bar[] = [];
  for (const b of raw) {
    if (![b.open, b.high, b.low].every((v) => Number.isFinite(v) && v > 0)) continue;
    const scale = (v: number) => quantize(dec(String(v)).div(units), PRICE_STEP, ROUND_HALF_UP);
    bars.push({ time: new Date(b.time), open: scale(b.open), high: scale(b.high), low: scale(b.low) });
  }
  return bars.sort((a, b) => a.time.getTime() - b.time.getTime());
}

function plan(order: LimitOrderRow, allBars: Bar[], now: Date): Plan {
  const { from, to } = window(order, now);
  const overdue = order.expiresAt !== null && order.expiresAt <= now;
  const bars = allBars.filter((b) => b.time >= from && b.time < to);
  const limit = dec(order.limitPrice);
  const isBuy = order.tradeType === "BUY";

  for (const bar of bars) {
    if (isBuy ? bar.low.lte(limit) : bar.high.gte(limit)) {
      const openedPast = isBuy ? bar.open.lt(limit) : bar.open.gt(limit);
      return { order, overdue, touch: { time: bar.time, price: openedPast ? bar.open : limit } };
    }
  }

  // The last bar may still be forming and yet reach the limit: start there next time.
  const last = bars.at(-1);
  return last ? { order, overdue, checkedThrough: last.time } : { order, overdue };
}

async function advanceCheckedThrough(orderId: string, through: Date): Promise<void> {
  const db = await getDb();
  await db
    .update(limitOrders)
    .set({ checkedThrough: through })
    .where(
      and(
        eq(limitOrders.id, orderId),
        eq(limitOrders.status, "PENDING"),
        sql`(${limitOrders.checkedThrough} is null or ${limitOrders.checkedThrough} < ${through})`,
      ),
    );
}

// ---------------------------------------------------------------------------
// One account, on its own requests
// ---------------------------------------------------------------------------

const SYNC_EVERY_SECONDS = 30;
/** How long a request waits for a check another request started. */
const WAIT_FOR_OTHER_MS = 8000;
const POLL_MS = 200;

type ClaimState = { state: "running" | "done" };

/**
 * Runs `checkLimitOrders` for one account when it has pending orders, at
 * most once every 30 seconds. Requests that arrive while another is checking
 * (the app loads profile, holdings and orders together) wait for it to finish,
 * so they all answer with the orders' new state. Never throws: a failed check
 * is logged and the request carries on. Returns true when orders may have
 * changed since the caller read the account (reload it then).
 */
export async function syncLimitOrders(userId: string, now: Date = new Date()): Promise<boolean> {
  const db = await getDb();
  const [pending] = await db
    .select({ id: limitOrders.id })
    .from(limitOrders)
    .where(and(eq(limitOrders.userId, userId), eq(limitOrders.status, "PENDING")))
    .limit(1);
  if (!pending) return false;

  const key = `limit-check:${userId}`;
  try {
    if (await claim(key, now)) {
      try {
        await checkLimitOrders({ userId, now });
      } finally {
        await db.update(cacheEntries).set({ value: { state: "done" } satisfies ClaimState }).where(eq(cacheEntries.key, key));
      }
      return true;
    }
    return await waitForOther(key);
  } catch (err) {
    console.error(`[trading] limit-order check for ${userId} failed:`, err);
    return false;
  }
}

/** Takes the check for this account, unless one started in the last 30 seconds. */
async function claim(key: string, now: Date): Promise<boolean> {
  const db = await getDb();
  const expiresAt = new Date(now.getTime() + SYNC_EVERY_SECONDS * 1000);
  const value: ClaimState = { state: "running" };
  const rows = await db
    .insert(cacheEntries)
    .values({ key, value, expiresAt })
    .onConflictDoUpdate({ target: cacheEntries.key, set: { value, expiresAt }, setWhere: lte(cacheEntries.expiresAt, now) })
    .returning({ key: cacheEntries.key });
  return rows.length > 0;
}

/** Waits while another request's check is running. True when it waited and saw that check finish. */
async function waitForOther(key: string): Promise<boolean> {
  const db = await getDb();
  const giveUp = Date.now() + WAIT_FOR_OTHER_MS;
  let waited = false;
  for (;;) {
    const [row] = await db.select().from(cacheEntries).where(eq(cacheEntries.key, key)).limit(1);
    const state = (row?.value as ClaimState | undefined)?.state;
    if (state !== "running") return waited && state === "done";
    if (!row || row.expiresAt.getTime() <= Date.now() || Date.now() >= giveUp) return false;
    waited = true;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}
