/** DELETE /api/users/orders/:id/cancel: cancel a pending limit order and release what it set aside. */
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getDb } from "@/server/db";
import { users } from "@/server/db/schema";
import { fail, handle, json, type RouteContext } from "@/server/http";
import { requireUser } from "@/server/auth/session";
import { uuidOrNull } from "@/server/trading/ids";
import { closeLimitOrder } from "@/server/trading/limit-orders";

export const DELETE = handle<RouteContext<{ id: string }>>(async (req: NextRequest, ctx) => {
  const user = await requireUser(req);
  const id = uuidOrNull((await ctx.params).id);
  const order = id ? await closeLimitOrder(id, "CANCELLED", user.id) : null;
  if (!order) throw fail(404, "Order not found or not pending");
  const db = await getDb();
  const [row] = await db.select({ buyingPower: users.buyingPower }).from(users).where(eq(users.id, user.id));
  return json({ success: true, buyingPower: Number(row.buyingPower) });
});
