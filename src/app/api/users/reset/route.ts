/**
 * POST /api/users/reset: start the account over at its starting balance, at
 * most once every 30 days (Django's ResetAccountView). Trades, holdings, the
 * watchlist, price alerts and limit orders are deleted.
 */
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getDb } from "@/server/db";
import { holdings, limitOrders, priceAlerts, trades, users, watchlist } from "@/server/db/schema";
import { fail, handle, json } from "@/server/http";
import { requireUser } from "@/server/auth/session";
import { lockUser } from "@/server/trading/trading";

const RESET_COOLDOWN_DAYS = 30;
const DAY_MS = 24 * 3600 * 1000;

export const POST = handle(async (req: NextRequest) => {
  const { id } = await requireUser(req);
  const db = await getDb();
  const buyingPower = await db.transaction(async (tx) => {
    // Locked in a fill's order (limit orders, then the user), so a fill can't land
    // between the checks and the reset, and the two can't deadlock.
    await tx.select({ id: limitOrders.id }).from(limitOrders).where(eq(limitOrders.userId, id)).for("update");
    const user = await lockUser(tx, id);
    const now = new Date();
    if (user.lastResetAt) {
      const daysSince = Math.floor((now.getTime() - user.lastResetAt.getTime()) / DAY_MS);
      if (daysSince < RESET_COOLDOWN_DAYS) {
        const left = RESET_COOLDOWN_DAYS - daysSince;
        throw fail(
          429,
          `Account can only be reset once every ${RESET_COOLDOWN_DAYS} days. Try again in ${left} day${left !== 1 ? "s" : ""}.`,
        );
      }
    }
    await tx.delete(trades).where(eq(trades.userId, id));
    await tx.delete(holdings).where(eq(holdings.userId, id));
    await tx.delete(watchlist).where(eq(watchlist.userId, id));
    await tx.delete(priceAlerts).where(eq(priceAlerts.userId, id));
    // Their reservations go with them: buying power starts over below.
    await tx.delete(limitOrders).where(eq(limitOrders.userId, id));
    await tx
      .update(users)
      .set({ buyingPower: user.initialBalance, lastResetAt: now, updatedAt: now })
      .where(eq(users.id, id));
    return user.initialBalance;
  });
  return json({ success: true, buyingPower: Number(buyingPower) });
});
