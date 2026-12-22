// POST /api/auth/verify-email: confirm an address with the emailed token, and sign in.
import { eq } from "drizzle-orm";
import { getDb } from "@/server/db";
import { users } from "@/server/db/schema";
import { fail, handle, json, readBody } from "@/server/http";
import { VERIFY_LINK_MS, userByToken } from "@/server/auth/links";
import { startSession } from "@/server/auth/session";
import { anonThrottle } from "@/server/auth/throttle";
import { text } from "@/server/auth/validation";
import { userToDict } from "@/server/serialize";

export const POST = handle(async (req) => {
  const limited = await anonThrottle(req);
  if (limited) return limited;

  const token = text(await readBody(req), "token").trim();
  if (!token) throw fail(400, "Verification token is required");

  const user = await userByToken("verify", token);
  if (!user) throw fail(400, "This link is invalid or has already been used. If your email isn't verified yet, log in to get a new link.");

  let message = "Email already verified";
  let verified = user;
  if (!user.isEmailVerified) {
    // The email promises 24 hours; Django never checked.
    const sentAt = user.emailVerificationSentAt;
    if (sentAt && Date.now() - sentAt.getTime() > VERIFY_LINK_MS) {
      throw fail(400, "Verification token has expired. Please request a new one.");
    }
    const db = await getDb();
    [verified] = await db
      .update(users)
      .set({ isEmailVerified: true, emailVerificationTokenHash: null })
      .where(eq(users.id, user.id))
      .returning();
    message = "Email verified successfully";
  }

  const res = json({ message, user: userToDict(verified) });
  await startSession(req, res, verified.id);
  return res;
});
