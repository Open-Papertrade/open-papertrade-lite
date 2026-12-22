/**
 * Sign-in sessions.
 *
 * The browser holds a random token in an httpOnly cookie; the database holds
 * only its SHA-256, so a leaked database can't be used to sign in. Sessions
 * last 30 days from the last visit. Signing out, changing the password or
 * resetting it deletes session rows.
 *
 * Handlers pass the request in and set cookies on their own response, so the
 * helpers also work in tests without Next's request scope.
 */
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, ne } from "drizzle-orm";
import type { NextRequest, NextResponse } from "next/server";
import { getDb } from "../db";
import { sessions, users, type User } from "../db/schema";
import { fail, isHttps } from "../http";

export const SESSION_COOKIE = "op_session";
const SESSION_DAYS = 30;
const SESSION_MS = SESSION_DAYS * 24 * 3600 * 1000;
/** Extend a session at most once an hour, to keep writes down. */
const RENEW_AFTER_MS = 3600 * 1000;

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** A random token for a cookie or an emailed link. */
export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

function setCookie(req: Request, res: NextResponse, token: string): void {
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: isHttps(req),
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_DAYS * 24 * 3600,
  });
}

/** Signs the user in on this browser: stores a session and sets the cookie on `res`. */
export async function startSession(req: Request, res: NextResponse, userId: string): Promise<void> {
  const db = await getDb();
  const token = newToken();
  await db.insert(sessions).values({
    id: hashToken(token),
    userId,
    expiresAt: new Date(Date.now() + SESSION_MS),
    userAgent: (req.headers.get("user-agent") ?? "").slice(0, 200),
  });
  setCookie(req, res, token);
}

/** The signed-in user, or null. Extends the session when it was last seen over an hour ago. */
export async function getSessionUser(req: NextRequest): Promise<User | null> {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const db = await getDb();
  const id = hashToken(token);
  const now = new Date();
  const [row] = await db
    .select({ user: users, lastSeenAt: sessions.lastSeenAt })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.id, id), gt(sessions.expiresAt, now)))
    .limit(1);
  if (!row) return null;
  if (now.getTime() - row.lastSeenAt.getTime() > RENEW_AFTER_MS) {
    await db
      .update(sessions)
      .set({ lastSeenAt: now, expiresAt: new Date(now.getTime() + SESSION_MS) })
      .where(eq(sessions.id, id));
  }
  return row.user;
}

/** The signed-in user, or a 401. */
export async function requireUser(req: NextRequest): Promise<User> {
  const user = await getSessionUser(req);
  if (!user) throw fail(401, "Sign in to continue.");
  return user;
}

/** Re-sends the session cookie with a fresh 30-day lifetime (call from /auth/me and /auth/refresh). */
export function renewCookie(req: NextRequest, res: NextResponse): void {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (token) setCookie(req, res, token);
}

/** Signs this browser out. */
export async function endSession(req: NextRequest, res: NextResponse): Promise<void> {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (token) {
    const db = await getDb();
    await db.delete(sessions).where(eq(sessions.id, hashToken(token)));
  }
  res.cookies.set(SESSION_COOKIE, "", { httpOnly: true, secure: isHttps(req), sameSite: "lax", path: "/", maxAge: 0 });
}

/** Signs the user out everywhere, except this browser when `keep` is its request. */
export async function endOtherSessions(userId: string, keep?: NextRequest): Promise<void> {
  const db = await getDb();
  const token = keep?.cookies.get(SESSION_COOKIE)?.value;
  await db
    .delete(sessions)
    .where(token ? and(eq(sessions.userId, userId), ne(sessions.id, hashToken(token))) : eq(sessions.userId, userId));
}
