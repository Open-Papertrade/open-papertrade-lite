/**
 * POST /api/users/orders/:id/fill: fill a pending limit order now, if the live
 * price has reached its limit and its market is open (Django's FillLimitOrderView).
 *
 * The app calls this when its own prices say the limit was reached. A
 * "currentPrice" sent by the client is ignored: the server checks and fills
 * at a fresh quote. Answers 409 when the order can't fill yet.
 */
import { and, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getDb } from "@/server/db";
import { limitOrders } from "@/server/db/schema";
import { fail, handle, json, type RouteContext } from "@/server/http";
import { requireUser } from "@/server/auth/session";
import { num } from "@/server/trading/decimal";
import { uuidOrNull } from "@/server/trading/ids";
import { tryFillLimitOrder } from "@/server/trading/limit-orders";
import { NO_REWARDS, limitOrderToDict, tradeToDict } from "@/server/trading/serialize";

export const POST = handle<RouteContext<{ id: string }>>(async (req: NextRequest, ctx) => {
  const user = await requireUser(req);
  const id = uuidOrNull((await ctx.params).id);
  const db = await getDb();
  const [mine] = id
    ? await db
        .select({ id: limitOrders.id })
        .from(limitOrders)
        .where(and(eq(limitOrders.id, id), eq(limitOrders.userId, user.id), eq(limitOrders.status, "PENDING")))
        .limit(1)
    : [];
  if (!mine) throw fail(404, "Order not found or not pending");

  const outcome = await tryFillLimitOrder(mine.id);
  if (outcome.status !== "filled" || !outcome.fill || !outcome.order) {
    const body: Record<string, unknown> = { error: outcome.reason, status: outcome.status };
    if (outcome.price !== undefined) body.price = num(outcome.price);
    if (outcome.order) body.order = limitOrderToDict(outcome.order);
    return json(body, outcome.status === "not_pending" ? 404 : 409);
  }
  return json(
    {
      trade: tradeToDict(outcome.fill.trade),
      order: limitOrderToDict(outcome.order),
      buyingPower: num(outcome.fill.buyingPower),
      ...NO_REWARDS,
    },
    201,
  );
});
