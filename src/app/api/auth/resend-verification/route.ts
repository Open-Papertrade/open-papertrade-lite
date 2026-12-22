// POST /api/auth/resend-verification: email a new verification link.
import { eq } from "drizzle-orm";
import { getDb } from "@/server/db";
import { users } from "@/server/db/schema";
import { fail, handle, json, readBody } from "@/server/http";
import { emailConfigured } from "@/server/email";
import { secondsToWait, sendVerificationLink } from "@/server/auth/links";
import { anonThrottle } from "@/server/auth/throttle";
import { text } from "@/server/auth/validation";

export const POST = handle(async (req) => {
  const limited = await anonThrottle(req);
  if (limited) return limited;

  const email = text(await readBody(req), "email").trim().toLowerCase();
  if (!email) throw fail(400, "Email is required");

  const db = await getDb();
  const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  // Don't reveal whether the email has an account.
  if (!user) return json({ message: "If an account exists with this email, a verification email has been sent." });
  if (user.isEmailVerified) return json({ message: "Email is already verified. You can log in." });

  const wait = secondsToWait(user.emailVerificationSentAt);
  if (wait > 0) throw fail(429, `Please wait ${wait} seconds before requesting another email.`);

  if (!emailConfigured()) {
    throw fail(500, "This server has no email set up, so it can't send verification emails.");
  }
  if (!(await sendVerificationLink(req, user))) {
    throw fail(500, "Failed to send verification email. Please try again later.");
  }
  return json({ message: "Verification email sent. Please check your inbox." });
});
