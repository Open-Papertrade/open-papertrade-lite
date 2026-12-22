/**
 * Price history: chart bars for the history endpoint, a stock's first trading
 * day, and the intraday bars limit orders are checked against.
 */
import { cacheGet, cacheSet } from "../cache";
import { yahooSymbolFor, normalizeSymbol } from "./quotes";
import type { HistoricalBar, IntradayBar } from "./types";
import { fetchChart, type ChartInterval, type YahooChart, type YahooChartBar } from "./yahoo";

const HISTORY_TTL = 300;
const FIRST_TRADE_TTL = 12 * 3600;
/** A failed first-day lookup is retried sooner than a found date is refreshed. */
const FIRST_TRADE_RETRY_TTL = 300;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const STEP_MS: Record<ChartInterval, number> = {
  "1m": MINUTE, "5m": 5 * MINUTE, "15m": 15 * MINUTE, "1h": HOUR, "1d": DAY, "1wk": 7 * DAY,
};
const INTRADAY = new Set<ChartInterval>(["1m", "5m", "15m", "1h"]);

// --- Dates in the exchange's time zone -----------------------------------------

const dateFormats = new Map<string, Intl.DateTimeFormat>();

/** "YYYY-MM-DD" of `ms` in time zone `tz` (falling back to a fixed UTC offset in seconds). */
export function localDate(ms: number, tz: string | undefined, gmtoffset = 0): string {
  if (tz) {
    try {
      let format = dateFormats.get(tz);
      if (!format) {
        format = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
        dateFormats.set(tz, format);
      }
      return format.format(new Date(ms));
    } catch {
      // an unknown zone name: use the offset
    }
  }
  return new Date(ms + gmtoffset * 1000).toISOString().slice(0, 10);
}

// --- Cleaning Yahoo's bars -------------------------------------------------------

interface Bar {
  /** Start of the bar, ms. */
  start: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

function finite(v: number | null | undefined): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

/**
 * Bars with all four prices, oldest first. While a session is open Yahoo adds
 * a bar stamped with the latest trade's time; for intraday intervals it is put
 * on the bar grid and merged into the bar it belongs to, so every `start` is a
 * bar's real start.
 */
function cleanBars(raw: YahooChartBar[], interval: ChartInterval): Bar[] {
  const step = STEP_MS[interval];
  const intraday = INTRADAY.has(interval);
  const bars: Bar[] = [];
  for (const b of raw) {
    const t = b?.date instanceof Date ? b.date.getTime() : NaN;
    if (!Number.isFinite(t) || !finite(b.open) || !finite(b.high) || !finite(b.low) || !finite(b.close)) continue;
    const prev = bars[bars.length - 1];
    let start = t;
    if (intraday) {
      // Minute bars sit on a UTC grid (sessions open on a quarter hour); hourly bars
      // start at the open (9:30, 10:30, ...), so they are placed from the bar before.
      if (step <= 15 * MINUTE) start = Math.floor(start / step) * step;
      else if (prev) start = prev.start + Math.floor((start - prev.start) / step) * step;
    }
    if (prev && start < prev.start) continue;
    const volume = finite(b.volume) ? Math.trunc(b.volume) : 0;
    if (intraday && prev && start === prev.start) {
      prev.high = Math.max(prev.high, b.high);
      prev.low = Math.min(prev.low, b.low);
      prev.close = b.close;
      prev.volume = Math.max(prev.volume, volume);
      continue;
    }
    bars.push({ start, open: b.open, high: b.high, low: b.low, close: b.close, volume });
  }
  return bars;
}

const round4 = (x: number) => Math.round(x * 1e4) / 1e4;

// --- The history endpoint ----------------------------------------------------------

export interface HistoricalDataResult {
  bars: HistoricalBar[] | null;
  success: boolean;
  symbol: string;
  period: string;
  interval: string;
  cached: boolean;
}

export function historyToDict(r: HistoricalDataResult): Record<string, unknown> {
  return {
    bars: r.bars ?? [],
    success: r.success,
    symbol: r.symbol,
    period: r.period,
    interval: r.interval,
    count: r.bars?.length ?? 0,
    cached: r.cached,
  };
}

/**
 * Where a yfinance-style period starts. Yahoo's "1d" and "5d" mean the last one
 * and five sessions, so they fetch more days and keep that many sessions.
 */
function periodWindow(period: string, now: Date): { from: Date; sessions?: number } {
  const from = new Date(now);
  switch (period) {
    case "1d": return { from: new Date(now.getTime() - 7 * DAY), sessions: 1 };
    case "5d": return { from: new Date(now.getTime() - 14 * DAY), sessions: 5 };
    case "1mo": from.setUTCMonth(from.getUTCMonth() - 1); return { from };
    case "6mo": from.setUTCMonth(from.getUTCMonth() - 6); return { from };
    case "1y": from.setUTCFullYear(from.getUTCFullYear() - 1); return { from };
    case "5y": from.setUTCFullYear(from.getUTCFullYear() - 5); return { from };
    case "max": return { from: new Date(0) };
    default: throw new Error(`Unknown period ${period}`);
  }
}

function toHistoricalBars(chart: YahooChart, interval: ChartInterval, sessions?: number): HistoricalBar[] {
  const tz = chart.meta.exchangeTimezoneName;
  const offset = chart.meta.gmtoffset ?? 0;
  let bars = cleanBars(chart.quotes, interval);
  if (sessions) {
    const days = [...new Set(bars.map((b) => localDate(b.start, tz, offset)))].slice(-sessions);
    bars = bars.filter((b) => days.includes(localDate(b.start, tz, offset)));
  }
  const intraday = INTRADAY.has(interval);
  const out: HistoricalBar[] = [];
  const seen = new Set<string>();
  for (const b of bars) {
    const time = intraday ? String(Math.floor(b.start / 1000)) : localDate(b.start, tz, offset);
    if (seen.has(time)) continue;
    seen.add(time);
    out.push({ time, open: round4(b.open), high: round4(b.high), low: round4(b.low), close: round4(b.close), volume: b.volume });
  }
  return out;
}

async function fetchHistory(symbol: string, period: string, interval: ChartInterval): Promise<HistoricalBar[] | null> {
  try {
    const yahooSymbol = await yahooSymbolFor(symbol);
    const now = new Date();
    const { from, sessions } = periodWindow(period, now);
    const chart = await fetchChart(yahooSymbol, from, now, interval);
    const bars = toHistoricalBars(chart, interval, sessions);
    return bars.length ? bars : null;
  } catch (err) {
    console.warn(`[market] Yahoo history failed for ${symbol} (${period}, ${interval}):`, err instanceof Error ? err.message : err);
    return null;
  }
}

/** OHLC bars for a chart, cached for five minutes. */
export async function getHistoricalData(symbol: string, period: string, interval: ChartInterval): Promise<HistoricalDataResult> {
  const s = normalizeSymbol(symbol);
  const key = `stocks:history:${s}:${period}:${interval}`;
  const hit = await cacheGet<HistoricalBar[]>(key);
  if (hit?.length) return { bars: hit, success: true, symbol: s, period, interval, cached: true };
  const bars = await fetchHistory(s, period, interval);
  if (bars) {
    await cacheSet(key, bars, HISTORY_TTL);
    return { bars, success: true, symbol: s, period, interval, cached: false };
  }
  return { bars: null, success: false, symbol: s, period, interval, cached: false };
}

/** The first day Yahoo has a daily price for ("YYYY-MM-DD"), or null if unknown. */
export async function firstTradeDate(symbol: string): Promise<string | null> {
  const s = normalizeSymbol(symbol);
  const key = `stocks:first-trade:${s}`;
  const found = await cacheGet<string>(key);
  if (found !== null) return found || null;
  const bars = await fetchHistory(s, "max", "1d");
  const first = bars?.length ? String(bars[0].time).slice(0, 10) : "";
  await cacheSet(key, first, first ? FIRST_TRADE_TTL : FIRST_TRADE_RETRY_TTL);
  return first || null;
}

// --- Intraday bars for limit orders ----------------------------------------------

/**
 * How far back Yahoo serves each interval, with a margin. 1-minute bars go back
 * 30 days but at most 8 days per request; 5-minute bars 60 days; hourly bars
 * 730 days. Older than that, daily bars.
 */
const TIERS: Array<{ interval: ChartInterval; maxAge: number; maxSpan: number }> = [
  { interval: "1m", maxAge: 29 * DAY, maxSpan: 7 * DAY },
  { interval: "5m", maxAge: 59 * DAY, maxSpan: 59 * DAY },
  { interval: "1h", maxAge: 729 * DAY, maxSpan: 729 * DAY },
  { interval: "1d", maxAge: Infinity, maxSpan: Infinity },
];

/**
 * Regular-session bars that start in [from, to), oldest first: 1-minute bars
 * for the last 29 days, 5-minute bars up to 59 days back, hourly bars up to
 * two years back, daily bars before that. A bar that started before `from`
 * is left out, so no price from before `from` is ever returned. The newest
 * bar may still be forming: to check it again, pass its `time` as the next
 * `from`. Throws when Yahoo can't be reached.
 */
export async function getIntradayBars(symbol: string, from: Date, to: Date): Promise<IntradayBar[]> {
  const now = Date.now();
  const end = Math.min(to.getTime(), now);
  const begin = from.getTime();
  // Every bar starts on a whole minute, so a window without one holds no bar. Yahoo
  // also takes whole seconds and refuses a window that rounds to nothing.
  const hasBarStart = (a: number, b: number) => Math.ceil(a / MINUTE) * MINUTE < b;
  if (!hasBarStart(begin, end)) return [];
  const yahooSymbol = await yahooSymbolFor(symbol);

  // Pieces of [begin, end), newest tier last so the result comes out oldest first.
  // Tier edges fall on the hour, so the bar starting there belongs to the newer piece.
  const edge = (age: number) => (age === Infinity ? -Infinity : Math.floor((now - age) / HOUR) * HOUR);
  const requests: Array<{ interval: ChartInterval; from: number; to: number }> = [];
  for (let i = TIERS.length - 1; i >= 0; i--) {
    const tier = TIERS[i];
    const tierStart = edge(tier.maxAge);
    const tierEnd = i === 0 ? Infinity : edge(TIERS[i - 1].maxAge);
    let a = Math.max(begin, tierStart);
    const b = Math.min(end, tierEnd);
    while (a < b) {
      const stop = Math.min(b, Math.floor((a + tier.maxSpan) / MINUTE) * MINUTE);
      if (hasBarStart(a, stop)) requests.push({ interval: tier.interval, from: a, to: stop });
      a = stop;
    }
  }

  const charts = await Promise.all(
    requests.map((r) => fetchChart(yahooSymbol, new Date(r.from), new Date(r.to), r.interval)),
  );
  const out: IntradayBar[] = [];
  requests.forEach((r, i) => {
    for (const b of cleanBars(charts[i].quotes, r.interval)) {
      if (b.start < r.from || b.start >= r.to) continue;
      out.push({ time: new Date(b.start), open: b.open, high: b.high, low: b.low, close: b.close });
    }
  });
  return out;
}
