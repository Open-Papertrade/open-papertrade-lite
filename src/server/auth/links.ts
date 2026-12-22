/**
 * The emailed links that verify an address or reset a password. Only the
 * token's SHA-256 is stored, so the link in the email is the one usable copy.
 */
import { eq } from "drizzle-orm";
import { getDb } from "../db";
import { users, type User } from "../db/schema";
import { appUrl, sendPasswordResetEmail, sendVerificationEmail } from "../email";
import { hashToken, newToken } from "./session";

/** How long each kind of link works, as the emails say. */
export const VERIFY_LINK_MS = 24 * 3600 * 1000;
export const RESET_LINK_MS = 3600 * 1000;
/** The least time between two emails of the same kind to one account. */
export const RESEND_WAIT_SECONDS = 60;

/** Seconds left before another email may be sent, or 0. Matches Django's whole-second countdown. */
export function secondsToWait(lastSentAt: Date | null): number {
  if (!lastSentAt) return 0;
  const elapsed = (Date.now() - lastSentAt.getTime()) / 1000;
  return elapsed < RESEND_WAIT_SECONDS ? Math.trunc(RESEND_WAIT_SECONDS - elapsed) : 0;
}

/** Stores a new verification token for `user` and emails the link. */
export async function sendVerificationLink(req: Request, user: User): Promise<boolean> {
  const token = newToken();
  const db = await getDb();
  await db
    .update(users)
    .set({ emailVerificationTokenHash: hashToken(token), emailVerificationSentAt: new Date() })
    .where(eq(users.id, user.id));
  return sendVerificationEmail(user.email, `${appUrl(req)}/verify-email?token=${token}`);
}

/** Stores a new reset token for `user` and emails the link. */
export async function sendResetLink(req: Request, user: User): Promise<boolean> {
  const token = newToken();
  const db = await getDb();
  await db
    .update(users)
    .set({ passwordResetTokenHash: hashToken(token), passwordResetSentAt: new Date() })
    .where(eq(users.id, user.id));
  return sendPasswordResetEmail(user.email, `${appUrl(req)}/reset-password?token=${token}`);
}

/** The user an emailed token belongs to, by its hash. */
export async function userByToken(kind: "verify" | "reset", token: string): Promise<User | null> {
  const db = await getDb();
  const column = kind === "verify" ? users.emailVerificationTokenHash : users.passwordResetTokenHash;
  const [user] = await db.select().from(users).where(eq(column, hashToken(token))).limit(1);
  return user ?? null;
}
