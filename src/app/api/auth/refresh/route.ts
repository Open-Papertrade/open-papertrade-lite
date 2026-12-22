/**
 * POST /api/auth/refresh. The client calls this after any 401 and retries
 * when it succeeds. Sessions replace Django's JWTs, so there is no token to
 * rotate: a valid session gets its cookie renewed, anything else a 401 that
 * clears the cookie.
 */
import { handle, json } from "@/server/http";
import { endSession, getSessionUser, renewCookie } from "@/server/auth/session";

export const POST = handle(async (req) => {
  const user = await getSessionUser(req);
  if (!user) {
    const res = json({ error: "Your session has expired. Sign in again." }, 401);
    await endSession(req, res);
    return res;
  }
  const res = json({ success: true });
  renewCookie(req, res);
  return res;
});
