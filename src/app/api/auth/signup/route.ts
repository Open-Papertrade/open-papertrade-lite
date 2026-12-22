// POST /api/auth/signup: create an account (Django's SignupView).
import { eq } from "drizzle-orm";
import { getDb } from "@/server/db";
import { users } from "@/server/db/schema";
import { fail, handle, json, readBody } from "@/server/http";
import { ACCOUNT_CURRENCIES, verificationRequired } from "@/server/auth/config";
import { sendVerificationLink } from "@/server/auth/links";
import { hashPassword } from "@/server/auth/password";
import { startSession } from "@/server/auth/session";
import { createAccount } from "@/server/auth/signup";
import { anonThrottle } from "@/server/auth/throttle";
import {
  MIN_PASSWORD_LENGTH,
  USERNAME_ERROR,
  USERNAME_PATTERN,
  looksLikeEmail,
  passwordProblem,
  text,
} from "@/server/auth/validation";
import { userToDict } from "@/server/serialize";

const EMAIL_TAKEN = "An account with this email already exists";
const USERNAME_TAKEN = "This username is already taken";

export const POST = handle(async (req) => {
  const limited = await anonThrottle(req);
  if (limited) return limited;

  const body = await readBody(req);
  const name = text(body, "name").trim();
  const email = text(body, "email").trim().toLowerCase();
  const password = text(body, "password");
  const username = text(body, "username").trim().toLowerCase();
  const currency = (text(body, "currency").trim() || "USD").toUpperCase();

  if (!name || !email || !password) throw fail(400, "Name, email, and password are required");
  if ([...password].length < MIN_PASSWORD_LENGTH) throw fail(400, "Password must be at least 8 characters");
  if (name.length > 100) throw fail(400, "Name must be 100 characters or fewer.");
  if (!looksLikeEmail(email)) throw fail(400, "Enter a valid email address.");

  const db = await getDb();
  if (username) {
    if (!USERNAME_PATTERN.test(username)) throw fail(400, USERNAME_ERROR);
    const [taken] = await db.select({ id: users.id }).from(users).where(eq(users.username, username)).limit(1);
    if (taken) throw fail(400, USERNAME_TAKEN);
  }
  const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
  if (existing) throw fail(400, EMAIL_TAKEN);

  if (!(ACCOUNT_CURRENCIES as readonly string[]).includes(currency)) {
    throw fail(400, `Invalid currency. Valid options: ${ACCOUNT_CURRENCIES.join(", ")}`);
  }
  const problem = passwordProblem(password, { username, name, email });
  if (problem) throw fail(400, problem);

  const verify = verificationRequired();
  const result = await createAccount({
    name,
    email,
    passwordHash: await hashPassword(password),
    username,
    currency,
    isEmailVerified: !verify,
  });
  if ("conflict" in result) throw fail(400, result.conflict === "email" ? EMAIL_TAKEN : USERNAME_TAKEN);
  const { user } = result;

  if (verify) {
    const sent = await sendVerificationLink(req, user);
    return json(
      {
        email_verification_required: true,
        email_sent: sent,
        message: sent
          ? "Account created. Please check your email to verify your account."
          : "Account created but we could not send the verification email. Please try resending.",
        user: { email: user.email },
      },
      201,
    );
  }

  const res = json({ email_verification_required: false, user: userToDict(user) }, 201);
  await startSession(req, res, user.id);
  return res;
});
