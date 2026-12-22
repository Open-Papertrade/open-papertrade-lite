/**
 * Trader statistics.
 *
 *   portfolioReturn  Return on what the account was given, with holdings at
 *                    market prices (see valuation.ts).
 *   realizedProfit   Profit on sells, in US dollars so accounts in different
 *                    currencies compare. Each sell is measured against the
 *                    average price of every buy of that symbol up to the
 *                    sell's time.
 *   totalTrades      Number of trades.
 *   winRate          Share of sells above that average buy price, in percent;
 *                    null until there is a sell to judge.
 *
 * Like the Django backend, these sums are in floating point: they are
 * statistics for display, not money that moves.
 */
import { eq } from "drizzle-orm";
import { getDb } from "../db";
import { trades, type User } from "../db/schema";
import { pyRound } from "./decimal";
import { FxUnavailable, loadFx, normalize, type Fx } from "./fx";
import { valueAccount, type Valuation } from "./valuation";

const PROFIT_CURRENCY = "USD";

export interface StatsTrade {
  executedAt: Date;
  tradeType: string;
  symbol: string;
  shares: string | number;
  price: string | number;
  currency?: string | null;
}

export interface TradeStats {
  realizedProfit: number;
  realizedProfitCurrency: string;
  totalTrades: number;
  closedTrades: number;
  winRate: number | null;
}

/** Realized profit (in US dollars), trade count and win rate from one account's trades. */
export function tradeStats(list: StatsTrade[], fx: Fx | null): TradeStats {
  const sorted = [...list].sort((a, b) => a.executedAt.getTime() - b.executedAt.getTime());
  const rates = new Map<string, number | null>();
  const toUsd = (currency: string | null | undefined): number | null => {
    const code = normalize(currency);
    if (!rates.has(code)) {
      try {
        rates.set(code, code === PROFIT_CURRENCY ? 1 : fx ? fx.rate(code, PROFIT_CURRENCY).toNumber() : null);
      } catch (err) {
        if (!(err instanceof FxUnavailable)) throw err;
        console.warn(`[stats] no exchange rate for ${code}; its profits are left out`);
        rates.set(code, null);
      }
    }
    return rates.get(code)!;
  };

  const buyCost = new Map<string, number>(); // symbol -> sum(price * shares) of buys so far
  const buyShares = new Map<string, number>(); // symbol -> sum(shares) of buys so far
  let realizedProfit = 0;
  let totalSells = 0;
  let winningSells = 0;

  // Trades at the same moment: buys count toward sells at that moment ("up to the sell's time").
  for (let start = 0; start < sorted.length; ) {
    let end = start;
    while (end < sorted.length && sorted[end].executedAt.getTime() === sorted[start].executedAt.getTime()) end++;
    const moment = sorted.slice(start, end);
    for (const t of moment) {
      if (t.tradeType !== "BUY") continue;
      buyCost.set(t.symbol, (buyCost.get(t.symbol) ?? 0) + Number(t.price) * Number(t.shares));
      buyShares.set(t.symbol, (buyShares.get(t.symbol) ?? 0) + Number(t.shares));
    }
    for (const t of moment) {
      if (t.tradeType !== "SELL") continue;
      totalSells += 1;
      const shares = buyShares.get(t.symbol) ?? 0;
      if (shares > 0) {
        const avgBuyPrice = (buyCost.get(t.symbol) ?? 0) / shares;
        const profit = (Number(t.price) - avgBuyPrice) * Number(t.shares); // in the stock's currency
        const rate = toUsd(t.currency);
        if (rate !== null) realizedProfit += profit * rate;
        if (Number(t.price) > avgBuyPrice) winningSells += 1;
      }
    }
    start = end;
  }

  return {
    realizedProfit: pyRound(realizedProfit, 2),
    realizedProfitCurrency: PROFIT_CURRENCY,
    totalTrades: sorted.length,
    closedTrades: totalSells,
    winRate: totalSells ? pyRound((winningSells / totalSells) * 100, 1) : null,
  };
}

/** Whether any trade is in a currency other than dollars (only then are rates needed). */
export function needsRates(list: StatsTrade[]): boolean {
  return list.some((t) => t.tradeType === "SELL" && normalize(t.currency) !== PROFIT_CURRENCY);
}

/** Stats for one account: its return at market prices, and its trade stats. */
export async function computeTraderStats(
  user: Pick<User, "id" | "buyingPower" | "initialBalance">,
  valuation?: Valuation,
): Promise<TradeStats & { portfolioReturn: number }> {
  const db = await getDb();
  const v = valuation ?? (await valueAccount(user));
  const list = await db.select().from(trades).where(eq(trades.userId, user.id));
  const fx = needsRates(list) ? await loadFx() : null;
  return { portfolioReturn: pyRound(v.returnPct, 2), ...tradeStats(list, fx) };
}
