/**
 * Quotes, found on the right exchange and cached in the database.
 *
 * A symbol without an exchange ("SBIN") is tried as given, then with each
 * exchange suffix and as an index ("SBIN.NS", ..., "^SBIN"), like the Django
 * provider. The first that has a price wins, and the match is remembered for a
 * day so charts and news find the same listing.
 */
import { cacheGet, cacheGetMany, cacheSetMany } from "../cache";
import type { StockQuote } from "./types";
import {
  EXCHANGE_SUFFIXES,
  INDEX_SYMBOLS,
  displaySymbol,
  fetchQuotes,
  isQualified,
  toStockQuote,
  type YahooQuote,
} from "./yahoo";

/** Seconds a quote is kept (Django's STOCK_CACHE_TTL). */
export function quoteTtl(): number {
  const ttl = Number(process.env.STOCK_CACHE_TTL ?? 60);
  return Number.isFinite(ttl) && ttl > 0 ? Math.floor(ttl) : 60;
}

const RESOLVE_TTL = 24 * 3600;

/** What is cached for a requested symbol. */
export interface QuoteEntry {
  quote: StockQuote;
  /** Yahoo's ticker for it ("SBIN.NS", "^BSESN"). */
  yahoo: string;
  /** The company's full name, for finding its news. */
  company: string | null;
}

export interface Lookup {
  entry: QuoteEntry | null;
  cached: boolean;
}

const quoteKey = (symbol: string) => `stocks:quote:${symbol}`;
const resolveKey = (symbol: string) => `stocks:symbol:${symbol}`;

export function normalizeSymbol(symbol: string): string {
  return (symbol ?? "").trim().toUpperCase();
}

/** Quotes for `symbols` (upper-cased), from the cache unless `skipCache`. Unknown symbols map to `entry: null`. */
export async function lookupQuotes(symbols: string[], skipCache: boolean): Promise<Map<string, Lookup>> {
  const wanted = [...new Set(symbols.map(normalizeSymbol).filter(Boolean))];
  const found = new Map<string, Lookup>();
  let missing = wanted;
  if (!skipCache && wanted.length) {
    const hits = await cacheGetMany<QuoteEntry>(wanted.map(quoteKey));
    missing = [];
    for (const symbol of wanted) {
      const hit = hits.get(quoteKey(symbol));
      if (hit) found.set(symbol, { entry: hit, cached: true });
      else missing.push(symbol);
    }
  }
  if (!missing.length) return found;

  const fetched = await fetchEntries(missing);
  const ttl = quoteTtl();
  await cacheSetMany([...fetched].map(([symbol, entry]) => [quoteKey(symbol), entry]), ttl);
  for (const symbol of missing) found.set(symbol, { entry: fetched.get(symbol) ?? null, cached: false });
  return found;
}

/** The cached (or freshly fetched) quote entry for one symbol. */
export async function quoteEntry(symbol: string): Promise<QuoteEntry | null> {
  const s = normalizeSymbol(symbol);
  return (await lookupQuotes([s], false)).get(s)?.entry ?? null;
}

/** Yahoo's ticker for a symbol the app uses: the index it names, or the exchange it was found on. */
export async function yahooSymbolFor(symbol: string): Promise<string> {
  const s = normalizeSymbol(symbol);
  if (INDEX_SYMBOLS[s]) return INDEX_SYMBOLS[s];
  if (isQualified(s)) return s;
  const known = await cacheGet<string>(resolveKey(s));
  if (known) return known;
  return (await quoteEntry(s))?.yahoo ?? s;
}

interface Plan {
  symbol: string;
  /** Tickers to try, in order. */
  candidates: string[];
  /** The symbol to show instead of Yahoo's ("NIFTY" for ^NSEI). */
  friendly?: string;
  /** Whether a match should be remembered. */
  remember: boolean;
}

async function plan(symbols: string[]): Promise<Plan[]> {
  const bare = symbols.filter((s) => !INDEX_SYMBOLS[s] && !isQualified(s));
  const known = bare.length ? await cacheGetMany<string>(bare.map(resolveKey)) : new Map<string, string>();
  return symbols.map((symbol) => {
    const index = INDEX_SYMBOLS[symbol];
    if (index) return { symbol, candidates: [index], friendly: symbol, remember: false };
    if (isQualified(symbol)) return { symbol, candidates: [symbol], remember: false };
    const all = [...EXCHANGE_SUFFIXES.map((suffix) => symbol + suffix), `^${symbol}`];
    const first = known.get(resolveKey(symbol));
    const candidates = first ? [first, ...all.filter((c) => c !== first)] : all;
    return { symbol, candidates, remember: !first };
  });
}

function entryFrom(p: Plan, yahooSymbol: string, q: YahooQuote | undefined): QuoteEntry | null {
  if (!q) return null;
  const quote = toStockQuote(q, yahooSymbol, p.friendly ?? displaySymbol(yahooSymbol));
  if (!quote) return null;
  return { quote, yahoo: yahooSymbol, company: (q.longName || q.shortName || "").trim() || null };
}

async function tryFetch(symbols: string[]): Promise<Map<string, YahooQuote>> {
  if (!symbols.length) return new Map();
  try {
    return await fetchQuotes(symbols);
  } catch (err) {
    console.warn(`[market] Yahoo quotes failed for ${symbols.slice(0, 5).join(",")}:`, err instanceof Error ? err.message : err);
    return new Map();
  }
}

/**
 * Fetches quotes from Yahoo: first each symbol's likeliest ticker in one
 * request, then the other exchanges for the symbols not found yet.
 */
async function fetchEntries(symbols: string[]): Promise<Map<string, QuoteEntry>> {
  const plans = await plan(symbols);
  const entries = new Map<string, QuoteEntry>();
  const resolved: Array<[string, string]> = [];

  const first = await tryFetch(plans.map((p) => p.candidates[0]));
  const pending: Plan[] = [];
  for (const p of plans) {
    const entry = entryFrom(p, p.candidates[0], first.get(p.candidates[0]));
    if (entry) {
      entries.set(p.symbol, entry);
      if (p.remember) resolved.push([p.symbol, entry.yahoo]);
    } else if (p.candidates.length > 1) {
      pending.push(p);
    }
  }

  const rest = await tryFetch(pending.flatMap((p) => p.candidates.slice(1)));
  for (const p of pending) {
    for (const candidate of p.candidates.slice(1)) {
      const entry = entryFrom(p, candidate, rest.get(candidate));
      if (entry) {
        entries.set(p.symbol, entry);
        resolved.push([p.symbol, entry.yahoo]);
        break;
      }
    }
  }

  await cacheSetMany(resolved.map(([symbol, yahooSymbol]) => [resolveKey(symbol), yahooSymbol]), RESOLVE_TTL);
  return entries;
}
