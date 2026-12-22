/**
 * Sign-up settings that Django kept in its SiteSettings table. The lite app
 * has no admin panel, so they come from environment variables.
 */
import { Decimal } from "decimal.js";
import { emailConfigured } from "../email";

/** The currencies an account can be held in (Django's UserSettings.currency choices). */
export const ACCOUNT_CURRENCIES = ["USD", "EUR", "GBP", "INR", "JPY", "CAD", "AUD", "CHF", "CNY", "SGD"] as const;

const DEFAULT_STARTING_CASH = new Decimal(100000);

/**
 * New accounts must verify their email before signing in when SMTP is set up,
 * unless EMAIL_VERIFICATION=off. Without SMTP no link could reach them, so
 * accounts are verified at sign-up.
 */
export function verificationRequired(): boolean {
  const setting = (process.env.EMAIL_VERIFICATION ?? "").trim().toLowerCase();
  return emailConfigured() && !["off", "false", "0", "no"].includes(setting);
}

function positive(value: unknown): Decimal | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  try {
    const amount = new Decimal(value);
    return amount.isFinite() && amount.gt(0) ? amount : null;
  } catch {
    return null;
  }
}

/**
 * The cash a new account starts with, as a 2-place string. STARTING_CASH is
 * either one amount for every currency or JSON per currency, such as
 * {"USD": 100000, "INR": 1000000}; currencies it leaves out get 100,000.
 */
export function startingCash(currency: string): string {
  const raw = (process.env.STARTING_CASH ?? "").trim();
  let amount: Decimal | null = null;
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        amount = positive((parsed as Record<string, unknown>)[currency]);
      } else {
        amount = positive(parsed);
      }
    } catch {
      console.warn('[auth] STARTING_CASH is not valid JSON; use a number or {"USD": 100000, ...}.');
    }
  }
  return (amount ?? DEFAULT_STARTING_CASH).toFixed(2);
}
