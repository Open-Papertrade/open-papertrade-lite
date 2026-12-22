// POST /api/users/password/change: change the password, confirming the current one.
import { eq } from "drizzle-orm";
import { getDb } from "@/server/db";
import { users } from "@/server/db/schema";
import { fail, handle, json, readBody } from "@/server/http";
import { hashPassword, verifyPassword } from "@/server/auth/password";
import { endOtherSessions, requireUser } from "@/server/auth/session";
import { clearFailures, lockedResponse, recordFailure, secondsLocked } from "@/server/auth/throttle";
import { MIN_PASSWORD_LENGTH, passwordProblem, text } from "@/server/auth/validation";

export const POST = handle(async (req) => {
  const user = await requireUser(req);
  const body = await readBody(req);
  const current = text(body, "currentPassword");
  const next = text(body, "newPassword");
  if (!current || !next) throw fail(400, "Current password and new password are required");

  // Without a limit, a signed-in browser left open could be used to guess the password.
  const locked = await secondsLocked(req, user.id, "confirm");
  if (locked) return lockedResponse(locked);
  if (!(await verifyPassword(current, user.passwordHash))) {
    await recordFailure(req, user.id, "confirm");
    throw fail(400, "Current password is incorrect");
  }
  await clearFailures(user.id, "confirm");

  if ([...next].length < MIN_PASSWORD_LENGTH) throw fail(400, "New password must be at least 8 characters");
  if (current === next) throw fail(400, "New password must be different from current password");
  const problem = passwordProblem(next, user);
  if (problem) throw fail(400, problem);

  const now = new Date();
  const db = await getDb();
  await db
    .update(users)
    .set({ passwordHash: await hashPassword(next), passwordChangedAt: now, updatedAt: now })
    .where(eq(users.id, user.id));
  // This browser stays signed in; every other one is signed out.
  await endOtherSessions(user.id, req);

  return json({ success: true, passwordChangedAt: now.toISOString() });
});
