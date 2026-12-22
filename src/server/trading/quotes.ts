/**
 * Prices for trading, from the market service. Prices are decimals in the
 * stock's main currency unit: a London quote of 150 pence becomes 1.50 GBP.
 */
import type Decimal from "decimal.js";
import { getQuote, getQuotes } from "../market/service";
import type { StockServiceResult } from "../market/types";
import { PRICE_STEP, ROUND_HALF_UP, clip, quantize } from "./decimal";
import { normalize } from "./fx";
import { parsePrice } from "./parse";

export interface Quote {
  symbol: string;
  price: Decimal;
  currency: string;
  name: string;
  assetType: string;
}

// Some exchanges quote in hundredths of the currency (London in pence).
export const MINOR_UNIT_CURRENCIES: Readonly<Record<string, string>> = {
  GBp: "GBP",
  GBX: "GBP",
  ZAc: "ZAR",
  ILA: "ILS",
};

/** Why this can't be bought, or null when it can. An index is a number to watch, not a thing to own. */
export function cannotBuyReason(quote: Quote): string | null {
  if (quote.assetType === "INDEX") {
    return `${quote.symbol} is a market index, so it can't be bought. Buy a stock, or a fund that tracks the index.`;
  }
  return null;
}

export function quoteFromResult(symbol: string, result: StockServiceResult | null | undefined): Quote | null {
  const quote = result?.quote;
  if (!result?.success || !quote) return null;
  let price = parsePrice(quote.price);
  if (price === null) return null;
  let currency = String(quote.currency || "USD").trim();
  const main = MINOR_UNIT_CURRENCIES[currency];
  if (main) {
    price = quantize(price.div(100), PRICE_STEP, ROUND_HALF_UP);
    currency = main;
    if (price.lte(0)) return null;
  }
  return {
    symbol: symbol.toUpperCase(),
    price,
    currency: normalize(currency),
    name: clip(quote.name || symbol.toUpperCase(), 200),
    assetType: String(quote.assetType || "EQUITY").toUpperCase(),
  };
}

/** A fresh quote for pricing a fill. Skips the quote cache. */
export async function liveQuote(symbol: string): Promise<Quote | null> {
  try {
    return quoteFromResult(symbol, await getQuote(symbol, { skipCache: true }));
  } catch (err) {
    console.error(`[trading] live quote failed for ${symbol}:`, err);
    return null;
  }
}

/** A quote that may be up to the cache's age. For checks, never for fills. */
export async function cachedQuote(symbol: string): Promise<Quote | null> {
  try {
    return quoteFromResult(symbol, await getQuote(symbol));
  } catch (err) {
    console.error(`[trading] quote failed for ${symbol}:`, err);
    return null;
  }
}

/** Quotes for many symbols, from the cache where possible. Missing symbols are left out. */
export async function cachedQuotes(symbols: Iterable<string>): Promise<Map<string, Quote>> {
  const results = await rawQuotes(symbols);
  const quotes = new Map<string, Quote>();
  for (const [symbol, result] of results) {
    const quote = quoteFromResult(symbol, result);
    if (quote) quotes.set(symbol, quote);
  }
  return quotes;
}

/** The market service's results for many symbols, keyed by upper-cased symbol; empty when it fails. */
export async function rawQuotes(symbols: Iterable<string>): Promise<Map<string, StockServiceResult>> {
  const wanted = [...new Set([...symbols].filter(Boolean).map((s) => s.toUpperCase()))].sort();
  const found = new Map<string, StockServiceResult>();
  if (wanted.length === 0) return found;
  try {
    const results = await getQuotes(wanted);
    for (const symbol of wanted) {
      const result = results[symbol];
      if (result) found.set(symbol, result);
    }
  } catch (err) {
    console.error(`[trading] bulk quote failed for ${wanted.join(",")}:`, err);
  }
  return found;
}
