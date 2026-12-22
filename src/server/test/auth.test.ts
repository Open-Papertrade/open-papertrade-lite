import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../db";
import { sessions, userSettings, users } from "../db/schema";
import { hashToken } from "../auth/session";
import { generateUsername } from "../auth/signup";
import { passwordProblem } from "../auth/validation";
import { appUrl, sendPriceAlertEmail } from "../email";
import { cacheSet } from "../cache";
import { makeUser, request, resetDb, signIn } from "./helpers";
import * as signupRoute from "@/app/api/auth/signup/route";
import * as loginRoute from "@/app/api/auth/login/route";
import * as logoutRoute from "@/app/api/auth/logout/route";
import * as meRoute from "@/app/api/auth/me/route";
import * as refreshRoute from "@/app/api/auth/refresh/route";
import * as verifyRoute from "@/app/api/auth/verify-email/route";
import * as resendRoute from "@/app/api/auth/resend-verification/route";
import * as forgotRoute from "@/app/api/auth/forgot-password/route";
import * as resetRoute from "@/app/api/auth/reset-password/route";
import * as twoFactorRoute from "@/app/api/auth/2fa/verify/route";
import * as maintenanceRoute from "@/app/api/maintenance-status/route";
import * as changeRoute from "@/app/api/users/password/change/route";

const mail = vi.hoisted(() => ({ sendMail: vi.fn() }));
vi.mock("nodemailer", () => ({ createTransport: vi.fn(() => ({ sendMail: mail.sendMail })) }));

const PASSWORD = "correct horse battery";
const ctx = { params: Promise.resolve({}) };

function post(path: string, body: unknown, init: { cookie?: string; ip?: string } = {}) {
  return request(path, { body, cookie: init.cookie, headers: init.ip ? { "x-forwarded-for": init.ip } : undefined });
}

async function body(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

function sessionCookie(res: Response): string | null {
  const match = /op_session=([^;]*)/.exec(res.headers.get("set-cookie") ?? "");
  return match && match[1] ? match[1] : null;
}

/** The token in the link of the last email sent. */
function lastToken(): string {
  const message = mail.sendMail.mock.calls.at(-1)?.[0] as { text: string } | undefined;
  const match = /token=([A-Za-z0-9_-]+)/.exec(message?.text ?? "");
  if (!match) throw new Error("no link in the last email");
  return match[1];
}

function withSmtp() {
  vi.stubEnv("SMTP_HOST", "smtp.example.com");
  vi.stubEnv("EMAIL_FROM", "noreply@example.com");
}

async function userByEmail(email: string) {
  const db = await getDb();
  const [user] = await db.select().from(users).where(eq(users.email, email));
  return user;
}

beforeEach(async () => {
  await resetDb();
  mail.sendMail.mockReset();
  mail.sendMail.mockResolvedValue({ messageId: "test" });
  vi.stubEnv("SMTP_HOST", "");
  vi.stubEnv("EMAIL_FROM", "");
  vi.stubEnv("SMTP_USER", "");
  vi.stubEnv("APP_URL", "https://paper.example.com");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("signup", () => {
  const signup = (b: Record<string, unknown>) => signupRoute.POST(post("/api/auth/signup", b), ctx);

  it("creates a verified account and signs in when email isn't set up", async () => {
    const res = await signup({ name: "Ada Lovelace", email: " Ada@Example.com ", password: PASSWORD });
    expect(res.status).toBe(201);
    const data = await body(res);
    expect(data.email_verification_required).toBe(false);
    const user = data.user as Record<string, unknown>;
    expect(user).toMatchObject({ name: "Ada Lovelace", username: "ada-lovelace", email: "ada@example.com", buyingPower: 20000 });
    expect(sessionCookie(res)).toBeTruthy();
    const row = await userByEmail("ada@example.com");
    expect(row.isEmailVerified).toBe(true);
    const db = await getDb();
    const [settings] = await db.select().from(userSettings).where(eq(userSettings.userId, row.id));
    expect(settings.currency).toBe("USD");
    expect(mail.sendMail).not.toHaveBeenCalled();
  });

  it("gives a taken generated username a suffix", async () => {
    await signup({ name: "Ada Lovelace", email: "a1@example.com", password: PASSWORD });
    const res = await signup({ name: "Ada Lovelace", email: "a2@example.com", password: PASSWORD });
    const username = ((await body(res)).user as { username: string }).username;
    expect(username).toMatch(/^ada-lovelace-[a-z0-9]{4}$/);
    expect(await generateUsername("李")).toBe("user");
    expect(await generateUsername("Al")).toBe("al-user");
  });

  it("starts every account with $20,000 in its currency", async () => {
    await cacheSet("fx:rates", { rates: { USD: 1, INR: 80, EUR: 0.8 }, source: "frankfurter", asOf: null }, 3600);
    const usd = await signup({ name: "Sam", email: "sam@example.com", password: PASSWORD });
    expect(((await body(usd)).user as { buyingPower: number }).buyingPower).toBe(20000);
    const inr = await signup({ name: "Ravi", email: "ravi@example.com", password: PASSWORD, currency: "inr" });
    expect(((await body(inr)).user as { initialBalance: number }).initialBalance).toBe(1600000);
  });

  it("starts each currency with its configured cash", async () => {
    await cacheSet("fx:rates", { rates: { USD: 1, INR: 80, EUR: 0.8 }, source: "frankfurter", asOf: null }, 3600);
    vi.stubEnv("STARTING_CASH", '{"USD": 50000, "INR": 1000000}');
    const res = await signup({ name: "Ravi", email: "ravi@example.com", password: PASSWORD, currency: "inr" });
    expect(((await body(res)).user as { buyingPower: number }).buyingPower).toBe(1000000);
    // Left out: $20,000 at today's rate.
    const eur = await signup({ name: "Eva", email: "eva@example.com", password: PASSWORD, currency: "EUR" });
    expect(((await body(eur)).user as { initialBalance: number }).initialBalance).toBe(16000);
  });

  it("refuses bad input with Django's messages", async () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ name: "Sam", email: "sam@example.com" }, "Name, email, and password are required"],
      [{ name: "Sam", email: "sam@example.com", password: "short" }, "Password must be at least 8 characters"],
      [{ name: "Sam", email: "sam@example.com", password: PASSWORD, username: "-bad" }, "Username must be 3-30 characters"],
      [{ name: "Sam", email: "not-an-email", password: PASSWORD }, "Enter a valid email address."],
      [{ name: "Sam", email: "sam@example.com", password: PASSWORD, currency: "XXX" }, "Invalid currency"],
      [{ name: "Sam", email: "sam@example.com", password: "password123" }, "This password is too common."],
      [{ name: "Sam", email: "sam@example.com", password: "8675309123" }, "This password is entirely numeric."],
      [{ name: "Sam", email: "samantha.jones@example.com", password: "samanthajones" }, "too similar to the email"],
    ];
    for (const [input, error] of cases) {
      const res = await signup(input);
      expect(res.status, error).toBe(400);
      expect((await body(res)).error).toContain(error);
    }
    await makeUser({ email: "taken@example.com", username: "taken" });
    const email = await signup({ name: "Sam", email: "TAKEN@example.com", password: PASSWORD });
    expect((await body(email)).error).toBe("An account with this email already exists");
    const username = await signup({ name: "Sam", email: "sam@example.com", password: PASSWORD, username: "Taken" });
    expect((await body(username)).error).toBe("This username is already taken");
  });

  it("asks new accounts to verify their email when SMTP is set up", async () => {
    withSmtp();
    const res = await signup({ name: "Sam", email: "sam@example.com", password: PASSWORD });
    expect(res.status).toBe(201);
    expect(await body(res)).toMatchObject({ email_verification_required: true, email_sent: true, user: { email: "sam@example.com" } });
    expect(sessionCookie(res)).toBeNull();
    const message = mail.sendMail.mock.calls[0][0] as { to: string; subject: string; text: string; html: string };
    expect(message.to).toBe("sam@example.com");
    expect(message.subject).toBe("Verify your email - Open Papertrade");
    expect(message.text).toContain("https://paper.example.com/verify-email?token=");
    const token = lastToken();
    const row = await userByEmail("sam@example.com");
    expect(row.emailVerificationTokenHash).toBe(hashToken(token));

    const login = await loginRoute.POST(post("/api/auth/login", { email: "sam@example.com", password: PASSWORD }), ctx);
    expect(login.status).toBe(403);
    expect(await body(login)).toMatchObject({ email_not_verified: true, email: "sam@example.com" });

    // The stored hash is not a usable link.
    const stolen = await verifyRoute.POST(post("/api/auth/verify-email", { token: row.emailVerificationTokenHash }), ctx);
    expect(stolen.status).toBe(400);
    const verified = await verifyRoute.POST(post("/api/auth/verify-email", { token }), ctx);
    expect(verified.status).toBe(200);
    expect((await body(verified)).message).toBe("Email verified successfully");
    expect(sessionCookie(verified)).toBeTruthy();
    expect((await userByEmail("sam@example.com")).isEmailVerified).toBe(true);
    const again = await loginRoute.POST(post("/api/auth/login", { email: "sam@example.com", password: PASSWORD }), ctx);
    expect(again.status).toBe(200);
  });

  it("verifies at signup when EMAIL_VERIFICATION=off", async () => {
    withSmtp();
    vi.stubEnv("EMAIL_VERIFICATION", "off");
    const res = await signup({ name: "Sam", email: "sam@example.com", password: PASSWORD });
    expect((await body(res)).email_verification_required).toBe(false);
    expect(sessionCookie(res)).toBeTruthy();
  });

  it("still creates the account when the email can't be sent", async () => {
    withSmtp();
    mail.sendMail.mockRejectedValue(new Error("connection refused"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await signup({ name: "Sam", email: "sam@example.com", password: PASSWORD });
    expect(res.status).toBe(201);
    expect(await body(res)).toMatchObject({ email_verification_required: true, email_sent: false });
    expect(await userByEmail("sam@example.com")).toBeTruthy();
  });
});

describe("verify-email", () => {
  it("refuses missing, unknown and expired tokens", async () => {
    const missing = await verifyRoute.POST(post("/api/auth/verify-email", {}), ctx);
    expect((await body(missing)).error).toBe("Verification token is required");
    const unknown = await verifyRoute.POST(post("/api/auth/verify-email", { token: "nope" }), ctx);
    expect((await body(unknown)).error).toBe("This link is invalid or has already been used. If your email isn't verified yet, log in to get a new link.");
    await makeUser({
      email: "old@example.com",
      isEmailVerified: false,
      emailVerificationTokenHash: hashToken("old-token"),
      emailVerificationSentAt: new Date(Date.now() - 25 * 3600 * 1000),
    });
    const expired = await verifyRoute.POST(post("/api/auth/verify-email", { token: "old-token" }), ctx);
    expect(expired.status).toBe(400);
    expect((await body(expired)).error).toContain("expired");
  });

  it("signs in an already-verified account that follows its link", async () => {
    await makeUser({ email: "done@example.com", emailVerificationTokenHash: hashToken("t") });
    const res = await verifyRoute.POST(post("/api/auth/verify-email", { token: "t" }), ctx);
    expect(res.status).toBe(200);
    expect((await body(res)).message).toBe("Email already verified");
    expect(sessionCookie(res)).toBeTruthy();
  });
});

describe("login", () => {
  const login = (password: string, email = "sam@example.com", ip = "10.0.0.1") =>
    loginRoute.POST(post("/api/auth/login", { email, password }, { ip }), ctx);

  beforeEach(async () => {
    await makeUser({ email: "sam@example.com", name: "Sam" });
  });

  it("signs in and returns the user", async () => {
    const res = await login(PASSWORD, "SAM@example.com");
    expect(res.status).toBe(200);
    const data = await body(res);
    expect((data.user as { email: string }).email).toBe("sam@example.com");
    expect(data).not.toHaveProperty("2fa_required");
    expect(sessionCookie(res)).toBeTruthy();
  });

  it("refuses missing fields and wrong passwords", async () => {
    const missing = await loginRoute.POST(post("/api/auth/login", { email: "sam@example.com" }), ctx);
    expect(missing.status).toBe(400);
    expect((await body(missing)).error).toBe("Email and password are required");
    const wrong = await login("wrong password");
    expect(wrong.status).toBe(401);
    expect((await body(wrong)).error).toBe("Invalid email or password");
  });

  it("locks the account after five wrong passwords, from any address", async () => {
    for (let i = 0; i < 5; i++) expect((await login("wrong")).status).toBe(401);
    const locked = await login(PASSWORD);
    expect(locked.status).toBe(429);
    const data = await body(locked);
    expect(data.code).toBe("locked");
    expect(data.error).toBe("Too many failed attempts. Try again in 15 minutes.");
    expect(locked.headers.get("Retry-After")).toBeTruthy();
    expect((await login(PASSWORD, "sam@example.com", "10.0.0.2")).status).toBe(429);
  });

  it("clears the count on a success", async () => {
    for (let i = 0; i < 4; i++) await login("wrong");
    expect((await login(PASSWORD)).status).toBe(200);
    for (let i = 0; i < 4; i++) await login("wrong");
    expect((await login(PASSWORD)).status).toBe(200);
  });

  it("ends the lock when the window has passed", async () => {
    vi.stubEnv("LOGIN_LOCKOUT_SECONDS", "0");
    for (let i = 0; i < 6; i++) await login("wrong");
    expect((await login(PASSWORD)).status).toBe(200);
  });

  it("counts an unknown email too", async () => {
    for (let i = 0; i < 5; i++) await login("wrong", "nobody@example.com");
    expect((await login("wrong", "nobody@example.com")).status).toBe(429);
  });

  it("locks an address that tries many accounts", async () => {
    vi.stubEnv("LOGIN_MAX_FAILURES_PER_IP", "3");
    for (let i = 0; i < 3; i++) await login("wrong", `someone${i}@example.com`, "10.9.9.9");
    expect((await login(PASSWORD, "sam@example.com", "10.9.9.9")).status).toBe(429);
    expect((await login(PASSWORD, "sam@example.com", "10.0.0.1")).status).toBe(200);
  });

  it("limits how often the public endpoints are called", async () => {
    vi.stubEnv("AUTH_RATE_LIMIT_PER_MINUTE", "2");
    await login(PASSWORD);
    await login(PASSWORD);
    const limited = await login(PASSWORD);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBeTruthy();
  });
});

describe("sessions", () => {
  it("me, refresh and logout", async () => {
    const user = await makeUser();
    const cookie = await signIn(user);

    const anonymous = await meRoute.GET(request("/api/auth/me"), ctx);
    expect(anonymous.status).toBe(401);
    expect((await body(anonymous)).error).toBe("Not authenticated");
    const me = await meRoute.GET(request("/api/auth/me", { cookie }), ctx);
    expect(me.status).toBe(200);
    expect(((await body(me)).user as { id: string }).id).toBe(user.id);
    expect(sessionCookie(me)).toBe(cookie);

    const refreshed = await refreshRoute.POST(request("/api/auth/refresh", { method: "POST", cookie }), ctx);
    expect(refreshed.status).toBe(200);
    expect(await body(refreshed)).toEqual({ success: true });
    const refused = await refreshRoute.POST(request("/api/auth/refresh", { method: "POST", cookie: "forged" }), ctx);
    expect(refused.status).toBe(401);

    const out = await logoutRoute.POST(request("/api/auth/logout", { method: "POST", cookie }), ctx);
    expect(await body(out)).toEqual({ success: true });
    expect((await meRoute.GET(request("/api/auth/me", { cookie }), ctx)).status).toBe(401);
  });

  it("2FA sign-in answers that it isn't available", async () => {
    const res = await twoFactorRoute.POST(post("/api/auth/2fa/verify", { temp_token: "x", code: "123456" }), ctx);
    expect(res.status).toBe(400);
    expect((await body(res)).error).toContain("isn't available");
  });
});

describe("resend-verification", () => {
  const resend = (email: string) => resendRoute.POST(post("/api/auth/resend-verification", { email }), ctx);

  it("answers the same for unknown emails and says when already verified", async () => {
    expect((await body(await resend(""))).error).toBe("Email is required");
    expect((await body(await resend("nobody@example.com"))).message).toBe(
      "If an account exists with this email, a verification email has been sent.",
    );
    await makeUser({ email: "done@example.com" });
    expect((await body(await resend("done@example.com"))).message).toBe("Email is already verified. You can log in.");
  });

  it("sends a new link, at most once a minute", async () => {
    withSmtp();
    await makeUser({ email: "new@example.com", isEmailVerified: false, emailVerificationSentAt: new Date(Date.now() - 61_000) });
    const sent = await resend("NEW@example.com");
    expect(sent.status).toBe(200);
    expect((await body(sent)).message).toBe("Verification email sent. Please check your inbox.");
    expect(mail.sendMail).toHaveBeenCalledTimes(1);
    const soon = await resend("new@example.com");
    expect(soon.status).toBe(429);
    expect((await body(soon)).error).toMatch(/^Please wait \d+ seconds before requesting another email\.$/);
  });
});

describe("password reset", () => {
  const forgot = (email: string) => forgotRoute.POST(post("/api/auth/forgot-password", { email }), ctx);
  const reset = (token: string, password: string) =>
    resetRoute.POST(post("/api/auth/reset-password", { token, password }), ctx);

  it("explains that reset emails need SMTP", async () => {
    await makeUser({ email: "sam@example.com" });
    const res = await forgot("sam@example.com");
    expect(res.status).toBe(500);
    expect((await body(res)).error).toContain("no email set up");
  });

  it("emails a link whose token only the email holds, and signs out everywhere", async () => {
    withSmtp();
    const user = await makeUser({ email: "sam@example.com", name: "Sam" });
    const cookie = await signIn(user);
    const generic = "If an account exists with this email, a password reset link has been sent.";
    expect((await body(await forgot("nobody@example.com"))).message).toBe(generic);
    const res = await forgot("sam@example.com");
    expect(res.status).toBe(200);
    expect((await body(res)).message).toBe(generic);
    const message = mail.sendMail.mock.calls[0][0] as { subject: string; text: string };
    expect(message.subject).toBe("Reset your password - Open Papertrade");
    expect(message.text).toContain("https://paper.example.com/reset-password?token=");
    const token = lastToken();
    const stored = (await userByEmail("sam@example.com")).passwordResetTokenHash!;
    expect(stored).toBe(hashToken(token));

    expect((await forgot("sam@example.com")).status).toBe(429);
    expect((await reset(stored, "An0ther-pass!")).status).toBe(400);
    expect((await body(await reset(token, "short"))).error).toBe("Password must be at least 8 characters");
    expect((await body(await reset(token, "12345678"))).error).toBe("This password is too common.");

    const done = await reset(token, "An0ther-pass!");
    expect(done.status).toBe(200);
    expect((await body(done)).message).toBe("Password reset successfully. You can now log in.");
    const after = await userByEmail("sam@example.com");
    expect(after.passwordResetTokenHash).toBeNull();
    expect(after.passwordChangedAt).not.toBeNull();
    expect((await meRoute.GET(request("/api/auth/me", { cookie }), ctx)).status).toBe(401);
    expect((await reset(token, "Yet-another-1")).status).toBe(400);
    const login = await loginRoute.POST(post("/api/auth/login", { email: "sam@example.com", password: "An0ther-pass!" }), ctx);
    expect(login.status).toBe(200);
  });

  it("refuses a link older than an hour", async () => {
    await makeUser({
      email: "sam@example.com",
      passwordResetTokenHash: hashToken("old"),
      passwordResetSentAt: new Date(Date.now() - 2 * 3600 * 1000),
    });
    const res = await reset("old", "An0ther-pass!");
    expect(res.status).toBe(400);
    expect((await body(res)).error).toBe("Reset token has expired. Please request a new one.");
    expect((await userByEmail("sam@example.com")).passwordResetTokenHash).toBeNull();
  });

  it("counts a reset by email as verifying the address", async () => {
    withSmtp();
    await makeUser({ email: "new@example.com", isEmailVerified: false, emailVerificationTokenHash: hashToken("v") });
    expect((await forgot("new@example.com")).status).toBe(200);
    expect((await reset(lastToken(), "An0ther-pass!")).status).toBe(200);
    const after = await userByEmail("new@example.com");
    expect(after.isEmailVerified).toBe(true);
    expect(after.emailVerificationTokenHash).toBeNull();
    const login = await loginRoute.POST(post("/api/auth/login", { email: "new@example.com", password: "An0ther-pass!" }), ctx);
    expect(login.status).toBe(200);
  });
});

describe("password change", () => {
  const change = (cookie: string | undefined, currentPassword: string, newPassword: string) =>
    changeRoute.POST(post("/api/users/password/change", { currentPassword, newPassword }, { cookie }), ctx);

  it("needs a sign-in", async () => {
    expect((await change(undefined, PASSWORD, "An0ther-pass!")).status).toBe(401);
  });

  it("checks the current password and the new one", async () => {
    const user = await makeUser();
    const cookie = await signIn(user);
    expect((await body(await change(cookie, "", "x"))).error).toBe("Current password and new password are required");
    expect((await body(await change(cookie, "wrong", "An0ther-pass!"))).error).toBe("Current password is incorrect");
    expect((await body(await change(cookie, PASSWORD, "short"))).error).toBe("New password must be at least 8 characters");
    expect((await body(await change(cookie, PASSWORD, PASSWORD))).error).toBe(
      "New password must be different from current password",
    );
    expect((await body(await change(cookie, PASSWORD, "qwerty123"))).error).toBe("This password is too common.");
  });

  it("locks after five wrong current passwords", async () => {
    const user = await makeUser();
    const cookie = await signIn(user);
    for (let i = 0; i < 5; i++) expect((await change(cookie, "wrong", "An0ther-pass!")).status).toBe(400);
    expect((await change(cookie, PASSWORD, "An0ther-pass!")).status).toBe(429);
  });

  it("changes it and signs out the other browsers only", async () => {
    const user = await makeUser({ email: "sam@example.com" });
    const here = await signIn(user);
    const elsewhere = await signIn(user);
    const res = await change(here, PASSWORD, "An0ther-pass!");
    expect(res.status).toBe(200);
    const data = await body(res);
    expect(data.success).toBe(true);
    expect(typeof data.passwordChangedAt).toBe("string");
    expect((await meRoute.GET(request("/api/auth/me", { cookie: here }), ctx)).status).toBe(200);
    expect((await meRoute.GET(request("/api/auth/me", { cookie: elsewhere }), ctx)).status).toBe(401);
    const db = await getDb();
    expect((await db.select().from(sessions).where(eq(sessions.userId, user.id))).length).toBe(1);
    const login = await loginRoute.POST(post("/api/auth/login", { email: "sam@example.com", password: "An0ther-pass!" }), ctx);
    expect(login.status).toBe(200);
  });
});

describe("maintenance status", () => {
  it("is off by default and follows the environment", async () => {
    const off = await body(await maintenanceRoute.GET(request("/api/maintenance-status"), ctx));
    expect(off).toEqual({
      enabled: false,
      message: "We are currently undergoing scheduled maintenance. Please check back soon.",
      links: {},
    });
    vi.stubEnv("MAINTENANCE_MODE", "true");
    vi.stubEnv("MAINTENANCE_MESSAGE", "Back at noon.");
    vi.stubEnv("CONTACT_EMAIL", "help@example.com");
    const on = await body(await maintenanceRoute.GET(request("/api/maintenance-status"), ctx));
    expect(on).toEqual({ enabled: true, message: "Back at noon.", links: { email: "help@example.com" } });
  });
});

describe("email", () => {
  it("links to the production address on Vercel, whatever host the request names", () => {
    vi.stubEnv("APP_URL", "");
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "paper.vercel.app");
    expect(appUrl(new Request("https://attacker.example/api/auth/forgot-password"))).toBe("https://paper.vercel.app");
    // A preview deployment links to itself.
    vi.stubEnv("VERCEL_ENV", "preview");
    expect(appUrl(new Request("https://paper-git-x.vercel.app/api/auth/forgot-password"))).toBe("https://paper-git-x.vercel.app");
    vi.stubEnv("APP_URL", "https://paper.example.com/");
    expect(appUrl(new Request("https://attacker.example/x"))).toBe("https://paper.example.com");
  });

  it("sends price alert emails with plain numbers and the watchlist link", async () => {
    withSmtp();
    const sent = await sendPriceAlertEmail({
      to: "sam@example.com",
      name: "Sam",
      symbol: "AAPL",
      condition: "above",
      targetPrice: "160.000000",
      price: "161.250000",
      currency: "USD",
      appUrl: "https://paper.example.com/",
    });
    expect(sent).toBe(true);
    const message = mail.sendMail.mock.calls[0][0] as { from: unknown; subject: string; text: string; html: string };
    expect(message.from).toEqual({ name: "Open Papertrade", address: "noreply@example.com" });
    expect(message.subject).toBe("AAPL price alert - Open Papertrade");
    expect(message.text).toContain("AAPL rose above 160 USD");
    expect(message.text).toContain("The last price was 161.25 USD.");
    expect(message.html).toContain('href="https://paper.example.com/watchlist"');
  });

  it("doesn't send without SMTP", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const sent = await sendPriceAlertEmail({
      to: "sam@example.com", name: "Sam", symbol: "AAPL", condition: "below",
      targetPrice: "1", price: "0.9", currency: "USD", appUrl: "https://x",
    });
    expect(sent).toBe(false);
    expect(mail.sendMail).not.toHaveBeenCalled();
  });
});

describe("password checks", () => {
  it("follows Django's validators", () => {
    expect(passwordProblem("correct horse battery", { username: "sam", name: "Sam", email: "sam@example.com" })).toBeNull();
    expect(passwordProblem("sam-the-trader", { username: "sam-the-trader" })).toBe("The password is too similar to the username.");
    expect(passwordProblem("PASSWORD", {})).toBe("This password is too common.");
    expect(passwordProblem("90210123456", {})).toBe("This password is entirely numeric.");
  });
});
