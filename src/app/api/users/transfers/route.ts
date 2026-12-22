/** GET /api/users/transfers: the latest 50 transfers in or out of the account (Django's TransferHistoryView). */
import { NextRequest } from "next/server";
import { handle, json } from "@/server/http";
import { requireUser } from "@/server/auth/session";
import { transfersOf } from "@/server/friends";

export const GET = handle(async (req: NextRequest) => {
  const user = await requireUser(req);
  return json(await transfersOf(user.id));
});
