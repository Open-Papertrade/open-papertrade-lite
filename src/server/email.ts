/**
 * Outgoing email over SMTP (nodemailer), configured by environment variables:
 *
 *   SMTP_HOST        the server, e.g. smtp.gmail.com (required)
 *   SMTP_PORT        default 587
 *   SMTP_SECURE      "true" for TLS from the start (port 465); default: true only on port 465.
 *                    Otherwise the connection is upgraded with STARTTLS when the server offers it.
 *   SMTP_USER, SMTP_PASSWORD   the login, when the server needs one
 *   EMAIL_FROM       the From address (default SMTP_USER)
 *   EMAIL_FROM_NAME  the From name (default "Open Papertrade")
 *
 * Links in emails point at APP_URL, or the address the request came in on.
 */
import { Decimal } from "decimal.js";
import { createTransport } from "nodemailer";
import { passwordResetEmail, priceAlertEmail, verificationEmail } from "./email-templates";

interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  password: string;
  from: string;
  fromName: string;
}

const TIMEOUT_MS = 10_000;

function env(name: string): string {
  return (process.env[name] ?? "").trim();
}

function truthy(value: string): boolean {
  return ["1", "true", "yes", "on"].includes(value.toLowerCase());
}

function smtpConfig(): SmtpConfig | null {
  const host = env("SMTP_HOST");
  const user = env("SMTP_USER");
  const from = env("EMAIL_FROM") || user;
  if (!host || !from) return null;
  const port = Number(env("SMTP_PORT") || 587);
  const secureSetting = env("SMTP_SECURE");
  return {
    host,
    port: Number.isInteger(port) && port > 0 ? port : 587,
    secure: secureSetting ? truthy(secureSetting) : port === 465,
    user,
    password: process.env.SMTP_PASSWORD ?? "",
    from,
    fromName: env("EMAIL_FROM_NAME") || "Open Papertrade",
  };
}

/** True when SMTP is configured, so emails can be sent. */
export function emailConfigured(): boolean {
  return smtpConfig() !== null;
}

/**
 * The app's address for links in emails: APP_URL; else, on Vercel's production
 * deployment, its production address; else the request's origin; else the
 * deployment's own address.
 *
 * The production address comes before the request because a request's Host can
 * be set by whoever sends it, and a reset link must never point anywhere else.
 */
export function appUrl(req?: Request): string {
  const configured = env("APP_URL");
  if (configured) return configured.replace(/\/+$/, "");
  const production = env("VERCEL_PROJECT_PRODUCTION_URL");
  if (env("VERCEL_ENV") === "production" && production) return `https://${production}`;
  if (req) {
    try {
      return new URL(req.url).origin;
    } catch {
      // fall through
    }
  }
  const vercel = production || env("VERCEL_URL");
  if (vercel) return `https://${vercel}`;
  return "http://localhost:3000";
}

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

/** Sends an email. Resolves false (and logs) when it couldn't be sent; never throws. */
export async function sendEmail(message: EmailMessage): Promise<boolean> {
  const config = smtpConfig();
  if (!config) {
    console.warn(`[email] Not sent ("${message.subject}"): SMTP_HOST and EMAIL_FROM are not set.`);
    return false;
  }
  try {
    const transport = createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      auth: config.user && config.password ? { user: config.user, pass: config.password } : undefined,
      connectionTimeout: TIMEOUT_MS,
      greetingTimeout: TIMEOUT_MS,
      socketTimeout: TIMEOUT_MS,
    });
    await transport.sendMail({
      from: { name: config.fromName, address: config.from },
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
    });
    return true;
  } catch (err) {
    console.error(`[email] Failed to send "${message.subject}" to ${message.to}:`, err);
    return false;
  }
}

/** The email with the link that verifies a new account's address. */
export function sendVerificationEmail(to: string, url: string): Promise<boolean> {
  return sendEmail({ to, subject: "Verify your email - Open Papertrade", ...verificationEmail(url) });
}

/** The email with a password reset link. */
export function sendPasswordResetEmail(to: string, url: string): Promise<boolean> {
  return sendEmail({ to, subject: "Reset your password - Open Papertrade", ...passwordResetEmail(url) });
}

/** "160.500000" -> "160.5", as Django's Decimal.normalize() printed it. */
function plainNumber(value: string): string {
  try {
    return new Decimal(value).toFixed();
  } catch {
    return value;
  }
}

/** The email for a price alert whose target was crossed. Prices are strings in the stock's currency. */
export async function sendPriceAlertEmail(args: {
  to: string;
  name: string;
  symbol: string;
  condition: "above" | "below";
  targetPrice: string;
  price: string;
  currency: string;
  appUrl: string;
}): Promise<boolean> {
  const unit = args.currency ? ` ${args.currency}` : "";
  const body = priceAlertEmail({
    symbol: args.symbol,
    condition: args.condition,
    target: `${plainNumber(args.targetPrice)}${unit}`,
    price: `${plainNumber(args.price)}${unit}`,
    watchlistUrl: `${args.appUrl.replace(/\/+$/, "")}/watchlist`,
  });
  return sendEmail({ to: args.to, subject: `${args.symbol} price alert - Open Papertrade`, ...body });
}
