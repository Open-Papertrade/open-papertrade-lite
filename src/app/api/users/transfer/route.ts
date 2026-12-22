/**
 * POST /api/users/transfer {to_username, amount}: send cash to a friend. The
 * amount is in the sender's currency (Django's TransferFundsView).
 */
import { NextRequest } from "next/server";
import { handle, json, readBody } from "@/server/http";
import { requireUser } from "@/server/auth/session";
import { sendCash } from "@/server/friends";

export const POST = handle(async (req: NextRequest) => {
  const user = await requireUser(req);
  const body = await readBody(req);
  const { transfer, buyingPower } = await sendCash(user, body.to_username, body.amount);
  return json({ success: true, transfer, buyingPower });
});
