/**
 * Limits on guessing passwords, and on how often the public auth endpoints
 * can be called, kept in the throttles table so every serverless instance
 * sees the same counts.
 *
 * Sign-in lockouts (ported from Django's users/login_guard.py): each wrong
 * password counts against the account and against the address it came from.
 * Once either reaches its limit within LOGIN_LOCKOUT_SECONDS, further attempts
 * are refused, right or wrong, until that window has passed. A successful
 * sign-in clears the account's count.
 */
import { createHash } from "node:crypto";
import { eq, inArray, lt, sql } from "drizzle-orm";
import { getDb } from "../db";
import { throttles } from "../db/schema";
import { clientIp, json } from "../http";

/** What a password is being checked for: signing in, or confirming a change while signed in. */
export type GuardScope = "password" | "confirm";

function envInt(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value >= 0 ? value : fallback;
}

function lockoutSeconds(): number {
  return envInt("LOGIN_LOCKOUT_SECONDS", 900);
}

function guardKey(kind: string, value: string): string {
  return `login-guard:${kind}:` + createHash("sha256").update(value.toLowerCase()).digest("hex").slice(0, 32);
}

function guardSubjects(req: Request, account: string, scope: GuardScope): { key: string; limit: number }[] {
  const subjects = [{ key: guardKey("ip", clientIp(req)), limit: envInt("LOGIN_MAX_FAILURES_PER_IP", 30) }];
  if (account) subjects.push({ key: guardKey(`${scope}-account`, account), limit: envInt("LOGIN_MAX_FAILURES", 5) });
  return subjects;
}

/**
 * Adds one to a counter whose window starts with its first hit, and returns
 * the new count and when the window ends. A counter past its window starts over.
 */
async function bump(key: string, windowSeconds: number): Promise<{ count: number; resetAt: Date }> {
  const db = await getDb();
  const now = new Date().toISOString();
  const resetAt = new Date(Date.now() + windowSeconds * 1000);
  const stale = sql`${throttles.resetAt} <= ${now}::timestamptz`;
  const [row] = await db
    .insert(throttles)
    .values({ key, count: 1, resetAt })
    .onConflictDoUpdate({
      target: throttles.key,
      set: {
        count: sql`case when ${stale} then 1 else ${throttles.count} + 1 end`,
        resetAt: sql`case when ${stale} then excluded.reset_at else ${throttles.resetAt} end`,
      },
    })
    .returning({ count: throttles.count, resetAt: throttles.resetAt });
  return row;
}

/** Seconds until this account and address may try again; 0 when they may try now. */
export async function secondsLocked(req: Request, account: string, scope: GuardScope = "password"): Promise<number> {
  const subjects = guardSubjects(req, account, scope);
  const db = await getDb();
  const rows = await db.select().from(throttles).where(inArray(throttles.key, subjects.map((s) => s.key)));
  const now = Date.now();
  let longest = 0;
  for (const row of rows) {
    const limit = subjects.find((s) => s.key === row.key)?.limit ?? Infinity;
    if (row.count >= limit && row.resetAt.getTime() > now) {
      longest = Math.max(longest, Math.ceil((row.resetAt.getTime() - now) / 1000));
    }
  }
  return longest;
}

/** Counts a wrong password against the account and the address. */
export async function recordFailure(req: Request, account: string, scope: GuardScope = "password"): Promise<void> {
  const window = lockoutSeconds();
  for (const subject of guardSubjects(req, account, scope)) await bump(subject.key, window);
}

/** Forgets the account's wrong passwords after a success. The address's count stays. */
export async function clearFailures(account: string, scope: GuardScope = "password"): Promise<void> {
  const db = await getDb();
  await db.delete(throttles).where(eq(throttles.key, guardKey(`${scope}-account`, account)));
}

/** The 429 for a locked account or address, as Django's login_guard.locked_response. */
export function lockedResponse(seconds: number) {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  return json(
    {
      error: `Too many failed attempts. Try again in ${minutes} minute${minutes !== 1 ? "s" : ""}.`,
      code: "locked",
      retryAfter: seconds,
    },
    429,
    { "Retry-After": String(seconds) },
  );
}

/**
 * The public auth endpoints share one limit per address, as Django REST
 * framework's AnonRateThrottle did (100 requests a minute). Returns the 429 to
 * send, or null when the request may go ahead.
 */
export async function anonThrottle(req: Request) {
  const limit = envInt("AUTH_RATE_LIMIT_PER_MINUTE", 100);
  const { count, resetAt } = await bump(`rate:anon:${clientIp(req)}`, 60);
  if (count <= limit) return null;
  const seconds = Math.max(1, Math.ceil((resetAt.getTime() - Date.now()) / 1000));
  return json(
    { error: `Too many requests. Try again in ${seconds} second${seconds !== 1 ? "s" : ""}.`, retryAfter: seconds },
    429,
    { "Retry-After": String(seconds) },
  );
}

/** Deletes counters whose window has passed (for the scheduled job). */
export async function pruneThrottles(): Promise<number> {
  const db = await getDb();
  const deleted = await db.delete(throttles).where(lt(throttles.resetAt, new Date())).returning({ key: throttles.key });
  return deleted.length;
}
