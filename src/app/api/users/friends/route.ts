/** GET /api/users/friends: friends with their stats, and requests either way (Django's FriendsListView). */
import { NextRequest } from "next/server";
import { handle, json } from "@/server/http";
import { requireUser } from "@/server/auth/session";
import { friendsOf } from "@/server/friends";

export const GET = handle(async (req: NextRequest) => {
  const user = await requireUser(req);
  return json(await friendsOf(user.id));
});
