/**
 * Friends and the cash they send each other (Django's Friendship and
 * Transfer views). A request is a `pending` row; accepting it makes the row
 * `accepted`; declining or removing deletes it.
 *
 * A transfer moves cash between two accounts that are friends. It also moves
 * what each account counts as put in (`initialBalance`), so money a friend
 * sends is never counted as profit, and money sent away is not a loss.
 */
import { and, desc, eq, inArray, or } from "drizzle-orm";
import type { Decimal } from "decimal.js";
import type { Queryable } from "./db";
import { getDb } from "./db";
import { friendships, trades, transfers, users, type FriendshipRow, type TransferRow, type User } from "./db/schema";
import { fail } from "./http";
import { initials } from "./serialize";
import { CENT, ROUND_DOWN, dec, num, pyRound, quantize, sqlNum, toDecimal } from "./trading/decimal";
import { CREDIT, FxNotTrusted, FxUnavailable, loadFx, normalize } from "./trading/fx";
import { needsRates, tradeStats } from "./trading/stats";
import { cashCurrencyOf } from "./trading/trading";
import { valueAccounts } from "./trading/valuation";

/** The row linking two people, whichever of them asked, or null. */
export async function friendshipBetween(db: Queryable, a: string, b: string): Promise<FriendshipRow | null> {
  const [row] = await db
    .select()
    .from(friendships)
    .where(
      or(
        and(eq(friendships.fromUserId, a), eq(friendships.toUserId, b)),
        and(eq(friendships.fromUserId, b), eq(friendships.toUserId, a)),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** A person as the friends list shows them. The lite app has no avatars or ranks. */
function person(user: Pick<User, "username" | "name">) {
  return {
    username: user.username,
    name: user.name,
    initials: initials(user.name),
    avatarUrl: null,
    level: 1,
    rank: "Retail Trader",
  };
}

/** Friends with their return and trade stats, and requests either way. */
export async function friendsOf(userId: string) {
  const db = await getDb();
  const rows = await db
    .select()
    .from(friendships)
    .where(or(eq(friendships.fromUserId, userId), eq(friendships.toUserId, userId)));
  const otherId = (f: FriendshipRow) => (f.fromUserId === userId ? f.toUserId : f.fromUserId);
  const people = rows.length
    ? await db.select().from(users).where(inArray(users.id, rows.map(otherId)))
    : [];
  const byId = new Map(people.map((u) => [u.id, u]));

  const accepted = rows.filter((f) => f.status === "accepted" && byId.has(otherId(f)));
  const friendUsers = accepted.map((f) => byId.get(otherId(f))!);
  const valuations = await valueAccounts(friendUsers);
  const theirTrades = friendUsers.length
    ? await db.select().from(trades).where(inArray(trades.userId, friendUsers.map((u) => u.id)))
    : [];
  const fx = needsRates(theirTrades) ? await loadFx() : null;

  const friends = accepted
    .map((f) => {
      const friend = byId.get(otherId(f))!;
      const stats = tradeStats(theirTrades.filter((t) => t.userId === friend.id), fx);
      return {
        friendshipId: f.id,
        ...person(friend),
        portfolioReturn: pyRound(valuations.get(friend.id)?.returnPct ?? 0, 2),
        realizedProfit: stats.realizedProfit,
        totalTrades: stats.totalTrades,
        winRate: stats.winRate,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  const pending = (incoming: boolean) =>
    rows
      .filter((f) => f.status === "pending" && (f.toUserId === userId) === incoming && byId.has(otherId(f)))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((f) => ({ friendshipId: f.id, ...person(byId.get(otherId(f))!), createdAt: f.createdAt.toISOString() }));

  return { friends, pendingIncoming: pending(true), pendingOutgoing: pending(false) };
}

/**
 * Asks `username` to be friends. If they had already asked, it's accepted.
 * Returns the friendship's status and id.
 */
export async function requestFriend(user: User, username: string): Promise<{ status: string; friendshipId: string; created: boolean }> {
  const name = username.trim().replace(/^@/, "").toLowerCase();
  if (!name) throw fail(400, "Enter a username.");
  if (name === user.username) throw fail(400, "You can't add yourself as a friend.");
  const db = await getDb();
  const [target] = await db.select().from(users).where(eq(users.username, name)).limit(1);
  if (!target) throw fail(404, `No one has the username @${name}.`);

  const existing = await friendshipBetween(db, user.id, target.id);
  if (existing) return answerExisting(existing, user.id);

  const [created] = await db
    .insert(friendships)
    .values({ fromUserId: user.id, toUserId: target.id })
    .onConflictDoNothing()
    .returning();
  if (created) return { status: "pending", friendshipId: created.id, created: true };
  // They asked at the same moment: answer with their row.
  const raced = await friendshipBetween(db, user.id, target.id);
  if (!raced) throw fail(409, "Try again.");
  return answerExisting(raced, user.id);
}

async function answerExisting(existing: FriendshipRow, userId: string) {
  if (existing.status === "accepted") throw fail(400, "You're already friends.");
  if (existing.fromUserId === userId) throw fail(400, "You've already sent them a request.");
  // They asked first, so asking back accepts.
  const db = await getDb();
  await db
    .update(friendships)
    .set({ status: "accepted", updatedAt: new Date() })
    .where(and(eq(friendships.id, existing.id), eq(friendships.status, "pending")));
  return { status: "accepted", friendshipId: existing.id, created: false };
}

/** Accepts or declines a request sent to `userId`. */
export async function respondToRequest(userId: string, friendshipId: string, action: unknown): Promise<"accepted" | "rejected"> {
  if (action !== "accept" && action !== "reject") throw fail(400, "Action must be accept or reject");
  const db = await getDb();
  const mine = and(eq(friendships.id, friendshipId), eq(friendships.toUserId, userId), eq(friendships.status, "pending"));
  if (action === "accept") {
    const [row] = await db.update(friendships).set({ status: "accepted", updatedAt: new Date() }).where(mine).returning();
    if (!row) throw fail(404, "Friend request not found");
    return "accepted";
  }
  const [row] = await db.delete(friendships).where(mine).returning();
  if (!row) throw fail(404, "Friend request not found");
  return "rejected";
}

/** Removes a friend, or withdraws or declines a request. */
export async function removeFriendship(userId: string, friendshipId: string): Promise<void> {
  const db = await getDb();
  const [row] = await db
    .delete(friendships)
    .where(and(eq(friendships.id, friendshipId), or(eq(friendships.fromUserId, userId), eq(friendships.toUserId, userId))))
    .returning();
  if (!row) throw fail(404, "Friendship not found");
}

export function transferToDict(t: TransferRow, names: Map<string, string>) {
  return {
    id: t.id,
    fromUser: names.get(t.fromUserId) ?? "",
    toUser: names.get(t.toUserId) ?? "",
    senderDisplayAmount: Number(t.amount),
    senderCurrency: t.currency,
    recipientDisplayAmount: Number(t.recipientAmount),
    recipientCurrency: t.recipientCurrency,
    createdAt: t.createdAt.toISOString(),
  };
}

/**
 * Sends `rawAmount` of the sender's cash, in the sender's currency, to a
 * friend. The friend gets it in their own currency at the current rate,
 * rounded down to the cent.
 */
export async function sendCash(sender: User, toUsername: unknown, rawAmount: unknown) {
  const name = typeof toUsername === "string" ? toUsername.trim().replace(/^@/, "").toLowerCase() : "";
  if (!name) throw fail(400, "Recipient username is required");
  const amount = toDecimal(rawAmount);
  if (amount === null) throw fail(400, "Enter an amount.");
  if (amount.lte(0)) throw fail(400, "The amount must be more than zero.");
  if (!amount.eq(quantize(amount, CENT))) throw fail(400, "The amount can have at most two decimal places.");
  if (name === sender.username) throw fail(400, "You can't send money to yourself.");

  const db = await getDb();
  const [recipient] = await db.select().from(users).where(eq(users.username, name)).limit(1);
  if (!recipient) throw fail(404, `No one has the username @${name}.`);
  const link = await friendshipBetween(db, sender.id, recipient.id);
  if (link?.status !== "accepted") throw fail(403, "You can only send money to friends.");
  const fx = await loadFx();

  return db.transaction(async (tx) => {
    // Both accounts locked, always in the same order, so two transfers can't deadlock.
    const locked = await tx
      .select()
      .from(users)
      .where(inArray(users.id, [sender.id, recipient.id]))
      .orderBy(users.id)
      .for("update");
    const from = locked.find((u) => u.id === sender.id)!;
    const to = locked.find((u) => u.id === recipient.id)!;
    // Still friends now that both are locked?
    const still = await friendshipBetween(tx, from.id, to.id);
    if (still?.status !== "accepted") throw fail(403, "You can only send money to friends.");

    const fromCurrency = await cashCurrencyOf(tx, from.id);
    const toCurrency = await cashCurrencyOf(tx, to.id);
    if (amount.gt(dec(from.buyingPower))) throw fail(400, "You don't have that much buying power.");

    let received: Decimal;
    try {
      received = quantize(fx.convert(amount, fromCurrency, toCurrency, CREDIT), CENT, ROUND_DOWN);
      fx.requireTrusted(fromCurrency, toCurrency);
    } catch (err) {
      if (err instanceof FxUnavailable) throw fail(400, `No exchange rate is available for ${err.currency}.`);
      if (err instanceof FxNotTrusted) {
        throw fail(
          503,
          `Current exchange rates can't be fetched right now, so money can't be sent from ${normalize(fromCurrency)} ` +
            `to ${normalize(toCurrency)}. Try again in a few minutes.`,
        );
      }
      throw err;
    }
    if (received.lte(0)) throw fail(400, "That amount is too small to send.");

    const now = new Date();
    const [updatedFrom] = await tx
      .update(users)
      .set({
        buyingPower: sqlNum(dec(from.buyingPower).minus(amount)),
        initialBalance: sqlNum(dec(from.initialBalance).minus(amount)),
        updatedAt: now,
      })
      .where(eq(users.id, from.id))
      .returning();
    await tx
      .update(users)
      .set({
        buyingPower: sqlNum(dec(to.buyingPower).plus(received)),
        initialBalance: sqlNum(dec(to.initialBalance).plus(received)),
        updatedAt: now,
      })
      .where(eq(users.id, to.id));
    const [row] = await tx
      .insert(transfers)
      .values({
        fromUserId: from.id,
        toUserId: to.id,
        amount: sqlNum(amount),
        currency: fromCurrency,
        recipientAmount: sqlNum(received),
        recipientCurrency: toCurrency,
      })
      .returning();
    const names = new Map([
      [from.id, from.username],
      [to.id, to.username],
    ]);
    return { transfer: transferToDict(row, names), buyingPower: num(dec(updatedFrom.buyingPower)) };
  });
}

/** The 50 latest transfers in or out of the account, newest first. */
export async function transfersOf(userId: string) {
  const db = await getDb();
  const rows = await db
    .select()
    .from(transfers)
    .where(or(eq(transfers.fromUserId, userId), eq(transfers.toUserId, userId)))
    .orderBy(desc(transfers.createdAt))
    .limit(50);
  const ids = [...new Set(rows.flatMap((t) => [t.fromUserId, t.toUserId]))];
  const people = ids.length
    ? await db.select({ id: users.id, username: users.username }).from(users).where(inArray(users.id, ids))
    : [];
  const names = new Map(people.map((p) => [p.id, p.username]));
  return rows.map((t) => transferToDict(t, names));
}
