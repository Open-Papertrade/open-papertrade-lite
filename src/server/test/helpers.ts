/**
 * Helpers for server tests. Tests run against an in-memory PGlite
 * (vitest.config.ts sets PGLITE_DIR=memory), emptied by `resetDb`.
 */
import { sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getDb } from "../db";
import { userSettings, users, type User } from "../db/schema";
import { hashPassword } from "../auth/password";
import { SESSION_COOKIE, startSession } from "../auth/session";
import { NextResponse } from "next/server";
import { clearMemoryCache } from "../cache";

export async function resetDb(): Promise<void> {
  const db = await getDb();
  await db.execute(sql`TRUNCATE users, cache_entries, throttles CASCADE`);
  clearMemoryCache();
}

let counter = 0;
const testHash = hashPassword("correct horse battery");

/** A verified user with settings. Password: "correct horse battery". */
export async function makeUser(
  overrides: Partial<typeof users.$inferInsert> = {},
  settings: Partial<typeof userSettings.$inferInsert> = {},
): Promise<User> {
  const db = await getDb();
  counter += 1;
  const [user] = await db
    .insert(users)
    .values({
      name: `Test User ${counter}`,
      username: `test-user-${counter}`,
      email: `user${counter}@example.com`,
      passwordHash: await testHash,
      isEmailVerified: true,
      ...overrides,
    })
    .returning();
  await db.insert(userSettings).values({ userId: user.id, ...settings });
  return user;
}

/** A session cookie for `user`, to pass to `request`. */
export async function signIn(user: User): Promise<string> {
  const res = NextResponse.json({});
  await startSession(new Request("http://localhost/"), res, user.id);
  const token = res.cookies.get(SESSION_COOKIE)?.value;
  if (!token) throw new Error("no session cookie");
  return token;
}

/** A request for a route handler: `request("/api/users/holdings", { cookie })`. */
export function request(
  path: string,
  init: { method?: string; body?: unknown; cookie?: string; headers?: Record<string, string> } = {},
): NextRequest {
  const headers = new Headers(init.headers);
  if (init.cookie) headers.set("cookie", `${SESSION_COOKIE}=${init.cookie}`);
  if (init.body !== undefined) headers.set("content-type", "application/json");
  return new NextRequest(new URL(path, "http://localhost"), {
    method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

/** Route params, the way Next 16 passes them. */
export function params<P extends Record<string, string>>(p: P): { params: Promise<P> } {
  return { params: Promise.resolve(p) };
}
