/**
 * A shared cache in the database (table cache_entries), with a short-lived
 * copy in this instance's memory. Serverless instances share no memory, so the
 * database copy is what keeps quotes and exchange rates from being fetched by
 * every instance.
 */
import { lt, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "./db";
import { cacheEntries } from "./db/schema";

type Entry = { value: unknown; expiresAt: number };
const memory = new Map<string, Entry>();
const MEMORY_LIMIT = 2000;

function remember(key: string, value: unknown, expiresAt: number): void {
  if (memory.size >= MEMORY_LIMIT) {
    const oldest = memory.keys().next().value;
    if (oldest !== undefined) memory.delete(oldest);
  }
  memory.set(key, { value, expiresAt });
}

export async function cacheGet<T>(key: string): Promise<T | null> {
  const now = Date.now();
  const hit = memory.get(key);
  if (hit && hit.expiresAt > now) return hit.value as T;
  const db = await getDb();
  const [row] = await db.select().from(cacheEntries).where(eq(cacheEntries.key, key)).limit(1);
  if (!row || row.expiresAt.getTime() <= now) return null;
  remember(key, row.value, row.expiresAt.getTime());
  return row.value as T;
}

/** Many keys at once; missing and expired keys are left out. */
export async function cacheGetMany<T>(keys: string[]): Promise<Map<string, T>> {
  const now = Date.now();
  const found = new Map<string, T>();
  const missing: string[] = [];
  for (const key of keys) {
    const hit = memory.get(key);
    if (hit && hit.expiresAt > now) found.set(key, hit.value as T);
    else missing.push(key);
  }
  if (missing.length) {
    const db = await getDb();
    const rows = await db.select().from(cacheEntries).where(inArray(cacheEntries.key, missing));
    for (const row of rows) {
      if (row.expiresAt.getTime() <= now) continue;
      remember(row.key, row.value, row.expiresAt.getTime());
      found.set(row.key, row.value as T);
    }
  }
  return found;
}

export async function cacheSet(key: string, value: unknown, ttlSeconds: number): Promise<void> {
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
  remember(key, value, expiresAt.getTime());
  const db = await getDb();
  await db
    .insert(cacheEntries)
    .values({ key, value: value as object, expiresAt })
    .onConflictDoUpdate({ target: cacheEntries.key, set: { value: value as object, expiresAt } });
}

/** Stores many values in one write (bulk quotes). */
export async function cacheSetMany(entries: Array<[key: string, value: unknown]>, ttlSeconds: number): Promise<void> {
  if (!entries.length) return;
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
  // One row per key: Postgres refuses an upsert that touches the same row twice.
  const unique = new Map(entries);
  for (const [key, value] of unique) remember(key, value, expiresAt.getTime());
  const db = await getDb();
  await db
    .insert(cacheEntries)
    .values([...unique].map(([key, value]) => ({ key, value: value as object, expiresAt })))
    .onConflictDoUpdate({ target: cacheEntries.key, set: { value: sql`excluded.value`, expiresAt } });
}

export async function cacheDelete(key: string): Promise<void> {
  memory.delete(key);
  const db = await getDb();
  await db.delete(cacheEntries).where(eq(cacheEntries.key, key));
}

/** Deletes every key starting with `prefix`. */
export async function cacheDeletePrefix(prefix: string): Promise<void> {
  for (const key of [...memory.keys()]) if (key.startsWith(prefix)) memory.delete(key);
  const db = await getDb();
  await db.delete(cacheEntries).where(sql`${cacheEntries.key} like ${prefix.replace(/[%_\\]/g, "\\$&") + "%"}`);
}

/** Returns the cached value, or computes, stores and returns it. `null` results are not cached. */
export async function cached<T>(key: string, ttlSeconds: number, compute: () => Promise<T | null>): Promise<T | null> {
  const hit = await cacheGet<T>(key);
  if (hit !== null) return hit;
  const value = await compute();
  if (value !== null && value !== undefined) await cacheSet(key, value, ttlSeconds);
  return value;
}

/** Removes expired rows (the scheduled tick calls this). */
export async function pruneCache(): Promise<number> {
  const db = await getDb();
  const deleted = await db.delete(cacheEntries).where(lt(cacheEntries.expiresAt, new Date())).returning({ key: cacheEntries.key });
  return deleted.length;
}

/** For tests: forget this instance's memory copy. */
export function clearMemoryCache(): void {
  memory.clear();
}
