// POST /api/auth/reset-password: set a new password with the emailed token.
import { eq } from "drizzle-orm";
import { getDb } from "@/server/db";
import { users } from "@/server/db/schema";
import { fail, handle, json, readBody } from "@/server/http";
import { RESET_LINK_MS, userByToken } from "@/server/auth/links";
import { hashPassword } from "@/server/auth/password";
import { endOtherSessions } from "@/server/auth/session";
import { anonThrottle } from "@/server/auth/throttle";
import { MIN_PASSWORD_LENGTH, passwordProblem, text } from "@/server/auth/validation";

export const POST = handle(async (req) => {
  const limited = await anonThrottle(req);
  if (limited) return limited;

  const body = await readBody(req);
  const token = text(body, "token").trim();
  const password = text(body, "password");
  if (!token || !password) throw fail(400, "Token and new password are required");
  if ([...password].length < MIN_PASSWORD_LENGTH) throw fail(400, "Password must be at least 8 characters");

  const user = await userByToken("reset", token);
  if (!user) throw fail(400, "Invalid or expired reset token");

  const db = await getDb();
  const sentAt = user.passwordResetSentAt;
  if (sentAt && Date.now() - sentAt.getTime() > RESET_LINK_MS) {
    await db.update(users).set({ passwordResetTokenHash: null }).where(eq(users.id, user.id));
    throw fail(400, "Reset token has expired. Please request a new one.");
  }

  const problem = passwordProblem(password, user);
  if (problem) throw fail(400, problem);

  const now = new Date();
  await db
    .update(users)
    .set({
      passwordHash: await hashPassword(password),
      passwordResetTokenHash: null,
      passwordChangedAt: now,
      updatedAt: now,
      // The link reached this inbox, which is what verifying the address proves. Without
      // this, someone who never verified would reset their password and still be refused.
      isEmailVerified: true,
      emailVerificationTokenHash: null,
    })
    .where(eq(users.id, user.id));
  // Whoever had the old password is signed out everywhere.
  await endOtherSessions(user.id);

  return json({ message: "Password reset successfully. You can now log in." });
});
