import { beforeEach, describe, expect, it } from "vitest";
import { getDb } from "../db";
import { sessions } from "../db/schema";
import { getSessionUser, endOtherSessions } from "../auth/session";
import { hashPassword, verifyPassword } from "../auth/password";
import { cached, cacheGet, cacheSet, clearMemoryCache } from "../cache";
import { makeUser, request, resetDb, signIn } from "./helpers";

beforeEach(resetDb);

describe("foundation", () => {
  it("hashes and checks passwords", async () => {
    const hash = await hashPassword("pässword one");
    expect(hash.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword("pässword one", hash)).toBe(true);
    expect(await verifyPassword("password one", hash)).toBe(false);
    expect(await verifyPassword("x", "garbage")).toBe(false);
  });

  it("signs a user in with a session cookie and out everywhere", async () => {
    const user = await makeUser();
    const cookie = await signIn(user);
    expect((await getSessionUser(request("/api/auth/me", { cookie })))?.id).toBe(user.id);
    expect(await getSessionUser(request("/api/auth/me", { cookie: "forged" }))).toBeNull();
    const db = await getDb();
    expect((await db.select().from(sessions)).length).toBe(1);
    await endOtherSessions(user.id);
    expect(await getSessionUser(request("/api/auth/me", { cookie }))).toBeNull();
  });

  it("caches values in the database across instances", async () => {
    await cacheSet("k", { a: 1 }, 60);
    clearMemoryCache();
    expect(await cacheGet("k")).toEqual({ a: 1 });
    let calls = 0;
    const compute = async () => { calls += 1; return 5; };
    expect(await cached("n", 60, compute)).toBe(5);
    expect(await cached("n", 60, compute)).toBe(5);
    expect(calls).toBe(1);
  });
});
