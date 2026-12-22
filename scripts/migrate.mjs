// Applies the SQL migrations in ./drizzle to the database in DATABASE_URL (Neon).
// Vercel runs this before every build (the "vercel-build" script), so a deploy
// never starts against an out-of-date database.
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";

const url = process.env.DATABASE_URL;
if (!url) {
  console.log("migrate: DATABASE_URL is not set, so there is nothing to migrate (local runs use PGlite and migrate on start-up).");
  process.exit(0);
}
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const pool = new pg.Pool({ connectionString: url, max: 1 });
try {
  await migrate(drizzle(pool), { migrationsFolder: path.join(root, "drizzle") });
  console.log("migrate: the database is up to date.");
} finally {
  await pool.end();
}
