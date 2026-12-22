/**
 * The database connection.
 *
 * - With DATABASE_URL set (Neon in production, use its pooled connection
 *   string), it connects with node-postgres.
 * - Without it, it runs Postgres in-process with PGlite: in `.data/pglite` for
 *   local development, or in memory when PGLITE_DIR=memory (tests). PGlite
 *   applies the migrations itself on first use.
 */
import path from "node:path";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "./schema";

export type DB = NodePgDatabase<typeof schema>;
/** A transaction handle: pass it down so every write in a fill commits together. */
export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
/** Either the database or a transaction inside it. */
export type Queryable = DB | Tx;

type Holder = { promise?: Promise<DB>; close?: () => Promise<void> };
// Kept on globalThis so Next's hot reload doesn't open a second PGlite on the same folder.
const holder: Holder = ((globalThis as Record<string, unknown>).__openPapertradeDb ??= {}) as Holder;

export function getDb(): Promise<DB> {
  holder.promise ??= connect().catch((err) => {
    holder.promise = undefined;
    throw err;
  });
  return holder.promise;
}

/** Closes the connection (tests and scripts). */
export async function closeDb(): Promise<void> {
  const close = holder.close;
  holder.promise = undefined;
  holder.close = undefined;
  if (close) await close();
}

async function connect(): Promise<DB> {
  const url = process.env.DATABASE_URL;
  if (url) {
    const { Pool } = await import("pg");
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const pool = new Pool({
      connectionString: url,
      // A serverless instance handles one request at a time; Neon's pooler does the sharing.
      max: Number(process.env.DATABASE_POOL_MAX ?? 3),
      idleTimeoutMillis: 10_000,
    });
    holder.close = () => pool.end();
    return drizzle(pool, { schema });
  }

  if (process.env.VERCEL) {
    throw new Error(
      "DATABASE_URL is not set. Add your Neon connection string (the pooled one) in the Vercel project's environment variables.",
    );
  }

  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  const dir = process.env.PGLITE_DIR ?? path.join(process.cwd(), ".data", "pglite");
  const client = dir === "memory" ? new PGlite() : new PGlite(dir);
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });
  holder.close = () => client.close();
  // The two drivers share drizzle's Postgres API; only the result type differs.
  return db as unknown as DB;
}
