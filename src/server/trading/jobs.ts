/**
 * The scheduled jobs, run by /api/cron/tick.
 *
 * Every job is safe to run again, or from two places at once: before changing
 * anything it re-checks the row under a lock or with a conditional update.
 * Each returns a small object of counts. Each stops starting new work once the
 * tick's deadline has passed; what's left is picked up by the next tick.
 */
import { and, asc, eq, exists, gt, inArray, notExists } from "drizzle-orm";
import { getDb } from "../db";
import { holdings, portfolioSnapshots, priceAlerts, trades, users, userSettings } from "../db/schema";
import { pruneCache } from "../cache";
import { pruneThrottles } from "../auth/throttle";
import { sendPriceAlertEmail } from "../email";
import { Deadline } from "./deadline";
import { dec, sqlNum } from "./decimal";
import { checkLimitOrders } from "./limit-check";
import { cachedQuotes } from "./quotes";
import { valueAccounts } from "./valuation";

type Counts = Record<string, number | string>;

const ALERT_BATCH = 200;
const SNAPSHOT_BATCH = 200;
/** New York time after which the day's snapshots are taken: after the US close (India's closes earlier). */
const SNAPSHOT_AFTER_MINUTES = 16 * 60 + 30;

function bump(counts: Record<string, number>, key: string): void {
  counts[key] = (counts[key] ?? 0) + 1;
}

/**
 * Triggers alerts whose price crossed the target, turns them off, and emails
 * the owner when their price-alert notifications are on (and email is set up).
 * The alert is marked triggered either way, so the app shows it.
 */
export async function checkPriceAlerts(opts: { now?: Date; appUrl: string; deadline?: Deadline }): Promise<Counts> {
  const now = opts.now ?? new Date();
  const db = await getDb();
  const alerts = await db
    .select({ alert: priceAlerts, email: users.email, name: users.name, notify: userSettings.notifyPriceAlerts })
    .from(priceAlerts)
    .innerJoin(users, eq(users.id, priceAlerts.userId))
    .leftJoin(userSettings, eq(userSettings.userId, priceAlerts.userId))
    .where(and(eq(priceAlerts.enabled, true), eq(priceAlerts.triggered, false)))
    .orderBy(asc(priceAlerts.createdAt));
  if (alerts.length === 0) return {};

  const counts: Record<string, number> = {};
  for (let start = 0; start < alerts.length; start += ALERT_BATCH) {
    if (opts.deadline?.passed()) {
      counts.deferred = alerts.length - start;
      break;
    }
    const batch = alerts.slice(start, start + ALERT_BATCH);
    const quotes = await cachedQuotes(batch.map((a) => a.alert.symbol));
    for (const { alert, email, name, notify } of batch) {
      const quote = quotes.get(alert.symbol.toUpperCase());
      if (!quote) continue;
      const target = dec(alert.targetPrice);
      const crossed = alert.condition === "above" ? quote.price.gte(target) : quote.price.lte(target);
      if (!crossed) continue;
      const claimed = await db
        .update(priceAlerts)
        .set({ triggered: true, enabled: false, triggeredAt: now, triggeredPrice: sqlNum(quote.price) })
        .where(and(eq(priceAlerts.id, alert.id), eq(priceAlerts.enabled, true), eq(priceAlerts.triggered, false)))
        .returning({ id: priceAlerts.id });
      if (claimed.length === 0) continue; // turned off, or triggered by another run, in the meantime
      bump(counts, "triggered");
      // No settings row: the default is on.
      if (notify ?? true) {
        const sent = await sendPriceAlertEmail({
          to: email,
          name,
          symbol: alert.symbol,
          condition: alert.condition === "below" ? "below" : "above",
          targetPrice: target.toFixed(),
          price: quote.price.toFixed(),
          currency: quote.currency,
          appUrl: opts.appUrl,
        });
        bump(counts, sent ? "emailed" : "email_skipped");
        if (!sent) console.info(`[jobs] alert ${alert.id} triggered; no email sent`);
      }
    }
  }
  return counts;
}

/** The New York date ("YYYY-MM-DD") and minutes past midnight there. */
export function newYorkClock(now: Date): { date: string; minutes: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

/**
 * Records each trader's portfolio value for today (New York date), once a day.
 * Runs after 4:30 PM New York time, when the US market has closed (unless
 * `force`). Accounts already recorded today are skipped, so running it again
 * changes nothing. Accounts that have never traded are left out.
 */
export async function takePortfolioSnapshots(opts: { now?: Date; force?: boolean; deadline?: Deadline } = {}): Promise<Counts> {
  const now = opts.now ?? new Date();
  const clock = newYorkClock(now);
  if (!opts.force && clock.minutes < SNAPSHOT_AFTER_MINUTES) return {};
  const db = await getDb();

  let created = 0;
  let deferred = false;
  for (;;) {
    if (opts.deadline?.passed()) {
      deferred = true;
      break;
    }
    // Each batch leaves out the accounts just recorded, so it moves on by itself.
    const batch = await db
      .select({ id: users.id, buyingPower: users.buyingPower, initialBalance: users.initialBalance })
      .from(users)
      .where(
        and(
          exists(db.select({ one: trades.id }).from(trades).where(eq(trades.userId, users.id))),
          notExists(
            db
              .select({ one: portfolioSnapshots.id })
              .from(portfolioSnapshots)
              .where(and(eq(portfolioSnapshots.userId, users.id), eq(portfolioSnapshots.date, clock.date))),
          ),
        ),
      )
      .orderBy(asc(users.id))
      .limit(SNAPSHOT_BATCH);
    if (batch.length === 0) break;

    const symbols = await db
      .selectDistinct({ symbol: holdings.symbol })
      .from(holdings)
      .where(and(inArray(holdings.userId, batch.map((u) => u.id)), gt(holdings.shares, "0")));
    const quotes = await cachedQuotes(symbols.map((s) => s.symbol));
    const valuations = await valueAccounts(batch, { quotes });
    const rows = batch.map((user) => {
      const v = valuations.get(user.id)!;
      return {
        userId: user.id,
        date: clock.date,
        currency: v.currency,
        cash: sqlNum(v.cash),
        reserved: sqlNum(v.reserved),
        allocated: sqlNum(v.allocated),
        holdingsValue: sqlNum(v.holdingsValue),
        costBasis: sqlNum(v.costBasis),
        totalValue: sqlNum(v.total),
        contributed: sqlNum(v.contributed),
        pricesMissing: v.pricesMissing,
        createdAt: now,
      };
    });
    const inserted = await db
      .insert(portfolioSnapshots)
      .values(rows)
      .onConflictDoNothing({ target: [portfolioSnapshots.userId, portfolioSnapshots.date] })
      .returning({ id: portfolioSnapshots.id });
    created += inserted.length;
    if (batch.length < SNAPSHOT_BATCH) break;
  }

  if (created === 0 && !deferred) return {};
  const counts: Counts = { snapshots: created, date: clock.date };
  if (deferred) counts.deferred = 1;
  return counts;
}

export interface TickResult {
  limitOrders: Counts;
  priceAlerts: Counts;
  snapshots: Counts;
  cachePruned: number;
  /** True when time ran short and some work was left for the next tick. */
  stoppedEarly: boolean;
  ms: number;
}

/**
 * One scheduled tick: limit orders first (they move money), then price
 * alerts, the daily snapshots and the cache clean-up. Work stops being started
 * once `budgetMs` has passed, so the tick ends within the host's time limit.
 */
export async function runTick(opts: { appUrl: string; now?: Date; budgetMs?: number }): Promise<TickResult> {
  const started = Date.now();
  const deadline = new Deadline(opts.budgetMs ?? 45_000);
  const now = opts.now ?? new Date();

  const run = async (name: string, job: () => Promise<Counts>): Promise<Counts> => {
    if (deadline.passed()) return { skipped: 1 };
    try {
      return await job();
    } catch (err) {
      console.error(`[jobs] ${name} failed:`, err);
      return { error: err instanceof Error ? err.message : String(err) };
    }
  };

  const limitOrders = await run("limit orders", () => checkLimitOrders({ now, deadline }) as Promise<Counts>);
  const alerts = await run("price alerts", () => checkPriceAlerts({ now, appUrl: opts.appUrl, deadline }));
  const snapshots = await run("snapshots", () => takePortfolioSnapshots({ now, deadline }));
  let cachePruned = 0;
  try {
    cachePruned = await pruneCache();
    await pruneThrottles();
  } catch (err) {
    console.error("[jobs] pruning the cache failed:", err);
  }
  const stoppedEarly = [limitOrders, alerts, snapshots].some((c) => "deferred" in c || "skipped" in c);
  return { limitOrders, priceAlerts: alerts, snapshots, cachePruned, stoppedEarly, ms: Date.now() - started };
}
