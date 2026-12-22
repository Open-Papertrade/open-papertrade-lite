// POST /api/users/theme: set the colour theme (DARK, LIGHT or AUTO).
import { getDb } from "@/server/db";
import { userSettings } from "@/server/db/schema";
import { fail, handle, json, readBody } from "@/server/http";
import { requireUser } from "@/server/auth/session";

const THEMES = ["DARK", "LIGHT", "AUTO"];

export const POST = handle(async (req) => {
  const user = await requireUser(req);
  const body = await readBody(req);
  const raw = body.theme ?? "DARK";
  const theme = typeof raw === "string" ? raw.toUpperCase() : "";
  if (!THEMES.includes(theme)) throw fail(400, "Invalid theme");

  const db = await getDb();
  await db
    .insert(userSettings)
    .values({ userId: user.id, theme })
    .onConflictDoUpdate({ target: userSettings.userId, set: { theme } });
  return json({ success: true, theme });
});
