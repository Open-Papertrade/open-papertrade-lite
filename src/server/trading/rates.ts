/**
 * Exchange rates against the US dollar, cached in the database.
 *
 * Sources, in order:
 *   1. The cache (an hour for a real source, five minutes for the table below).
 *   2. Frankfurter: the European Central Bank's daily reference rates. No key.
 *   3. FX_RATES, an optional JSON object of units per dollar set by whoever
 *      runs the site, e.g. {"INR": 90.5, "EUR": 0.86}.
 *   4. The built-in table. It is only a rough guide, so money never moves at
 *      it (see fx.ts, `requireTrusted`): trades across currencies pause until
 *      a real source answers again.
 */
import { cacheGet, cacheSet, cacheDelete } from "../cache";

export const HARDCODED_FALLBACK_RATES: Readonly<Record<string, number>> = {
  USD: 1.0,
  EUR: 0.84,
  GBP: 0.73,
  INR: 90.55,
  JPY: 152.7,
  CAD: 1.36,
  AUD: 1.41,
  CHF: 0.77,
  CNY: 6.91,
  SGD: 1.26,
};

export const SUPPORTED_CURRENCIES: ReadonlySet<string> = new Set(Object.keys(HARDCODED_FALLBACK_RATES));

export type RateSource = "frankfurter" | "admin" | "hardcoded";

const SOURCE_LABELS: Record<string, string> = {
  frankfurter: "European Central Bank (via Frankfurter)",
  admin: "Set by this site's admin",
  hardcoded: "Built-in fallback table (not current)",
};
/** Sources good enough to move money at. The built-in table is not. */
const TRUSTED_SOURCES = new Set(["frankfurter", "admin"]);

const CACHE_KEY = "fx:rates";
const CACHE_SECONDS = 3600;
const FALLBACK_CACHE_SECONDS = 300;
const FRANKFURTER_URL = "https://api.frankfurter.dev/v1/latest";

export interface RateSnapshot {
  /** Units of each currency per US dollar, as the source gave them. */
  rates: Record<string, number>;
  source: string;
  asOf: string | null;
  /** Whether the rates are now in the shared cache. */
  cached: boolean;
}

export interface RateInfo {
  source: string;
  label: string;
  asOf: string | null;
  trusted: boolean;
}

type Stored = Omit<RateSnapshot, "cached">;

export function isTrustedSource(source: string): boolean {
  return TRUSTED_SOURCES.has(source);
}

export function describeSource(source: string, asOf: string | null): RateInfo {
  return { source, label: SOURCE_LABELS[source] ?? source, asOf, trusted: isTrustedSource(source) };
}

/** The rates in use: from the cache, else fetched and cached. */
export async function getRateSnapshot(): Promise<RateSnapshot> {
  try {
    const hit = await cacheGet<Stored>(CACHE_KEY);
    if (hit && hit.rates && Object.keys(hit.rates).length > 0) return { ...hit, cached: true };
  } catch (err) {
    console.error("[fx] reading cached exchange rates failed:", err);
  }
  const fresh = await fetchRates();
  let cached = false;
  try {
    await cacheSet(CACHE_KEY, fresh, isTrustedSource(fresh.source) ? CACHE_SECONDS : FALLBACK_CACHE_SECONDS);
    cached = true;
  } catch (err) {
    console.error("[fx] caching exchange rates failed:", err);
  }
  return { ...fresh, cached };
}

/** Forget the cached rates so the next read fetches them again. */
export async function clearRates(): Promise<void> {
  await cacheDelete(CACHE_KEY);
}

async function fetchRates(): Promise<Stored> {
  const now = new Date().toISOString();

  const ecb = await fetchFrankfurter();
  if (ecb) return { rates: ecb.rates, source: "frankfurter", asOf: ecb.date ?? now };

  const admin = adminRates();
  if (admin) return { rates: admin, source: "admin", asOf: now };

  console.warn(
    "[fx] no exchange-rate source answered: using the built-in table; trades across currencies are paused until one does",
  );
  return { rates: { ...HARDCODED_FALLBACK_RATES }, source: "hardcoded", asOf: null };
}

async function fetchFrankfurter(): Promise<{ rates: Record<string, number>; date: string | null } | null> {
  const wanted = [...SUPPORTED_CURRENCIES].filter((c) => c !== "USD").sort();
  const url = `${FRANKFURTER_URL}?base=USD&symbols=${wanted.join(",")}`;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5000), cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = (await response.json()) as { date?: unknown; rates?: Record<string, unknown> };
    const rates: Record<string, number> = {};
    for (const [code, value] of Object.entries(data.rates ?? {})) {
      const number = Number(value);
      if (SUPPORTED_CURRENCIES.has(code) && Number.isFinite(number) && number > 0) rates[code] = number;
    }
    if (Object.keys(rates).length === 0) return null;
    rates.USD = 1.0;
    return { rates, date: typeof data.date === "string" ? data.date : null };
  } catch (err) {
    console.error("[fx] Frankfurter exchange rates error:", err instanceof Error ? err.message : err);
    return null;
  }
}

/** FX_RATES from the environment, keeping only well-formed entries; null when unset or empty. */
export function adminRates(): Record<string, number> | null {
  const raw = process.env.FX_RATES?.trim();
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    console.error('[fx] FX_RATES is not valid JSON; expected an object like {"INR": 90.5}');
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    console.error('[fx] FX_RATES must be a JSON object like {"INR": 90.5}');
    return null;
  }
  const rates: Record<string, number> = {};
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    const code = key.trim().toUpperCase();
    const number = typeof value === "number" ? value : Number(value);
    if (/^[A-Z]{3}$/.test(code) && Number.isFinite(number) && number > 0) rates[code] = number;
    else console.error(`[fx] FX_RATES: ignoring ${JSON.stringify(key)}: expected a currency code and a positive number`);
  }
  if (Object.keys(rates).length === 0) return null;
  rates.USD = 1.0;
  return rates;
}
