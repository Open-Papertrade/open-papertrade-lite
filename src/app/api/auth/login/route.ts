// POST /api/auth/login: sign in with email and password (Django's LoginView, without 2FA).
import { eq } from "drizzle-orm";
import { getDb } from "@/server/db";
import { users } from "@/server/db/schema";
import { fail, handle, json, readBody } from "@/server/http";
import { verificationRequired } from "@/server/auth/config";
import { unusableHash, verifyPassword } from "@/server/auth/password";
import { startSession } from "@/server/auth/session";
import { anonThrottle, clearFailures, lockedResponse, recordFailure, secondsLocked } from "@/server/auth/throttle";
import { text } from "@/server/auth/validation";
import { userToDict } from "@/server/serialize";

export const POST = handle(async (req) => {
  const limited = await anonThrottle(req);
  if (limited) return limited;

  const body = await readBody(req);
  const email = text(body, "email").trim().toLowerCase();
  const password = text(body, "password");
  if (!email || !password) throw fail(400, "Email and password are required");

  const locked = await secondsLocked(req, email);
  if (locked) return lockedResponse(locked);

  const db = await getDb();
  const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  // An unknown email is checked against a dummy hash so it takes as long as a wrong password.
  const correct = await verifyPassword(password, user?.passwordHash ?? (await unusableHash()));
  if (!user || !correct) {
    await recordFailure(req, email);
    throw fail(401, "Invalid email or password");
  }
  await clearFailures(email);

  if (verificationRequired() && !user.isEmailVerified) {
    throw fail(403, "Please verify your email before logging in.", { email_not_verified: true, email: user.email });
  }

  const res = json({ user: userToDict(user) });
  await startSession(req, res, user.id);
  return res;
});
