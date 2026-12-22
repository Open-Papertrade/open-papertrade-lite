/**
 * GET /api/users/profile: the account, its settings, and the parts of its
 * value besides buying power and holdings (Django's UserProfileView).
 * PATCH /api/users/profile: change the name, email or username.
 */
import { and, eq, ne } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getDb } from "@/server/db";
import { users } from "@/server/db/schema";
import { fail, handle, json, readBody } from "@/server/http";
import { requireUser } from "@/server/auth/session";
import { USERNAME_ERROR, USERNAME_PATTERN, looksLikeEmail } from "@/server/auth/validation";
import { getSettings, settingsToDict, userToDict } from "@/server/serialize";
import { num } from "@/server/trading/decimal";
import { syncLimitOrders } from "@/server/trading/limit-check";
import { valueAccount } from "@/server/trading/valuation";

export const GET = handle(async (req: NextRequest) => {
  let user = await requireUser(req);
  const db = await getDb();
  if (await syncLimitOrders(user.id)) {
    [user] = await db.select().from(users).where(eq(users.id, user.id));
  }
  const settings = await getSettings(db, user.id);
  // No prices are needed for these parts.
  const valuation = await valueAccount(user, { quotes: new Map() });
  return json({
    profile: userToDict(user),
    settings: settingsToDict(settings),
    account: {
      currency: valuation.currency,
      reserved: num(valuation.reserved), // pending BUY limit orders
      allocated: num(valuation.allocated), // copy trading: always 0 here
      contributed: num(valuation.contributed), // the starting balance, net of transfers with friends
    },
  });
});

export const PATCH = handle(async (req: NextRequest) => {
  const user = await requireUser(req);
  const body = await readBody(req);
  const db = await getDb();
  const changes: Partial<typeof users.$inferInsert> = {};

  if ("name" in body) {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) throw fail(400, "Enter your name.");
    if (Array.from(name).length > 100) throw fail(400, "Your name can be at most 100 characters.");
    changes.name = name;
  }
  if ("email" in body) {
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (email !== user.email) {
      if (!looksLikeEmail(email)) throw fail(400, "Enter a valid email address.");
      const [taken] = await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.email, email), ne(users.id, user.id)))
        .limit(1);
      if (taken) throw fail(400, "This email is already used by another account.");
      changes.email = email;
    }
  }
  if ("username" in body) {
    const username = typeof body.username === "string" ? body.username.trim().toLowerCase() : "";
    if (username !== user.username) {
      if (!USERNAME_PATTERN.test(username)) throw fail(400, USERNAME_ERROR);
      const [taken] = await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.username, username), ne(users.id, user.id)))
        .limit(1);
      if (taken) throw fail(400, "This username is already taken");
      changes.username = username;
    }
  }

  try {
    const [saved] = await db
      .update(users)
      .set({ ...changes, updatedAt: new Date() })
      .where(eq(users.id, user.id))
      .returning();
    return json(userToDict(saved));
  } catch (err) {
    // Taken by another account between the check and the save.
    if (isUniqueViolation(err)) throw fail(400, "This username or email is already taken");
    throw err;
  }
});

function isUniqueViolation(err: unknown): boolean {
  const code = (e: unknown) => (e && typeof e === "object" && "code" in e ? (e as { code: unknown }).code : undefined);
  return code(err) === "23505" || code((err as { cause?: unknown } | null)?.cause) === "23505";
}
