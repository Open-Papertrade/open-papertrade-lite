/**
 * Currency conversion for money that moves between currencies.
 *
 * An account's cash (buying power, its starting balance, limit-order
 * reservations) is held in the account's currency, user_settings.currency.
 * Stocks are priced in their own currency, so a dollar account buying an
 * Indian stock pays the rupee cost converted to dollars.
 *
 * Conversion is strict: a currency with no known rate throws FxUnavailable
 * instead of being treated as worth one unit of the other. Money only moves at
 * rates from a real source: when only the built-in table is left,
 * `requireTrusted` throws FxNotTrusted.
 *
 * Load the rates once with `loadFx()` (before taking any row locks: it may
 * fetch them), then convert synchronously.
 */
import type Decimal from "decimal.js";
import { CENT, ROUND_DOWN, ROUND_HALF_UP, ROUND_UP, dec, quantize, toDecimal, type Rounding } from "./decimal";
import { HARDCODED_FALLBACK_RATES, describeSource, getRateSnapshot, type RateInfo, type RateSnapshot } from "./rates";

export const DEFAULT_CURRENCY = "USD";

// Rounding for a converted amount: in the platform's favour when cash moves, so
// rounding can never be farmed with many tiny orders.
export const CHARGE: Rounding = ROUND_UP; // what an account pays
export const CREDIT: Rounding = ROUND_DOWN; // what an account receives
export const NEAREST: Rounding = ROUND_HALF_UP;

/** No exchange rate is known for a currency. */
export class FxUnavailable extends Error {
  constructor(public currency: string) {
    super(`No exchange rate is available for ${currency}.`);
  }
}

/** The only rate known for a currency is the built-in table's, which isn't current. */
export class FxNotTrusted extends Error {
  constructor(public currency: string) {
    super(`No current exchange rate is available for ${currency}.`);
  }
}

export function normalize(currency: unknown): string {
  const text = currency === null || currency === undefined ? "" : String(currency).trim();
  return (text || DEFAULT_CURRENCY).toUpperCase();
}

/** The currency an account's cash is held in, from its settings row (none yet: dollars). */
export function accountCurrency(settings: { currency: string } | null | undefined): string {
  return settings ? normalize(settings.currency) : DEFAULT_CURRENCY;
}

const UNTRUSTED: RateInfo = describeSource("hardcoded", null);

export class Fx {
  /** Units per US dollar: the built-in table, overlaid with the live source's rates. */
  private readonly table: Map<string, number>;

  constructor(
    /** The source's own rates, which may cover fewer currencies than the table. */
    readonly live: Readonly<Record<string, number>>,
    readonly info: RateInfo,
  ) {
    this.table = new Map(Object.entries({ ...HARDCODED_FALLBACK_RATES, ...live, USD: 1.0 }));
  }

  supportedCurrencies(): string[] {
    return [...this.table.keys()].sort();
  }

  isSupported(currency: unknown): boolean {
    return this.table.has(normalize(currency));
  }

  /** Units of `currency` one US dollar buys. */
  private perUsd(currency: string): Decimal {
    const raw = this.table.get(currency);
    const value = raw === undefined ? null : toDecimal(raw);
    if (value === null || value.lte(0)) throw new FxUnavailable(currency);
    return value;
  }

  /** How many units of `to` one unit of `from` is worth. */
  rate(from: unknown, to: unknown): Decimal {
    const source = normalize(from);
    const target = normalize(to);
    if (source === target) return dec(1);
    return this.perUsd(target).div(this.perUsd(source));
  }

  /** `amount` converted and rounded to the cent. Unchanged when the currencies match. */
  convert(amount: Decimal, from: unknown, to: unknown, rounding: Rounding = NEAREST): Decimal {
    const source = normalize(from);
    const target = normalize(to);
    if (source === target) return dec(amount);
    // Multiply before dividing. Multiplying by a ready-made rate (1/86) leaves 6,450
    // rupees a hair above 75 dollars, and rounding up would then charge 75.01.
    const exact = dec(amount).times(this.perUsd(target)).div(this.perUsd(source));
    return quantize(exact, CENT, rounding);
  }

  /** Throws FxNotTrusted unless both currencies have a rate from a real source. Same currency is always fine. */
  requireTrusted(from: unknown, to: unknown): void {
    const source = normalize(from);
    const target = normalize(to);
    if (source === target) return;
    if (!this.info.trusted) throw new FxNotTrusted(source === "USD" ? target : source);
    for (const currency of [source, target]) {
      if (currency !== "USD" && !Object.hasOwn(this.live, currency)) throw new FxNotTrusted(currency);
    }
  }
}

/** Conversion at a snapshot's rates; null (the service failed) is the untrusted built-in table. */
export function fxFrom(snapshot: RateSnapshot | null): Fx {
  return snapshot ? new Fx(snapshot.rates, describeSource(snapshot.source, snapshot.asOf)) : new Fx({}, UNTRUSTED);
}

/** The current rates. Never throws: with no source and no cache, it's the untrusted built-in table. */
export async function loadFx(): Promise<Fx> {
  try {
    return fxFrom(await getRateSnapshot());
  } catch (err) {
    console.error("[fx] exchange-rate service failed; using the built-in table:", err);
    return fxFrom(null);
  }
}
