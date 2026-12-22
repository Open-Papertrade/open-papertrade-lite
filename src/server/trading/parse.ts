/** Reading share counts and prices from requests, and pricing an order. */
import type Decimal from "decimal.js";
import { CENT, PRICE_STEP, ROUND_DOWN, ROUND_HALF_UP, SHARE_STEP, dec, quantize, toDecimal } from "./decimal";

export const MAX_QUANTITY = dec("1000000000");

/** A positive share quantity with at most 8 decimals, or null. */
export function parseQuantity(value: unknown): Decimal | null {
  const number = toDecimal(value);
  if (number === null || number.lte(0) || number.gt(MAX_QUANTITY)) return null;
  if (!number.eq(quantize(number, SHARE_STEP, ROUND_DOWN))) return null;
  return quantize(number, SHARE_STEP);
}

/** A positive price, rounded to 6 decimals, or null. */
export function parsePrice(value: unknown): Decimal | null {
  const number = toDecimal(value);
  if (number === null || number.lte(0) || number.gt(MAX_QUANTITY)) return null;
  return quantize(number, PRICE_STEP, ROUND_HALF_UP);
}

/** What `shares` cost at `price`, rounded to the cent, in the stock's currency. */
export function orderTotal(shares: Decimal, price: Decimal): Decimal {
  return quantize(shares.times(price), CENT, ROUND_HALF_UP);
}
