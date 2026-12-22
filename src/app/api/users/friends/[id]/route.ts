/** DELETE /api/users/friends/:id: remove a friend, or withdraw or decline a request. */
import { NextRequest } from "next/server";
import { fail, handle, json, type RouteContext } from "@/server/http";
import { requireUser } from "@/server/auth/session";
import { removeFriendship } from "@/server/friends";
import { uuidOrNull } from "@/server/trading/ids";

export const DELETE = handle<RouteContext<{ id: string }>>(async (req: NextRequest, ctx) => {
  const user = await requireUser(req);
  const id = uuidOrNull((await ctx.params).id);
  if (!id) throw fail(404, "Friendship not found");
  await removeFriendship(user.id, id);
  return json({ success: true });
});
