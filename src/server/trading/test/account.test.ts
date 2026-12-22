/**
 * The account's value, stats, history, profile and reset, and the price-alert
 * and snapshot jobs. Ported from Django's users/test_trading.py and test_trust.py.
 */
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../db";
import { holdings, limitOrders, portfolioSnapshots, priceAlerts, trades, users, userSettings, watchlist } from "../../db/schema";
import { params, request, resetDb } from "../../test/helpers";
import { checkPriceAlerts, newYorkClock, takePortfolioSnapshots } from "../jobs";
import { computeTraderStats } from "../stats";
import { valueAccount } from "../valuation";
import { sendPriceAlertEmail } from "./fake-email";
import { market } from "./fake-market";
import { blockNetwork, cash, get, limit, marketOrder, person, setRates, type Person } from "./support";
import { GET as getStats } from "@/app/api/users/stats/route";
import { GET as getTrades } from "@/app/api/users/trades/route";
import { GET as getProfile, PATCH as patchProfile } from "@/app/api/users/profile/route";
import { POST as reset } from "@/app/api/users/reset/route";

vi.mock("@/server/market/service", () => import("./fake-market"));
vi.mock("@/server/email", () => import("./fake-email"));

blockNetwork();

beforeEach(async () => {
  await resetDb();
  market.reset();
  sendPriceAlertEmail.mockClear();
  await setRates();
});

async function userRow(p: Person) {
  const db = await getDb();
  const [user] = await db.select().from(users).where(eq(users.id, p.id));
  return user;
}

/** Monday 2 November 2026 (+ `day`) at `hour`:00 in New York (EST, UTC-5). */
const ny = (day: number, hour: number) => new Date(Date.UTC(2026, 10, 2 + day, hour + 5));

describe("valuation", () => {
  it("counts unrealized gains", async () => {
    const casey = await person("casey");
    await marketOrder(casey, "BUY", "AAPL", 100);
    market.prices.AAPL = 300;
    // 85,000 cash + 30,000 of AAPL on 100,000 given: +15%. (At cost, it would read 0%.)
    expect((await computeTraderStats(await userRow(casey))).portfolioReturn).toBe(15);
  });

  it("still counts money set aside for a limit order", async () => {
    const cam = await person("cam");
    await limit(cam, "BUY", "AAPL", 10, 140);
    await marketOrder(cam, "BUY", "MSFT", 1);
    const v = await valueAccount(await userRow(cam));
    expect([v.cash.toFixed(2), v.reserved.toFixed(2), v.holdingsValue.toFixed(2)]).toEqual(["98200.00", "1400.00", "400.00"]);
    expect(v.total.toFixed(2)).toBe("100000.00");
    expect(v.returnPct).toBe(0);
  });

  it("values a holding without a price at cost, and says so", async () => {
    const casey = await person("casey");
    await marketOrder(casey, "BUY", "AAPL", 10);
    delete market.prices.AAPL;
    const v = await valueAccount(await userRow(casey));
    expect(v.pricesMissing).toEqual(["AAPL"]);
    expect(v.holdingsValue.toFixed(2)).toBe("1500.00");
  });
});

describe("the stats and history routes", () => {
  let sam: Person;
  beforeEach(async () => {
    market.prices["RELIANCE.NS"] = 1335.6;
    market.currencies["RELIANCE.NS"] = "INR";
    sam = await person("sam", 100000, "USD", "IN");
  });

  it("gives totals in the account's currency", async () => {
    await marketOrder(sam, "BUY", "RELIANCE.NS", 4); // 5,342.40 rupees = 66.78 dollars
    await marketOrder(sam, "BUY", "BTC-USD", 0.05); // 4,500 dollars
    const stats = (await get(sam, getStats, "/api/users/stats")).body;
    expect(stats.totalInvested).toBe(4566.78); // not 5,342.40 + 4,500
    expect([stats.totalTrades, stats.holdingsCount, stats.closedTrades, stats.winRate]).toEqual([2, 2, 0, null]);
    expect(stats.buyingPower).toBe(95433.22);
    expect(stats.rank).toEqual({ level: 1, rank: "Retail Trader", xp: 0, nextRank: null });
  });

  it("pages the trade history, newest first", async () => {
    for (const shares of [0.01, 0.02, 0.03]) {
      expect((await marketOrder(sam, "BUY", "BTC-USD", shares)).status).toBe(201);
      await new Promise((r) => setTimeout(r, 2)); // distinct times
    }
    const page = async (query: string) => get(sam, getTrades, `/api/users/trades${query}`);
    expect((await page("")).body.map((t: { shares: number }) => t.shares)).toEqual([0.03, 0.02, 0.01]);
    expect((await page("?limit=2")).body.map((t: { shares: number }) => t.shares)).toEqual([0.03, 0.02]);
    expect((await page("?limit=2&offset=2")).body.map((t: { shares: number }) => t.shares)).toEqual([0.01]);
    expect((await page("?limit=0")).body).toHaveLength(1); // at least one
    const bad = await page("?limit=abc");
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe("limit and offset must be whole numbers");
    const [first] = (await page("?limit=1")).body;
    expect(Object.keys(first).sort()).toEqual(
      ["currency", "executedAt", "id", "name", "price", "settledAmount", "settledCurrency", "shares", "symbol", "total", "type"].sort(),
    );
  });
});

describe("the profile route", () => {
  it("shows the account and the money set aside", async () => {
    const casey = await person("casey");
    await limit(casey, "BUY", "AAPL", 10, 140);
    const res = await get(casey, getProfile, "/api/users/profile");
    expect(res.status).toBe(200);
    expect(res.body.profile).toMatchObject({ username: "casey", buyingPower: 98600, initialBalance: 100000, xp: 0 });
    expect(res.body.settings.display).toEqual({ theme: "DARK", currency: "USD", market: "US" });
    expect(res.body.account).toEqual({ currency: "USD", reserved: 1400, allocated: 0, contributed: 100000 });
    expect((await get(null, getProfile, "/api/users/profile")).status).toBe(401);
  });

  it("changes the name, email and username, and refuses ones taken or malformed", async () => {
    const casey = await person("casey");
    await person("dana");
    const patch = async (body: Record<string, unknown>) => {
      const res = await patchProfile(request("/api/users/profile", { cookie: casey.cookie, method: "PATCH", body }), params({}));
      return { status: res.status, body: await res.json() };
    };
    let res = await patch({ name: "Casey Jones", email: "Casey.J@Example.com", username: "Casey-J" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ name: "Casey Jones", email: "casey.j@example.com", username: "casey-j", initials: "CJ" });

    res = await patch({ username: "dana" });
    expect([res.status, res.body.error]).toEqual([400, "This username is already taken"]);
    res = await patch({ username: "-no" });
    expect(res.status).toBe(400);
    res = await patch({ email: "dana@example.com" });
    expect(res.status).toBe(400);
    res = await patch({ email: "not an email" });
    expect(res.status).toBe(400);
    res = await patch({ name: "  " });
    expect(res.status).toBe(400);
    expect((await userRow(casey)).username).toBe("casey-j");
  });
});

describe("resetting the account", () => {
  it("starts over at the starting balance, then waits 30 days", async () => {
    const casey = await person("casey");
    await marketOrder(casey, "BUY", "AAPL", 10);
    await limit(casey, "BUY", "MSFT", 1, 300);
    const db = await getDb();
    await db.insert(watchlist).values({ userId: casey.id, symbol: "AAPL" });
    await db.insert(priceAlerts).values({ userId: casey.id, symbol: "AAPL", condition: "above", targetPrice: "160" });

    const call = async () => {
      const res = await reset(request("/api/users/reset", { cookie: casey.cookie, method: "POST" }), params({}));
      return { status: res.status, body: await res.json() };
    };
    let res = await call();
    expect(res).toEqual({ status: 200, body: { success: true, buyingPower: 100000 } });
    expect(await cash(casey)).toBe("100000.00");
    for (const table of [trades, holdings, limitOrders, watchlist, priceAlerts]) {
      expect(await db.select().from(table).where(eq(table.userId, casey.id))).toEqual([]);
    }
    const v = await valueAccount(await userRow(casey));
    expect([v.total.toFixed(2), v.contributed.toFixed(2)]).toEqual(["100000.00", "100000.00"]);

    res = await call();
    expect(res.status).toBe(429);
    expect(res.body.error).toBe("Account can only be reset once every 30 days. Try again in 30 days.");
    await db.update(users).set({ lastResetAt: new Date(Date.now() - 29.5 * 24 * 3600 * 1000) }).where(eq(users.id, casey.id));
    expect((await call()).body.error).toBe("Account can only be reset once every 30 days. Try again in 1 day.");
    await db.update(users).set({ lastResetAt: new Date(Date.now() - 31 * 24 * 3600 * 1000) }).where(eq(users.id, casey.id));
    expect((await call()).status).toBe(200);
  });
});

describe("price alerts", () => {
  let casey: Person;
  beforeEach(async () => {
    casey = await person("casey");
  });

  async function alert(condition: string, target: number) {
    const db = await getDb();
    const [row] = await db
      .insert(priceAlerts)
      .values({ userId: casey.id, symbol: "AAPL", condition, targetPrice: String(target) })
      .returning();
    return row.id;
  }

  async function alertRow(id: string) {
    const db = await getDb();
    const [row] = await db.select().from(priceAlerts).where(eq(priceAlerts.id, id));
    return row;
  }

  it("triggers once, turns off and emails the owner", async () => {
    const id = await alert("above", 160);
    expect(await checkPriceAlerts({ appUrl: "https://paper.example" })).toEqual({});
    market.prices.AAPL = 161;
    expect(await checkPriceAlerts({ appUrl: "https://paper.example" })).toEqual({ triggered: 1, emailed: 1 });
    const row = await alertRow(id);
    expect([row.triggered, row.enabled, row.triggeredPrice]).toEqual([true, false, "161.000000"]);
    expect(row.triggeredAt).not.toBeNull();
    expect(sendPriceAlertEmail).toHaveBeenCalledTimes(1);
    expect(sendPriceAlertEmail).toHaveBeenCalledWith({
      to: "casey@example.com",
      name: "casey",
      symbol: "AAPL",
      condition: "above",
      targetPrice: "160",
      price: "161",
      currency: "USD",
      appUrl: "https://paper.example",
    });
    expect(await checkPriceAlerts({ appUrl: "https://paper.example" })).toEqual({});
  });

  it("sends no email when price-alert notifications are off", async () => {
    const db = await getDb();
    await db.update(userSettings).set({ notifyPriceAlerts: false }).where(eq(userSettings.userId, casey.id));
    const id = await alert("below", 140);
    market.prices.AAPL = 139;
    expect(await checkPriceAlerts({ appUrl: "x" })).toEqual({ triggered: 1 });
    expect(sendPriceAlertEmail).not.toHaveBeenCalled();
    expect((await alertRow(id)).triggered).toBe(true);
  });

  it("counts an email that couldn't be sent", async () => {
    sendPriceAlertEmail.mockResolvedValueOnce(false);
    await alert("above", 100);
    expect(await checkPriceAlerts({ appUrl: "x" })).toEqual({ triggered: 1, email_skipped: 1 });
  });
});

describe("portfolio snapshots", () => {
  it("are taken once a day, after the US close, for accounts that have traded", async () => {
    const casey = await person("casey");
    await person("idle"); // never traded: no snapshot
    await marketOrder(casey, "BUY", "AAPL", 10);
    market.prices.AAPL = 160;

    expect(newYorkClock(ny(0, 15))).toEqual({ date: "2026-11-02", minutes: 900 });
    expect(await takePortfolioSnapshots({ now: ny(0, 15) })).toEqual({});
    expect(await takePortfolioSnapshots({ now: ny(0, 17) })).toEqual({ snapshots: 1, date: "2026-11-02" });
    const db = await getDb();
    const [snapshot] = await db.select().from(portfolioSnapshots);
    expect([snapshot.userId, snapshot.date, snapshot.currency]).toEqual([casey.id, "2026-11-02", "USD"]);
    expect([snapshot.cash, snapshot.holdingsValue, snapshot.costBasis, snapshot.totalValue, snapshot.contributed]).toEqual([
      "98500.00",
      "1600.00",
      "1500.00",
      "100100.00",
      "100000.00",
    ]);
    expect(snapshot.pricesMissing).toEqual([]);

    expect(await takePortfolioSnapshots({ now: ny(0, 23) })).toEqual({});
    expect(await takePortfolioSnapshots({ now: ny(1, 17) })).toEqual({ snapshots: 1, date: "2026-11-03" });
    expect(await db.select().from(portfolioSnapshots).where(eq(portfolioSnapshots.userId, casey.id))).toHaveLength(2);
  });
});
