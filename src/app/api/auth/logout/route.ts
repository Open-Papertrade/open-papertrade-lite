// POST /api/auth/logout: sign this browser out.
import { handle, json } from "@/server/http";
import { endSession } from "@/server/auth/session";

export const POST = handle(async (req) => {
  const res = json({ success: true });
  await endSession(req, res);
  return res;
});
