/**
 * Decimal arithmetic that gives the same answers as the Django backend's
 * Python Decimal: 28 significant digits, and half-to-even rounding wherever
 * Python used the context default (`quantize(CENT)` with no rounding given).
 *
 * Build every number in src/server/trading with `dec()`: an operation takes
 * its precision from the constructor of the value it is called on, so a plain
 * `new Decimal()` would compute to 20 digits instead of 28.
 */
import Decimal from "decimal.js";

export const Dec = Decimal.clone({
  precision: 28,
  rounding: Decimal.ROUND_HALF_EVEN,
  toExpNeg: -40,
  toExpPos: 40,
});

export type Rounding = Decimal.Rounding;

export const ROUND_UP: Rounding = Decimal.ROUND_UP; // away from zero
export const ROUND_DOWN: Rounding = Decimal.ROUND_DOWN; // toward zero
export const ROUND_HALF_UP: Rounding = Decimal.ROUND_HALF_UP;
export const ROUND_HALF_EVEN: Rounding = Decimal.ROUND_HALF_EVEN;

/** Decimal places kept: cash and totals, per-share prices, share counts. */
export const CENT = 2;
export const PRICE_STEP = 6;
export const SHARE_STEP = 8;

export const ZERO = new Dec(0);

export function dec(value: Decimal.Value): Decimal {
  return new Dec(value);
}

/** Python's `quantize`: rounds to `places` decimals, half to even unless told otherwise. */
export function quantize(value: Decimal, places: number, rounding: Rounding = ROUND_HALF_EVEN): Decimal {
  return value.toDecimalPlaces(places, rounding);
}

// What Python's Decimal() accepts, less its spellings of infinity and NaN (never finite).
const DECIMAL_TEXT = /^[+-]?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i;

/** A finite decimal from user input (Python's `Decimal(str(value))`), or null. */
export function toDecimal(value: unknown): Decimal | null {
  let text: string;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    text = String(value);
  } else if (typeof value === "string") {
    text = value.trim();
  } else {
    return null;
  }
  if (!DECIMAL_TEXT.test(text)) return null;
  const number = new Dec(text);
  return number.isFinite() ? number : null;
}

/** Python's `float(Decimal)`, for JSON. */
export function num(value: Decimal): number {
  return value.toNumber();
}

/** The value as Postgres numeric text, never in exponent form. */
export function sqlNum(value: Decimal): string {
  return value.toFixed();
}

/**
 * Python's `round(x, places)` on a float: the exact binary value rounded half
 * to even. `toFixed(100)` spells out that exact value for any |x| above 1e-15.
 */
export function pyRound(x: number, places: number): number {
  if (!Number.isFinite(x) || Math.abs(x) >= 1e21) return x;
  return new Dec(x.toFixed(100)).toDecimalPlaces(places, ROUND_HALF_EVEN).toNumber();
}

/** At most `length` characters (code points, as Postgres counts them). */
export function clip(text: string, length: number): string {
  const chars = Array.from(text);
  return chars.length <= length ? text : chars.slice(0, length).join("");
}
