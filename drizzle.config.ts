import { defineConfig } from "drizzle-kit";

// `npm run db:generate` writes SQL migrations from the schema into ./drizzle.
// They are applied by scripts/migrate.mjs (Neon) or on start-up (local PGlite).
export default defineConfig({
  schema: "./src/server/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
});
