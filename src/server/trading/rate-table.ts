/** The account currencies on offer, and the rates the app shows for them. */
import type { Fx } from "./fx";
import { FxUnavailable } from "./fx";

export const CURRENCY_NAMES: ReadonlyArray<readonly [code: string, name: string]> = [
  ["USD", "US Dollar"],
  ["EUR", "Euro"],
  ["GBP", "British Pound"],
  ["INR", "Indian Rupee"],
  ["JPY", "Japanese Yen"],
  ["CAD", "Canadian Dollar"],
  ["AUD", "Australian Dollar"],
  ["CHF", "Swiss Franc"],
  ["CNY", "Chinese Yuan"],
  ["SGD", "Singapore Dollar"],
];

export const CURRENCY_SYMBOLS: Readonly<Record<string, string>> = {
  USD: "$",
  EUR: "€",
  GBP: "£",
  INR: "₹",
  JPY: "¥",
  CAD: "C$",
  AUD: "A$",
  CHF: "CHF",
  CNY: "¥",
  SGD: "S$",
};

/** Units of each supported currency per US dollar, at the rates trades use. */
export function ratesPerDollar(fx: Fx): Record<string, number> {
  const rates: Record<string, number> = {};
  for (const code of fx.supportedCurrencies()) {
    try {
      rates[code] = fx.rate("USD", code).toNumber();
    } catch (err) {
      if (!(err instanceof FxUnavailable)) throw err;
    }
  }
  return rates;
}
