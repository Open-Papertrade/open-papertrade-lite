/**
 * Market data from Yahoo Finance (yahoo-finance2), cached in the database.
 * The contract trading, the jobs and the routes code against; the work is
 * done in the modules next to it.
 */
import { getIntradayBars as intradayBars } from "./history";
import { symbolMarketStatus } from "./hours";
import { lookupQuotes, normalizeSymbol, type Lookup } from "./quotes";
import type { IntradayBar, MarketOpen, StockQuote, StockServiceResult } from "./types";
import { PROVIDER } from "./yahoo";

export { getHistoricalData, firstTradeDate, historyToDict } from "./history";
export { isSymbolValidForMarket, marketForSymbol, marketStatus, symbolMarketStatus } from "./hours";
export { isIndexSymbol } from "./yahoo";

function toResult(symbol: string, found: Lookup | undefined): StockServiceResult {
  if (found?.entry) {
    return { quote: found.entry.quote, success: true, primaryUsed: false, errors: [], cached: found.cached };
  }
  return {
    quote: null,
    success: false,
    primaryUsed: false,
    errors: [{ provider: PROVIDER, errorType: "no_data", message: `No data returned for ${symbol}` }],
    cached: false,
  };
}

/** A quote; cached for the quote TTL unless `skipCache`. Never throws for Yahoo trouble: the result says it failed. */
export async function getQuote(symbol: string, opts: { skipCache?: boolean } = {}): Promise<StockServiceResult> {
  const s = normalizeSymbol(symbol);
  const found = await lookupQuotes([s], Boolean(opts.skipCache));
  return toResult(s, found.get(s));
}

/** Quotes for many symbols, keyed by upper-cased symbol. */
export async function getQuotes(
  symbols: string[],
  opts: { skipCache?: boolean } = {},
): Promise<Record<string, StockServiceResult>> {
  const wanted = [...new Set(symbols.map(normalizeSymbol).filter(Boolean))];
  const found = await lookupQuotes(wanted, Boolean(opts.skipCache));
  const results: Record<string, StockServiceResult> = {};
  for (const s of wanted) results[s] = toResult(s, found.get(s));
  return results;
}

/**
 * Regular-session intraday bars that start in [from, to), oldest first, for
 * checking whether a limit price was touched. 1-minute bars for the last 29
 * days, 5-minute bars up to 59 days back, hourly bars up to two years back.
 * A bar that started before `from` is left out. The newest one may still be
 * forming: to check it again, pass its `time` as the next `from` (not `to`).
 * Throws when Yahoo can't be reached.
 */
export async function getIntradayBars(symbol: string, from: Date, to: Date): Promise<IntradayBar[]> {
  return intradayBars(symbol, from, to);
}

/**
 * Whether the symbol's market is open now (crypto always is). Holidays and
 * early closes come from Yahoo; a `now` far from the clock uses the schedule only.
 */
export async function marketOpenNow(symbol: string, now?: Date): Promise<MarketOpen> {
  return symbolMarketStatus(symbol, now);
}

/** The JSON shape of a quote, as Django's StockQuote.to_dict(). */
export function quoteToDict(q: StockQuote): Record<string, unknown> {
  return {
    symbol: q.symbol,
    price: q.price,
    change: q.change,
    changePercent: q.changePercent,
    high: q.high,
    low: q.low,
    open: q.open,
    previousClose: q.previousClose,
    volume: q.volume,
    timestamp: q.timestamp,
    name: q.name,
    provider: q.provider,
    currency: q.currency,
    type: q.assetType,
  };
}

/** The JSON shape of a service result, as Django's StockServiceResult.to_dict(). */
export function resultToDict(r: StockServiceResult): Record<string, unknown> {
  return {
    data: r.quote ? quoteToDict(r.quote) : null,
    success: r.success,
    primaryUsed: r.primaryUsed,
    errors: r.errors.map((e) => ({ provider: e.provider, errorType: e.errorType, message: e.message })),
    cached: r.cached,
  };
}
