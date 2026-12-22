/**
 * POST /api/users/friends/request/:username: ask someone to be friends. If
 * they had already asked, this accepts (Django's SendFriendRequestView).
 */
import { NextRequest } from "next/server";
import { handle, json, type RouteContext } from "@/server/http";
import { requireUser } from "@/server/auth/session";
import { requestFriend } from "@/server/friends";

export const POST = handle<RouteContext<{ username: string }>>(async (req: NextRequest, ctx) => {
  const user = await requireUser(req);
  const { status, friendshipId, created } = await requestFriend(user, decodeURIComponent((await ctx.params).username));
  return json({ status, friendshipId }, created ? 201 : 200);
});
