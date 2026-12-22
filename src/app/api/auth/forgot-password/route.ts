// POST /api/auth/forgot-password: email a password reset link.
import { eq } from "drizzle-orm";
import { getDb } from "@/server/db";
import { users } from "@/server/db/schema";
import { fail, handle, json, readBody } from "@/server/http";
import { emailConfigured } from "@/server/email";
import { secondsToWait, sendResetLink } from "@/server/auth/links";
import { anonThrottle } from "@/server/auth/throttle";
import { text } from "@/server/auth/validation";

// The same answer whether or not the email has an account.
const SENT = "If an account exists with this email, a password reset link has been sent.";

export const POST = handle(async (req) => {
  const limited = await anonThrottle(req);
  if (limited) return limited;

  const email = text(await readBody(req), "email").trim().toLowerCase();
  if (!email) throw fail(400, "Email is required");

  // Django failed at the send with a 500; saying why helps more, and is the same for every address.
  if (!emailConfigured()) {
    throw fail(
      500,
      "Password reset emails aren't available: this server has no email set up. Ask the site's administrator for help.",
    );
  }

  const db = await getDb();
  const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (!user) return json({ message: SENT });

  const wait = secondsToWait(user.passwordResetSentAt);
  if (wait > 0) throw fail(429, `Please wait ${wait} seconds before requesting another reset email.`);

  if (!(await sendResetLink(req, user))) throw fail(500, "Failed to send reset email. Please try again later.");
  return json({ message: SENT });
});
