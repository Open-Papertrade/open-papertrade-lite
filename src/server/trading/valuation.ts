/**
 * Portfolio valuation at market prices, in each account's own currency.
 *
 * Buying power is held in the account's currency. Each holding is priced in
 * its own currency and converted. Money set aside for pending BUY limit
 * orders still belongs to the account, so it counts toward its value.
 * `contributed` is what the account was given (its starting balance), and
 * returns are measured against it.
 */
import type Decimal from "decimal.js";
import { and, asc, eq, gt, inArray } from "drizzle-orm";
import { getDb } from "../db";
import { holdings, limitOrders, userSettings, type HoldingRow, type User } from "../db/schema";
import { CENT, ZERO, dec, quantize } from "./decimal";
import { FxUnavailable, accountCurrency, loadFx, normalize, type Fx } from "./fx";
import { limitReservation } from "./limit-orders";
import { cachedQuotes, type Quote } from "./quotes";

export class Valuation {
  cash: Decimal = ZERO; // buying power
  reserved: Decimal = ZERO; // set aside for pending BUY limit orders
  allocated: Decimal = ZERO; // copy trading, which the lite app doesn't have
  holdingsValue: Decimal = ZERO; // at market prices, converted to `currency`
  costBasis: Decimal = ZERO; // what the holdings cost, converted to `currency`
  contributed: Decimal = ZERO; // the starting balance, plus transfers from friends, less transfers to them
  pricesMissing: string[] = []; // valued at cost: no price available
  positions = new Map<string, Decimal>(); // symbol -> market value in `currency`

  constructor(readonly currency: string) {}

  get total(): Decimal {
    return this.cash.plus(this.reserved).plus(this.allocated).plus(this.holdingsValue);
  }

  get pnl(): Decimal {
    return this.total.minus(this.contributed);
  }

  get returnPct(): number {
    if (this.contributed.lte(0)) return 0;
    return this.pnl.div(this.contributed).times(100).toNumber();
  }
}

export type Account = Pick<User, "id" | "buyingPower" | "initialBalance">;

/**
 * Values many accounts with a handful of queries and one bulk quote call.
 * Pass `quotes` to price with quotes you already have (an empty map values
 * holdings at cost); otherwise they're fetched, from the quote cache where possible.
 */
export async function valueAccounts(
  accounts: Account[],
  opts: { quotes?: Map<string, Quote>; fx?: Fx } = {},
): Promise<Map<string, Valuation>> {
  const ids = accounts.map((a) => a.id);
  const valuations = new Map<string, Valuation>();
  if (ids.length === 0) return valuations;
  const db = await getDb();

  const settingsRows = await db
    .select({ userId: userSettings.userId, currency: userSettings.currency })
    .from(userSettings)
    .where(inArray(userSettings.userId, ids));
  const currencies = new Map(settingsRows.map((s) => [s.userId, accountCurrency(s)]));

  const held = new Map<string, HoldingRow[]>();
  const holdingRows = await db
    .select()
    .from(holdings)
    .where(and(inArray(holdings.userId, ids), gt(holdings.shares, "0")))
    .orderBy(asc(holdings.symbol));
  for (const h of holdingRows) held.set(h.userId, [...(held.get(h.userId) ?? []), h]);
  const quotes = opts.quotes ?? (await cachedQuotes(holdingRows.map((h) => h.symbol)));

  const reserved = new Map<string, Decimal>();
  const orders = await db
    .select()
    .from(limitOrders)
    .where(and(inArray(limitOrders.userId, ids), eq(limitOrders.status, "PENDING"), eq(limitOrders.tradeType, "BUY")));
  for (const order of orders) reserved.set(order.userId, (reserved.get(order.userId) ?? ZERO).plus(limitReservation(order)));

  let fx = opts.fx ?? null;
  const convert = async (amount: Decimal, from: string, to: string): Promise<Decimal> => {
    if (amount.isZero() || normalize(from) === normalize(to)) return amount;
    fx ??= await loadFx();
    try {
      return amount.times(fx.rate(from, to));
    } catch (err) {
      if (!(err instanceof FxUnavailable)) throw err;
      console.error(`[valuation] no exchange rate to convert ${amount.toFixed()} ${from} to ${to}; using it unconverted`);
      return amount;
    }
  };

  for (const account of accounts) {
    const currency = currencies.get(account.id) ?? accountCurrency(null);
    const v = new Valuation(currency);
    v.cash = dec(account.buyingPower);
    v.reserved = reserved.get(account.id) ?? ZERO;
    v.contributed = quantize(dec(account.initialBalance), CENT);
    let holdingsValue = ZERO;
    let costBasis = ZERO;
    for (const h of held.get(account.id) ?? []) {
      const ownCurrency = (h.currency || "USD").toUpperCase();
      const cost = dec(h.shares).times(dec(h.avgCost));
      const quote = quotes.get(h.symbol.toUpperCase());
      let value = cost;
      let valueCurrency = ownCurrency;
      if (!quote) {
        v.pricesMissing.push(h.symbol);
      } else {
        value = dec(h.shares).times(quote.price);
        valueCurrency = quote.currency || ownCurrency;
      }
      const converted = await convert(value, valueCurrency, currency);
      v.positions.set(h.symbol, quantize(converted, CENT));
      holdingsValue = holdingsValue.plus(converted);
      costBasis = costBasis.plus(await convert(cost, ownCurrency, currency));
    }
    v.holdingsValue = quantize(holdingsValue, CENT);
    v.costBasis = quantize(costBasis, CENT);
    valuations.set(account.id, v);
  }
  return valuations;
}

export async function valueAccount(
  account: Account,
  opts: { quotes?: Map<string, Quote>; fx?: Fx } = {},
): Promise<Valuation> {
  return (await valueAccounts([account], opts)).get(account.id)!;
}
