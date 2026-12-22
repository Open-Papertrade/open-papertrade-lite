// GET /api/auth/me: the signed-in user, or 401.
import { fail, handle, json } from "@/server/http";
import { getSessionUser, renewCookie } from "@/server/auth/session";
import { userToDict } from "@/server/serialize";

export const GET = handle(async (req) => {
  const user = await getSessionUser(req);
  if (!user) throw fail(401, "Not authenticated");
  const res = json({ user: userToDict(user) });
  renewCookie(req, res);
  return res;
});
