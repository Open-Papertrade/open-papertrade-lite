/**
 * Switching the currency an account's cash is held in.
 *
 * Buying power, the starting balance and pending BUY reservations are all
 * converted at the current rate, so the account is worth the same before and
 * after. Holdings and trades stay in their stocks' own currencies.
 */
import { and, eq } from "drizzle-orm";
import { getDb } from "../db";
import { limitOrders, userSettings, users, type User } from "../db/schema";
import { getSettings } from "../serialize";
import { dec, sqlNum } from "./decimal";
import { FxNotTrusted, FxUnavailable, loadFx, normalize, type Fx } from "./fx";
import { limitReservation } from "./limit-orders";
import { lockUser } from "./trading";

/** The switch can't happen; the message is for the person (Django raised ValueError). */
export class AccountCurrencyError extends Error {}

/**
 * Converts the account to `newCurrency` and returns the updated user. Nothing
 * changes when it's already in that currency. Throws AccountCurrencyError for
 * a currency without a rate, or while only the built-in rates are available.
 */
export async function changeAccountCurrency(userId: string, newCurrency: string, fx?: Fx): Promise<User> {
  const target = normalize(newCurrency);
  const rates = fx ?? (await loadFx());
  if (!rates.isSupported(target)) throw new AccountCurrencyError(`${target} is not a supported currency.`);

  const db = await getDb();
  return db.transaction(async (tx) => {
    // Lock order: limit orders, then the user (as fills do).
    const pendingBuys = and(eq(limitOrders.userId, userId), eq(limitOrders.status, "PENDING"), eq(limitOrders.tradeType, "BUY"));
    await tx.select({ id: limitOrders.id }).from(limitOrders).where(pendingBuys).for("update");
    const user = await lockUser(tx, userId);
    const settings = await getSettings(tx, userId);
    const current = normalize(settings.currency);
    if (current === target) return user;
    try {
      rates.rate(current, target);
      rates.requireTrusted(current, target);
    } catch (err) {
      if (err instanceof FxUnavailable) throw new AccountCurrencyError(`No exchange rate is available for ${err.currency}.`);
      if (err instanceof FxNotTrusted) {
        throw new AccountCurrencyError(
          "Current exchange rates can't be fetched right now, so your cash can't be converted. Try again in a few minutes.",
        );
      }
      throw err;
    }
    const converted = (amount: string) => sqlNum(rates.convert(dec(amount), current, target));

    const [updated] = await tx
      .update(users)
      .set({
        buyingPower: converted(user.buyingPower),
        initialBalance: converted(user.initialBalance),
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId))
      .returning();
    // Orders placed since the first lock can't fill until this commits: a fill needs the user row.
    for (const order of await tx.select().from(limitOrders).where(pendingBuys).for("update")) {
      await tx
        .update(limitOrders)
        .set({ reservedAmount: converted(limitReservation(order).toFixed()) })
        .where(eq(limitOrders.id, order.id));
    }
    await tx.update(userSettings).set({ currency: target }).where(eq(userSettings.userId, userId));
    console.info(`[trading] account ${userId} switched from ${current} to ${target} at ${rates.rate(current, target).toFixed()}`);
    return updated;
  });
}
