/**
 * Friends and transfers between them (Django's Friendship and Transfer views).
 */
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../db";
import { users } from "../../db/schema";
import { params, request, resetDb } from "../../test/helpers";
import { market } from "./fake-market";
import { blockNetwork, cash, limit, marketOrder, person, setRates, switchTo, type Person, type Reply } from "./support";
import { GET as listFriends } from "@/app/api/users/friends/route";
import { POST as requestFriend } from "@/app/api/users/friends/request/[username]/route";
import { POST as respond } from "@/app/api/users/friends/[id]/respond/route";
import { DELETE as removeFriend } from "@/app/api/users/friends/[id]/route";
import { POST as transfer } from "@/app/api/users/transfer/route";
import { GET as listTransfers } from "@/app/api/users/transfers/route";
import { GET as getProfile } from "@/app/api/users/profile/route";
import { POST as reset } from "@/app/api/users/reset/route";

vi.mock("@/server/market/service", () => import("./fake-market"));
vi.mock("@/server/email", () => import("./fake-email"));

blockNetwork();

beforeEach(async () => {
  await resetDb();
  market.reset();
  await setRates();
});

async function reply(res: Response): Promise<Reply> {
  return { status: res.status, body: await res.json() };
}

const ask = async (p: Person, username: string) =>
  reply(await requestFriend(request(`/api/users/friends/request/${username}`, { cookie: p.cookie, method: "POST" }), params({ username })));
const answer = async (p: Person, id: string, action: string) =>
  reply(await respond(request(`/api/users/friends/${id}/respond`, { cookie: p.cookie, body: { action } }), params({ id })));
const remove = async (p: Person, id: string) =>
  reply(await removeFriend(request(`/api/users/friends/${id}`, { cookie: p.cookie, method: "DELETE" }), params({ id })));
const friendsOf = async (p: Person) => reply(await listFriends(request("/api/users/friends", { cookie: p.cookie }), params({})));
const send = async (p: Person, to: string, amount: unknown) =>
  reply(await transfer(request("/api/users/transfer", { cookie: p.cookie, body: { to_username: to, amount } }), params({})));
const transfersOf = async (p: Person) => reply(await listTransfers(request("/api/users/transfers", { cookie: p.cookie }), params({})));
const contributed = async (p: Person) =>
  (await reply(await getProfile(request("/api/users/profile", { cookie: p.cookie }), params({})))).body.account.contributed;

async function befriend(a: Person, b: Person, bName: string, aName: string): Promise<string> {
  const sent = await ask(a, bName);
  expect(sent.status).toBe(201);
  const pending = await friendsOf(b);
  expect(pending.body.pendingIncoming.map((f: { username: string }) => f.username)).toEqual([aName]);
  expect((await answer(b, sent.body.friendshipId, "accept")).body.status).toBe("accepted");
  return sent.body.friendshipId;
}

describe("friend requests", () => {
  it("sends, accepts and removes", async () => {
    const asha = await person("asha");
    const ben = await person("ben");
    const id = await befriend(asha, ben, "ben", "asha");
    const list = await friendsOf(asha);
    expect(list.body.friends).toHaveLength(1);
    expect(list.body.friends[0]).toMatchObject({ username: "ben", portfolioReturn: 0, totalTrades: 0, winRate: null });
    expect(list.body.pendingOutgoing).toEqual([]);

    expect((await remove(ben, id)).status).toBe(200);
    expect((await friendsOf(asha)).body.friends).toEqual([]);
  });

  it("accepts when the other person had already asked, and keeps one row per pair", async () => {
    const asha = await person("asha");
    const ben = await person("ben");
    const first = await ask(asha, "ben");
    const back = await ask(ben, "@Asha");
    expect(back.body).toEqual({ status: "accepted", friendshipId: first.body.friendshipId });
    expect((await ask(asha, "ben")).body.error).toBe("You're already friends.");
  });

  it("refuses bad requests", async () => {
    const asha = await person("asha");
    const ben = await person("ben");
    expect((await ask(asha, "asha")).status).toBe(400);
    expect((await ask(asha, "nobody")).status).toBe(404);
    await ask(asha, "ben");
    expect((await ask(asha, "ben")).body.error).toBe("You've already sent them a request.");
    // Only the person asked can answer.
    const id = (await friendsOf(asha)).body.pendingOutgoing[0].friendshipId;
    expect((await answer(asha, id, "accept")).status).toBe(404);
    expect((await answer(ben, id, "maybe")).status).toBe(400);
    expect((await answer(ben, id, "reject")).body.status).toBe("rejected");
    expect((await friendsOf(ben)).body.pendingIncoming).toEqual([]);
  });

  it("shows a friend's return at market prices", async () => {
    const asha = await person("asha", 20000);
    const ben = await person("ben", 20000);
    await befriend(asha, ben, "ben", "asha");
    await marketOrder(ben, "BUY", "AAPL", 10); // 10 at 150
    market.prices.AAPL = 350;
    // 18,500 cash + 3,500 of AAPL on 20,000 put in: +10%.
    const [friend] = (await friendsOf(asha)).body.friends;
    expect(friend).toMatchObject({ username: "ben", portfolioReturn: 10, totalTrades: 1 });
  });
});

describe("transfers", () => {
  it("moves cash between friends without counting it as profit or loss", async () => {
    const asha = await person("asha", 20000);
    const ben = await person("ben", 20000);
    await befriend(asha, ben, "ben", "asha");

    const sent = await send(asha, "ben", 2500.5);
    expect(sent.status).toBe(200);
    expect(sent.body.buyingPower).toBe(17499.5);
    expect(sent.body.transfer).toMatchObject({
      fromUser: "asha",
      toUser: "ben",
      senderDisplayAmount: 2500.5,
      senderCurrency: "USD",
      recipientDisplayAmount: 2500.5,
      recipientCurrency: "USD",
    });
    expect(await cash(asha)).toBe("17499.50");
    expect(await cash(ben)).toBe("22500.50");
    // What each has put in moves with the cash, so both still read 0%.
    expect(await contributed(asha)).toBe(17499.5);
    expect(await contributed(ben)).toBe(22500.5);
    const [friend] = (await friendsOf(asha)).body.friends;
    expect(friend.portfolioReturn).toBe(0);

    const history = await transfersOf(ben);
    expect(history.body).toHaveLength(1);
    expect(history.body[0].fromUser).toBe("asha");
  });

  it("converts into the friend's currency, rounding down", async () => {
    const asha = await person("asha", 20000);
    const ravi = await person("ravi", 1000000, "INR");
    await befriend(asha, ravi, "ravi", "asha");
    const sent = await send(asha, "ravi", 100.01);
    expect(sent.body.transfer).toMatchObject({ recipientDisplayAmount: 8000.8, recipientCurrency: "INR" });
    expect(await cash(ravi)).toBe("1008000.80");
    // From rupees back to dollars: 1,000 / 80 = 12.50.
    expect((await send(ravi, "asha", 1000)).body.transfer.recipientDisplayAmount).toBe(12.5);
  });

  it("pauses transfers between currencies when the rates aren't current", async () => {
    const asha = await person("asha", 20000);
    const ravi = await person("ravi", 1000000, "INR");
    const ben = await person("ben", 20000);
    await befriend(asha, ravi, "ravi", "asha");
    await befriend(asha, ben, "ben", "asha");
    await setRates(undefined, false);
    expect((await send(asha, "ravi", 100)).status).toBe(503);
    expect(await cash(asha)).toBe("20000.00");
    // Same currency needs no rate.
    expect((await send(asha, "ben", 100)).status).toBe(200);
  });

  it("refuses strangers, bad amounts and more than the buying power", async () => {
    const asha = await person("asha", 20000);
    const ben = await person("ben", 20000);
    await ask(asha, "ben"); // not accepted yet
    expect((await send(asha, "ben", 10)).status).toBe(403);
    const id = (await friendsOf(ben)).body.pendingIncoming[0].friendshipId;
    await answer(ben, id, "accept");

    for (const bad of [0, -5, "abc", 1.234, null]) {
      expect((await send(asha, "ben", bad)).status, String(bad)).toBe(400);
    }
    expect((await send(asha, "asha", 10)).status).toBe(400);
    expect((await send(asha, "nobody", 10)).status).toBe(404);
    expect((await send(asha, "ben", 20000.01)).body.error).toBe("You don't have that much buying power.");
    expect(await cash(asha)).toBe("20000.00");
    expect(await cash(ben)).toBe("20000.00");
  });

  it("keeps cash set aside for limit orders out of reach", async () => {
    const asha = await person("asha", 20000);
    const ben = await person("ben", 20000);
    await befriend(asha, ben, "ben", "asha");
    await limit(asha, "BUY", "AAPL", 100, 140); // sets 14,000 aside
    expect((await send(asha, "ben", 6000.01)).status).toBe(400);
    expect((await send(asha, "ben", 6000)).status).toBe(200);
  });

  it("starts over at what was put in after a reset", async () => {
    const asha = await person("asha", 20000);
    const ben = await person("ben", 20000);
    await befriend(asha, ben, "ben", "asha");
    await send(asha, "ben", 5000);
    await marketOrder(ben, "BUY", "AAPL", 10);
    const res = await reset(request("/api/users/reset", { cookie: ben.cookie, method: "POST" }), params({}));
    expect((await res.json()).buyingPower).toBe(25000);
    const db = await getDb();
    const [row] = await db.select().from(users).where(eq(users.id, ben.id));
    expect(row.initialBalance).toBe("25000.00");
  });

  it("keeps a converted account's contributions in its new currency", async () => {
    const asha = await person("asha", 20000);
    const ben = await person("ben", 20000);
    await befriend(asha, ben, "ben", "asha");
    await send(asha, "ben", 1000);
    await switchTo(ben, "INR");
    expect(await contributed(ben)).toBe(21000 * 80);
  });
});
