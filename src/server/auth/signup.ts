/**
 * Creating an account: the user row, its settings row and its starting cash.
 */
import { randomBytes, randomInt } from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb } from "../db";
import { userSettings, users, type User } from "../db/schema";
import { startingCash } from "./config";

const SUFFIX_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";

async function usernameTaken(username: string): Promise<boolean> {
  const db = await getDb();
  const [row] = await db.select({ id: users.id }).from(users).where(eq(users.username, username)).limit(1);
  return Boolean(row);
}

/** A username from a display name ("Ada Lovelace" -> "ada-lovelace"), with a random suffix when taken. */
export async function generateUsername(name: string): Promise<string> {
  let slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  // Django gave "-user" for names with no Latin letters or digits, which isn't a valid username.
  if (slug.length < 3) slug = slug ? `${slug}-user` : "user";
  // Leave room for the suffix.
  slug = slug.slice(0, 26).replace(/-+$/, "");

  if (!(await usernameTaken(slug))) return slug;
  for (let i = 0; i < 10; i++) {
    const suffix = Array.from({ length: 4 }, () => SUFFIX_CHARS[randomInt(SUFFIX_CHARS.length)]).join("");
    const candidate = `${slug}-${suffix}`.slice(0, 30);
    if (!(await usernameTaken(candidate))) return candidate;
  }
  return `${slug}-${randomBytes(2).toString("hex")}`.slice(0, 30);
}

export interface NewAccount {
  name: string;
  /** Lower-cased. */
  email: string;
  passwordHash: string;
  /** Lower-cased; empty to generate one from the name. */
  username: string;
  currency: string;
  isEmailVerified: boolean;
}

export type CreateResult = { user: User } | { conflict: "email" | "username" };

/**
 * Inserts the user and their settings in one transaction. Another sign-up can
 * take the email or username between the checks and the insert, so a
 * conflict is reported rather than thrown; a generated username is retried.
 */
export async function createAccount(account: NewAccount): Promise<CreateResult> {
  const db = await getDb();
  const cash = await startingCash(account.currency);
  for (let attempt = 0; attempt < 3; attempt++) {
    const username = account.username || (await generateUsername(account.name));
    const user = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(users)
        .values({
          name: account.name,
          username,
          email: account.email,
          passwordHash: account.passwordHash,
          isEmailVerified: account.isEmailVerified,
          buyingPower: cash,
          initialBalance: cash,
        })
        .onConflictDoNothing()
        .returning();
      if (created) await tx.insert(userSettings).values({ userId: created.id, currency: account.currency });
      return created;
    });
    if (user) return { user };

    const [sameEmail] = await db.select({ id: users.id }).from(users).where(eq(users.email, account.email)).limit(1);
    if (sameEmail) return { conflict: "email" };
    if (account.username) return { conflict: "username" };
  }
  return { conflict: "username" };
}
