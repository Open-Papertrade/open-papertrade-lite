/** POST /api/users/friends/:id/respond {action: "accept" | "reject"}: answer a friend request. */
import { NextRequest } from "next/server";
import { fail, handle, json, readBody, type RouteContext } from "@/server/http";
import { requireUser } from "@/server/auth/session";
import { respondToRequest } from "@/server/friends";
import { uuidOrNull } from "@/server/trading/ids";

export const POST = handle<RouteContext<{ id: string }>>(async (req: NextRequest, ctx) => {
  const user = await requireUser(req);
  const id = uuidOrNull((await ctx.params).id);
  if (!id) throw fail(404, "Friend request not found");
  const body = await readBody(req);
  const status = await respondToRequest(user.id, id, body.action);
  return json({ success: true, status });
});
