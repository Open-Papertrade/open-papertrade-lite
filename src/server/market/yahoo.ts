/**
 * The Yahoo Finance client (yahoo-finance2) and the symbol rules shared by
 * quotes, charts and news. A port of backend/stocks/services/yahoo_provider.py.
 *
 * Results are read with Yahoo's schema check turned off: Yahoo adds and drops
 * fields without notice, and a quote missing some unrelated field is still a
 * good quote. Every field is read defensively instead.
 */
import YahooFinance from "yahoo-finance2";
import type { StockQuote } from "./types";

export const PROVIDER = "yahoo";

/** Names the app uses for Yahoo's index tickers. */
export const INDEX_SYMBOLS: Record<string, string> = {
  NIFTY: "^NSEI",
  NIFTY50: "^NSEI",
  SENSEX: "^BSESN",
  BANKNIFTY: "^NSEBANK",
  SPX: "^GSPC",
  SPY: "SPY",
  DJI: "^DJI",
  NASDAQ: "^IXIC",
  VIX: "^VIX",
};
// Yahoo's index tickers start with a caret, and the app shows symbols without
// it. So a search for the Sensex hands the app "BSESN", and asking for "BSESN"
// has to find "^BSESN" again.
for (const ticker of ["^NSEI", "^BSESN", "^NSEBANK", "^CNXIT", "^GSPC", "^IXIC", "^NDX", "^RUT",
  "^FTSE", "^N225", "^HSI", "^GDAXI", "^FCHI", "^STOXX50E"]) {
  INDEX_SYMBOLS[ticker.slice(1)] ??= ticker;
}

/** Exchange suffixes tried, in order, for a symbol given without one. */
export const EXCHANGE_SUFFIXES = ["", ".NS", ".BO", ".L", ".TO", ".AX", ".HK", ".SI"];

const EXCHANGE_CURRENCIES: Record<string, string> = {
  ".NS": "INR", ".BO": "INR", ".L": "GBP", ".TO": "CAD", ".AX": "AUD", ".HK": "HKD",
  ".SI": "SGD", ".T": "JPY", ".PA": "EUR", ".DE": "EUR",
};

/** True for a market index (the Sensex, the S&P 500): something to watch, not to trade. */
export function isIndexSymbol(symbol: string): boolean {
  const upper = (symbol ?? "").toUpperCase().trim();
  return upper.startsWith("^") || (INDEX_SYMBOLS[upper] ?? "").startsWith("^");
}

/** The symbol the app shows: Yahoo's, without an index's caret. */
export function displaySymbol(yahooSymbol: string): string {
  return yahooSymbol.replace(/^\^+/, "");
}

/** Whether a symbol names its exchange already (a suffix, a caret or a currency pair). */
export function isQualified(symbol: string): boolean {
  return symbol.includes(".") || symbol.startsWith("^") || symbol.includes("-");
}

/** The currency a symbol trades in, from its exchange suffix, for when Yahoo doesn't say. */
export function currencyForSymbol(yahooSymbol: string): string {
  const upper = yahooSymbol.toUpperCase();
  if (upper.includes("-USD")) return "USD";
  for (const [suffix, currency] of Object.entries(EXCHANGE_CURRENCIES)) {
    if (upper.endsWith(suffix)) return currency;
  }
  return "USD";
}

// --- The client -------------------------------------------------------------

type Client = InstanceType<typeof YahooFinance>;
let client: Client | null = null;

const quietLogger = {
  info: () => {},
  debug: () => {},
  dir: () => {},
  warn: (...args: unknown[]) => console.warn("[yahoo]", ...args),
  error: (...args: unknown[]) => console.error("[yahoo]", ...args),
};

export function yahoo(): Client {
  client ??= new YahooFinance({
    suppressNotices: ["yahooSurvey"],
    versionCheck: false,
    validation: { logErrors: false, logOptionsErrors: true },
    logger: quietLogger,
  });
  return client;
}

const UNCHECKED = { validateResult: false } as const;

// --- Raw shapes (only the fields read here) ---------------------------------

export interface YahooQuote {
  symbol?: string;
  quoteType?: string;
  marketState?: string;
  currency?: string;
  shortName?: string;
  longName?: string;
  exchange?: string;
  regularMarketPrice?: number;
  regularMarketPreviousClose?: number;
  regularMarketChange?: number;
  regularMarketChangePercent?: number;
  regularMarketDayHigh?: number;
  regularMarketDayLow?: number;
  regularMarketOpen?: number;
  regularMarketVolume?: number;
  regularMarketTime?: Date | number | string;
  exchangeTimezoneName?: string;
}

export interface YahooChartBar {
  date: Date;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  volume: number | null;
}

export interface YahooChart {
  meta: { exchangeTimezoneName?: string; gmtoffset?: number; firstTradeDate?: Date | null };
  quotes: YahooChartBar[];
}

export interface YahooSearchQuote {
  symbol?: string;
  quoteType?: string;
  shortname?: string;
  longname?: string;
  exchange?: string;
  exchDisp?: string;
}

export interface YahooNewsItem {
  title?: string;
  link?: string;
  publisher?: string;
  providerPublishTime?: Date | number | string;
  thumbnail?: { resolutions?: Array<{ url?: string }> };
  relatedTickers?: string[];
}

export function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function toDate(value: unknown): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === "number" && Number.isFinite(value)) {
    // Yahoo's raw times are Unix seconds; coerced ones are Dates.
    return new Date(value < 1e12 ? value * 1000 : value);
  }
  if (typeof value === "string" && value) {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

// --- Calls --------------------------------------------------------------------

const QUOTE_BATCH = 50;

/** Yahoo's quotes for `symbols`, keyed by upper-cased Yahoo symbol. Unknown symbols are left out. */
export async function fetchQuotes(symbols: string[]): Promise<Map<string, YahooQuote>> {
  const unique = [...new Set(symbols.map((s) => s.toUpperCase()))];
  const batches: string[][] = [];
  for (let i = 0; i < unique.length; i += QUOTE_BATCH) batches.push(unique.slice(i, i + QUOTE_BATCH));
  const results = await Promise.all(
    batches.map(async (batch) => (await yahoo().quote(batch, { return: "array" }, UNCHECKED)) as YahooQuote[] | undefined),
  );
  const found = new Map<string, YahooQuote>();
  for (const q of results.flat()) {
    if (q && typeof q.symbol === "string") found.set(q.symbol.toUpperCase(), q);
  }
  return found;
}

export type ChartInterval = "1m" | "5m" | "15m" | "1h" | "1d" | "1wk";

/** Regular-session bars between two times. Throws when Yahoo refuses (unknown symbol, range too old). */
export async function fetchChart(yahooSymbol: string, from: Date, to: Date, interval: ChartInterval): Promise<YahooChart> {
  const result = (await yahoo().chart(
    yahooSymbol,
    { period1: from, period2: to, interval, includePrePost: false },
    UNCHECKED,
  )) as Partial<YahooChart> | undefined;
  return { meta: result?.meta ?? {}, quotes: Array.isArray(result?.quotes) ? result.quotes : [] };
}

export async function searchYahoo(
  query: string,
  opts: { quotesCount: number; newsCount: number; fuzzy?: boolean },
): Promise<{ quotes: YahooSearchQuote[]; news: YahooNewsItem[] }> {
  const result = (await yahoo().search(
    query,
    {
      quotesCount: opts.quotesCount,
      newsCount: opts.newsCount,
      enableFuzzyQuery: opts.fuzzy ?? false,
      quotesQueryId: "tss_match_phrase_query",
    },
    UNCHECKED,
  )) as { quotes?: YahooSearchQuote[]; news?: YahooNewsItem[] } | undefined;
  return {
    quotes: Array.isArray(result?.quotes) ? result.quotes : [],
    news: Array.isArray(result?.news) ? result.news : [],
  };
}

export interface YahooProfile {
  price?: { shortName?: string | null; longName?: string | null; exchange?: string; marketCap?: number };
  assetProfile?: {
    country?: string;
    industry?: string;
    sector?: string;
    website?: string;
    longBusinessSummary?: string;
  };
  summaryDetail?: { marketCap?: number };
}

export async function fetchProfile(yahooSymbol: string): Promise<YahooProfile> {
  return ((await yahoo().quoteSummary(
    yahooSymbol,
    { modules: ["assetProfile", "price", "summaryDetail"] },
    UNCHECKED,
  )) ?? {}) as YahooProfile;
}

// --- Quotes -------------------------------------------------------------------

/** A StockQuote from Yahoo's quote, or null when it has no price. Minor units ("GBp") are kept. */
export function toStockQuote(q: YahooQuote, yahooSymbol: string, symbol: string): StockQuote | null {
  const price = num(q.regularMarketPrice);
  if (!price) return null;
  const prev = num(q.regularMarketPreviousClose) ?? price;
  // Both figures from the same two prices, so they always agree.
  const change = prev ? price - prev : (num(q.regularMarketChange) ?? 0);
  const changePercent = prev ? (change / prev) * 100 : (num(q.regularMarketChangePercent) ?? 0);
  const volume = num(q.regularMarketVolume);
  const name = (q.shortName || q.longName || "").trim() || symbol;
  return {
    symbol,
    price,
    change,
    changePercent,
    high: num(q.regularMarketDayHigh) ?? price,
    low: num(q.regularMarketDayLow) ?? price,
    open: num(q.regularMarketOpen) ?? price,
    previousClose: prev,
    volume: volume ? Math.trunc(volume) : null,
    // When it was fetched, so the app can show how old a cached quote is.
    timestamp: new Date().toISOString(),
    name,
    provider: PROVIDER,
    currency: q.currency || currencyForSymbol(yahooSymbol),
    assetType: yahooSymbol.startsWith("^") ? "INDEX" : String(q.quoteType || "EQUITY").toUpperCase(),
    marketState: q.marketState ?? null,
  };
}
