/**
 * Sign-up settings that Django kept in its SiteSettings table. The lite app
 * has no admin panel, so they come from environment variables.
 */
import { Decimal } from "decimal.js";
import { emailConfigured } from "../email";
import { CENT, quantize } from "../trading/decimal";
import { CREDIT, FxUnavailable, loadFx, normalize } from "../trading/fx";

/** The currencies an account can be held in (Django's UserSettings.currency choices). */
export const ACCOUNT_CURRENCIES = ["USD", "EUR", "GBP", "INR", "JPY", "CAD", "AUD", "CHF", "CNY", "SGD"] as const;

/** What every new account starts with unless STARTING_CASH says otherwise: $20,000, in the account's currency. */
export const STARTING_CASH_USD = new Decimal(20000);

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
 * The cash a new account starts with, as a 2-place string: $20,000 in the
 * account's currency at today's rate. STARTING_CASH overrides it with one
 * amount for every currency, or JSON per currency such as
 * {"USD": 20000, "INR": 1700000}; currencies it leaves out get the $20,000.
 */
export async function startingCash(currency: string): Promise<string> {
  const configured = configuredStartingCash(currency);
  if (configured) return configured.toFixed(2);
  const code = normalize(currency);
  if (code === "USD") return STARTING_CASH_USD.toFixed(2);
  const fx = await loadFx();
  try {
    return quantize(fx.convert(STARTING_CASH_USD, "USD", code, CREDIT), CENT, CREDIT).toFixed(2);
  } catch (err) {
    if (!(err instanceof FxUnavailable)) throw err;
    console.warn(`[auth] no exchange rate for ${code}; starting the account with 20,000 ${code}`);
    return STARTING_CASH_USD.toFixed(2);
  }
}

function configuredStartingCash(currency: string): Decimal | null {
  const raw = (process.env.STARTING_CASH ?? "").trim();
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return positive((parsed as Record<string, unknown>)[normalize(currency)]);
    }
    return positive(parsed);
  } catch {
    console.warn('[auth] STARTING_CASH is not valid JSON; use a number or {"USD": 20000, ...}.');
    return null;
  }
}
