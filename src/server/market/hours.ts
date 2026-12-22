/**
 * Market hours: is a market open right now? A port of backend/users/market_hours.py.
 *
 * Crypto symbols (containing "-USD") trade 24/7. For equities:
 *
 * 1. A weekday schedule: US (NYSE) 9:30 AM - 4:00 PM Eastern, India (NSE)
 *    9:15 AM - 3:30 PM IST, Monday to Friday.
 * 2. Inside those hours, Yahoo's marketState for the market's main index. It
 *    knows holidays and early closes: when it isn't REGULAR during scheduled
 *    hours, the market is closed. When Yahoo can't be reached, the schedule
 *    decides.
 *
 * A symbol trades on its own market's hours: .NS and .BO symbols on India's,
 * everything else on the US's.
 */
import { cacheGet, cacheSet } from "../cache";
import type { MarketOpen } from "./types";
import { fetchQuotes, toDate } from "./yahoo";

export type Market = "US" | "IN";

interface Schedule {
  name: string;
  timezone: string;
  /** Minutes after local midnight. */
  open: number;
  close: number;
  displayHours: string;
  /** The index whose marketState stands for the market. */
  reference: string;
}

export const MARKET_SCHEDULES: Record<Market, Schedule> = {
  US: {
    name: "US (NYSE)",
    timezone: "America/New_York",
    open: 9 * 60 + 30,
    close: 16 * 60,
    displayHours: "9:30 AM - 4:00 PM ET",
    reference: "^GSPC",
  },
  IN: {
    name: "India (NSE)",
    timezone: "Asia/Kolkata",
    open: 9 * 60 + 15,
    close: 15 * 60 + 30,
    displayHours: "9:15 AM - 3:30 PM IST",
    reference: "^NSEI",
  },
};

export interface MarketStatus extends MarketOpen {
  marketName: string;
  displayHours: string;
  /** Set when the market is closed for a holiday. */
  holiday: string | null;
  /** What decided: "yahoo" (its market state), "schedule" (hours only) or "local" (crypto). */
  source: "yahoo" | "schedule" | "local";
}

const CRYPTO_STATUS: MarketStatus = {
  isOpen: true,
  reason: "Crypto markets are always open",
  marketName: "Crypto",
  displayHours: "24/7",
  holiday: null,
  source: "local",
};

/** Yahoo can lag the opening bell by a moment; until this many minutes after the open, the schedule decides. */
const OPENING_GRACE_MINUTES = 5;
/** A `now` further than this from the clock is a replay or a test: Yahoo isn't asked. */
const LIVE_SLACK_MS = 5 * 60_000;
/** Seconds Yahoo's market state is kept. Short, so an early close is noticed within a minute. */
const STATE_TTL = 60;

/** "CRYPTO", "IN" or "US": the market whose hours `symbol` trades on. */
export function marketForSymbol(symbol: string): "CRYPTO" | Market {
  const upper = (symbol ?? "").toUpperCase();
  if (upper.includes("-USD")) return "CRYPTO";
  if (upper.endsWith(".NS") || upper.endsWith(".BO")) return "IN";
  return "US";
}

/**
 * Whether a symbol can be bought on an account in `market`. Crypto can on any;
 * India needs a .NS or .BO symbol; the US any other.
 */
export function isSymbolValidForMarket(symbol: string, market: string): { valid: boolean; error: string } {
  const upper = symbol.toUpperCase();
  if (upper.includes("-USD")) return { valid: true, error: "" };
  const indian = upper.endsWith(".NS") || upper.endsWith(".BO");
  if (market === "IN" && !indian) return { valid: false, error: `${symbol} is not available in the India (NSE/BSE) market` };
  if (market === "US" && indian) return { valid: false, error: `${symbol} is not available in the US market` };
  return { valid: true, error: "" };
}

const WEEKDAYS: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };
const partFormats = new Map<string, Intl.DateTimeFormat>();

/** The weekday (Monday = 0), minutes after midnight and date of `at` in time zone `tz`. */
function localParts(at: Date, tz: string): { weekday: number; minutes: number; date: string } {
  let format = partFormats.get(tz);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone: tz, weekday: "short", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    });
    partFormats.set(tz, format);
  }
  const parts = Object.fromEntries(format.formatToParts(at).map((p) => [p.type, p.value]));
  return {
    weekday: WEEKDAYS[parts.weekday] ?? 0,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
    date: `${parts.year}-${parts.month}-${parts.day}`,
  };
}

function base(market: Market, source: MarketStatus["source"]) {
  const s = MARKET_SCHEDULES[market];
  return { marketName: s.name, displayHours: s.displayHours, holiday: null, source };
}

/** Open or closed by the weekday schedule alone. */
export function scheduleStatus(market: Market, at: Date = new Date()): MarketStatus {
  const s = MARKET_SCHEDULES[market];
  const local = localParts(at, s.timezone);
  if (local.weekday >= 5) {
    return { isOpen: false, reason: `${s.name} is closed on weekends. Trading hours: ${s.displayHours}, Mon-Fri.`, ...base(market, "schedule") };
  }
  if (local.minutes < s.open || local.minutes >= s.close) {
    return { isOpen: false, reason: `${s.name} is closed. Trading hours: ${s.displayHours}, Mon-Fri.`, ...base(market, "schedule") };
  }
  return { isOpen: true, reason: `${s.name} is open`, ...base(market, "schedule") };
}

interface MarketState {
  state: string;
  /** ISO time of the index's last regular-session price. */
  lastTrade: string | null;
}

/** Yahoo's market state for the market's index; null when Yahoo can't be reached. */
async function marketState(market: Market, inGrace: boolean): Promise<MarketState | null> {
  const key = `stocks:market-state:${market}`;
  const hit = await cacheGet<MarketState>(key);
  if (hit) return hit;
  const reference = MARKET_SCHEDULES[market].reference;
  let found: MarketState | null = null;
  try {
    const q = (await fetchQuotes([reference])).get(reference);
    if (q?.marketState) found = { state: q.marketState, lastTrade: toDate(q.regularMarketTime)?.toISOString() ?? null };
  } catch (err) {
    console.warn(`[market] Yahoo market state failed for ${market}:`, err instanceof Error ? err.message : err);
  }
  // A not-yet-REGULAR state right after the bell may be lag: don't keep it.
  if (found && (found.state === "REGULAR" || !inGrace)) await cacheSet(key, found, STATE_TTL);
  return found;
}

/**
 * Is `market` open at `now` (default: right now)? Weekends and hours come from
 * the schedule; inside the hours, Yahoo says whether today is a holiday or the
 * market closed early.
 */
export async function marketStatus(market: Market, now?: Date): Promise<MarketStatus> {
  const at = now ?? new Date();
  const scheduled = scheduleStatus(market, at);
  if (!scheduled.isOpen) return scheduled;
  if (Math.abs(at.getTime() - Date.now()) > LIVE_SLACK_MS) return scheduled;

  const s = MARKET_SCHEDULES[market];
  const local = localParts(at, s.timezone);
  const inGrace = local.minutes - s.open < OPENING_GRACE_MINUTES;
  const state = await marketState(market, inGrace);
  if (!state) return scheduled;
  if (state.state === "REGULAR") return { ...scheduled, source: "yahoo" };
  if (inGrace) return scheduled;

  const lastTrade = state.lastTrade ? Date.parse(state.lastTrade) : NaN;
  const tradedToday = Number.isFinite(lastTrade) && localParts(new Date(lastTrade), s.timezone).date === local.date;
  if (tradedToday) {
    return { isOpen: false, reason: `${s.name} closed early today. Trading hours: ${s.displayHours}, Mon-Fri.`, ...base(market, "yahoo") };
  }
  return {
    isOpen: false,
    reason: `${s.name} is closed today for a market holiday. Trading hours: ${s.displayHours}, Mon-Fri.`,
    ...base(market, "yahoo"),
    holiday: "Market holiday",
  };
}

/** Whether `symbol` can trade at `now`, on its own market's hours (crypto always can). */
export async function symbolMarketStatus(symbol: string, now?: Date): Promise<MarketStatus> {
  const market = marketForSymbol(symbol);
  if (market === "CRYPTO") return { ...CRYPTO_STATUS };
  return marketStatus(market, now);
}
