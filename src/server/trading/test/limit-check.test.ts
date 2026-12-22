/**
 * Filling limit orders from price bars (there is no worker watching prices),
 * the per-account check on the app's own requests, and the cron tick.
 */
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../db";
import { limitOrders, trades, users } from "../../db/schema";
import { resetDb, params, request } from "../../test/helpers";
import type { IntradayBar } from "../../market/types";
import { Deadline } from "../deadline";
import { checkLimitOrders, syncLimitOrders } from "../limit-check";
import { market } from "./fake-market";
import { TEST_RATES, blockNetwork, cancel, cash, get, held, limit, marketOrder, orderRow, person, setRates, type Person } from "./support";
import { GET as getHoldings } from "@/app/api/users/holdings/route";
import { GET as getOrders } from "@/app/api/users/orders/route";
import { GET as getProfile } from "@/app/api/users/profile/route";
import { GET as tick } from "@/app/api/cron/tick/route";

vi.mock("@/server/market/service", () => import("./fake-market"));
vi.mock("@/server/email", () => import("./fake-email"));

blockNetwork();

const MINUTE = 60_000;
const ago = (minutes: number) => new Date(Date.now() - minutes * MINUTE);

/** A one-minute bar starting `minutesAgo` minutes ago. */
function bar(minutesAgo: number, open: number, high: number, low: number, close = open): IntradayBar {
  return { time: ago(minutesAgo), open, high, low, close };
}

let casey: Person;

beforeEach(async () => {
  await resetDb();
  market.reset();
  await setRates();
  casey = await person("casey");
});

/** Places a limit order as `p` and backdates it, so bars after `placedMinutesAgo` count. */
async function placedAgo(side: string, symbol: string, shares: number, limitPrice: number, placedMinutesAgo = 60, p = casey) {
  const res = await limit(p, side, symbol, shares, limitPrice);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const db = await getDb();
  await db.update(limitOrders).set({ createdAt: ago(placedMinutesAgo) }).where(eq(limitOrders.id, res.body.order.id));
  return res.body.order.id as string;
}

async function tradesOf(p: Person) {
  const db = await getDb();
  return db.select().from(trades).where(eq(trades.userId, p.id));
}

describe("checking orders against price bars", () => {
  it("fills a BUY at its limit in the first bar that touched it, as of that bar", async () => {
    const id = await placedAgo("BUY", "AAPL", 10, 140);
    const touched = bar(20, 144, 146, 139.5, 140);
    // The first bar started before the order was placed: it never counts.
    market.bars.AAPL = [bar(90, 141, 141, 139), bar(30, 150, 151, 145), touched, bar(10, 138, 139, 137)];

    expect(await checkLimitOrders()).toEqual({ filled: 1 });
    const order = await orderRow(id);
    expect(order.status).toBe("FILLED");
    expect(order.filledAt?.getTime()).toBe(touched.time.getTime());
    const [trade] = await tradesOf(casey);
    expect([trade.price, trade.total, trade.executedAt.getTime()]).toEqual(["140.000000", "1400.00", touched.time.getTime()]);
    // The 1,400 set aside paid for it exactly.
    expect(await cash(casey)).toBe("98600.00");
    expect(await held(casey, "AAPL")).toBe(10);
    expect(market.barCalls[0].from.getTime()).toBe(order.createdAt.getTime());
  });

  it("fills at the open when the price gapped past the limit", async () => {
    await marketOrder(casey, "BUY", "MSFT", 1);
    const buy = await placedAgo("BUY", "AAPL", 10, 140);
    market.bars.AAPL = [bar(30, 150, 151, 149), bar(29, 130, 132, 129)]; // gapped down through 140
    const sell = await placedAgo("SELL", "MSFT", 1, 410);
    market.bars.MSFT = [bar(15, 400, 405, 399), bar(14, 420, 425, 418)]; // gapped up through 410

    expect(await checkLimitOrders()).toEqual({ filled: 2 });
    const prices = Object.fromEntries((await tradesOf(casey)).map((t) => [`${t.symbol} ${t.tradeType}`, t.price]));
    expect(prices["AAPL BUY"]).toBe("130.000000");
    expect(prices["MSFT SELL"]).toBe("420.000000");
    expect((await orderRow(buy)).status).toBe("FILLED");
    expect((await orderRow(sell)).status).toBe("FILLED");
    // 100,000 - 400 (MSFT) - 1,300 (AAPL at 130) + 420 (MSFT sold at 420).
    expect(await cash(casey)).toBe("98720.00");
  });

  it("leaves an untouched order pending and starts the next check at the last bar", async () => {
    const id = await placedAgo("BUY", "AAPL", 10, 140);
    const last = bar(5, 150, 151, 149);
    market.bars.AAPL = [bar(7, 150, 152, 148), bar(6, 149, 150, 141), last];

    expect(await checkLimitOrders()).toEqual({});
    const order = await orderRow(id);
    expect(order.status).toBe("PENDING");
    expect(order.checkedThrough?.getTime()).toBe(last.time.getTime());
    expect(await cash(casey)).toBe("98600.00");

    market.bars.AAPL.push(bar(2, 141, 141, 140.5));
    await checkLimitOrders();
    expect(market.barCalls.at(-1)?.from.getTime()).toBe(last.time.getTime());
    expect((await orderRow(id)).status).toBe("PENDING");
  });

  it("reads the last bar again in full, since it may have been forming", async () => {
    const id = await placedAgo("BUY", "AAPL", 10, 140);
    const forming = { time: new Date(Date.now() - 20_000), open: 150, high: 150, low: 149, close: 149 };
    market.bars.AAPL = [bar(2, 150, 151, 149), forming];
    await checkLimitOrders();
    expect((await orderRow(id)).checkedThrough?.getTime()).toBe(forming.time.getTime());

    // The rest of that minute dips to the limit.
    market.bars.AAPL[1] = { ...forming, low: 139 };
    expect(await checkLimitOrders()).toEqual({ filled: 1 });
    expect((await orderRow(id)).filledAt?.getTime()).toBe(forming.time.getTime());
  });

  it("expires an overdue order unless the price reached it before it expired", async () => {
    const touchedInTime = await placedAgo("BUY", "AAPL", 1, 140);
    const tooLate = await placedAgo("BUY", "MSFT", 1, 300);
    const db = await getDb();
    await db.update(limitOrders).set({ expiresAt: ago(30) }).where(eq(limitOrders.id, touchedInTime));
    await db.update(limitOrders).set({ expiresAt: ago(30) }).where(eq(limitOrders.id, tooLate));
    market.bars.AAPL = [bar(40, 139, 141, 139)]; // before it expired
    market.bars.MSFT = [bar(40, 400, 401, 399), bar(20, 300, 301, 290)]; // reached 300 only after

    expect(await checkLimitOrders()).toEqual({ filled: 1, expired: 1 });
    expect((await orderRow(touchedInTime)).status).toBe("FILLED");
    expect((await orderRow(tooLate)).status).toBe("EXPIRED");
    // 100,000 - 139 (AAPL at its open, below the limit); MSFT's 300 came back.
    expect(await cash(casey)).toBe("99861.00");
  });

  it("cancels a SELL whose shares are gone", async () => {
    await marketOrder(casey, "BUY", "AAPL", 5);
    const id = await placedAgo("SELL", "AAPL", 5, 160);
    await marketOrder(casey, "SELL", "AAPL", 5);
    market.bars.AAPL = [bar(10, 158, 162, 157)];

    expect(await checkLimitOrders()).toEqual({ cancelled: 1 });
    expect((await orderRow(id)).status).toBe("CANCELLED");
    expect(await cash(casey)).toBe("100000.00");
  });

  it("cancels a BUY the exchange rate made unaffordable and gives its reservation back", async () => {
    const ravi = await person("ravi", 100000, "INR", "US");
    const id = await placedAgo("BUY", "AAPL", 8, 150, 60, ravi); // 1,200 dollars = 96,000 rupees
    expect(await cash(ravi)).toBe("4000.00");
    await setRates({ ...TEST_RATES, INR: 90 }); // now 108,000 rupees
    market.bars.AAPL = [bar(10, 150, 151, 149)];

    expect(await checkLimitOrders()).toEqual({ cancelled: 1 });
    expect((await orderRow(id)).status).toBe("CANCELLED");
    expect(await cash(ravi)).toBe("100000.00");
    expect(await held(ravi, "AAPL")).toBe(0);
  });

  it("releases a pending BUY's reservation when it's cancelled, and never fills it after", async () => {
    const id = await placedAgo("BUY", "AAPL", 10, 140);
    market.bars.AAPL = [bar(10, 150, 151, 149)];
    await checkLimitOrders();
    expect(await cash(casey)).toBe("98600.00");
    expect((await cancel(casey, id)).status).toBe(200);
    expect(await cash(casey)).toBe("100000.00");
    market.bars.AAPL.push(bar(1, 139, 139, 130));
    expect(await checkLimitOrders()).toEqual({});
    expect((await orderRow(id)).status).toBe("CANCELLED");
    expect(await cash(casey)).toBe("100000.00");
  });

  it("fills orders in the order their limits were reached, not the order they were placed", async () => {
    await marketOrder(casey, "BUY", "AAPL", 10);
    // Two SELLs for the same 10 shares: the one reached first gets them.
    const placedFirst = await placedAgo("SELL", "AAPL", 10, 170, 60);
    const reachedFirst = await placedAgo("SELL", "AAPL", 10, 155, 50);
    market.bars.AAPL = [bar(55, 158, 160, 157), bar(45, 152, 158, 151), bar(35, 168, 175, 166)];

    expect(await checkLimitOrders()).toEqual({ filled: 1, cancelled: 1 });
    expect((await orderRow(reachedFirst)).status).toBe("FILLED");
    expect((await orderRow(placedFirst)).status).toBe("CANCELLED");
    // Bought at 150, sold at the 155 limit 45 minutes ago.
    expect(await cash(casey)).toBe("100050.00");
  });

  it("reads bars quoted in pence as pounds", async () => {
    market.prices["SHOP.L"] = 150; // pence
    market.currencies["SHOP.L"] = "GBp";
    await setRates({ ...TEST_RATES, GBP: 0.8 });
    await marketOrder(casey, "BUY", "SHOP.L", 100); // 1.50 pounds each
    const id = await placedAgo("SELL", "SHOP.L", 100, 1.55);
    market.bars["SHOP.L"] = [bar(10, 152, 154, 151), bar(9, 154, 156, 153)];

    expect(await checkLimitOrders()).toEqual({ filled: 1 });
    expect((await orderRow(id)).status).toBe("FILLED");
    const sold = (await tradesOf(casey)).find((t) => t.tradeType === "SELL");
    // At the 1.55 limit: 155 pence read as 1.55 pounds, not as 155 pounds.
    expect([sold?.price, sold?.total, sold?.currency]).toEqual(["1.550000", "155.00", "GBP"]);
  });

  it("keeps the order and the bar while exchange rates are down, and fills once they're back", async () => {
    const sam = await person("sam", 100000, "USD", "IN");
    market.prices["RELIANCE.NS"] = 1335.6;
    market.currencies["RELIANCE.NS"] = "INR";
    const id = await placedAgo("BUY", "RELIANCE.NS", 5, 1300, 60, sam);
    const touched = bar(10, 1310, 1311, 1290);
    market.bars["RELIANCE.NS"] = [touched];

    await setRates(TEST_RATES, false);
    expect(await checkLimitOrders()).toEqual({});
    let order = await orderRow(id);
    expect([order.status, order.checkedThrough]).toEqual(["PENDING", null]);

    await setRates(TEST_RATES, true);
    expect(await checkLimitOrders()).toEqual({ filled: 1 });
    order = await orderRow(id);
    expect(order.filledAt?.getTime()).toBe(touched.time.getTime());
  });

  it("leaves orders waiting, unchecked, when their bars can't be read", async () => {
    const id = await placedAgo("BUY", "AAPL", 10, 140);
    market.failingBars.add("AAPL");
    expect(await checkLimitOrders()).toEqual({});
    const order = await orderRow(id);
    expect([order.status, order.checkedThrough]).toEqual(["PENDING", null]);
  });

  it("defers what's left once the deadline has passed", async () => {
    await placedAgo("BUY", "AAPL", 1, 140);
    expect(await checkLimitOrders({ deadline: new Deadline(0) })).toEqual({ deferred: 1 });
  });
});

describe("the check on the account's own requests", () => {
  it("runs only with pending orders, and at most every 30 seconds", async () => {
    expect(await syncLimitOrders(casey.id)).toBe(false);
    expect(market.barCalls).toHaveLength(0);

    await placedAgo("BUY", "AAPL", 10, 140);
    await get(casey, getHoldings, "/api/users/holdings");
    expect(market.barCalls).toHaveLength(1);
    await get(casey, getHoldings, "/api/users/holdings");
    await get(casey, getOrders, "/api/users/orders");
    expect(market.barCalls).toHaveLength(1);
  });

  it("answers every request the app sends together with the filled state", async () => {
    await placedAgo("BUY", "AAPL", 10, 140);
    market.bars.AAPL = [bar(10, 139, 139, 138)];

    const [profile, holdingsList, orders] = await Promise.all([
      get(casey, getProfile, "/api/users/profile"),
      get(casey, getHoldings, "/api/users/holdings"),
      get(casey, getOrders, "/api/users/orders?status=PENDING"),
    ]);
    expect(market.barCalls).toHaveLength(1);
    expect(profile.body.profile.buyingPower).toBe(98610);
    expect(profile.body.account).toEqual({ currency: "USD", reserved: 0, allocated: 0, contributed: 100000 });
    expect(holdingsList.body).toEqual([{ symbol: "AAPL", name: "AAPL Inc.", shares: 10, avgCost: 139, currency: "USD" }]);
    expect(orders.body).toEqual([]);
  });

  it("fills a reached order before a market order is placed", async () => {
    await marketOrder(casey, "BUY", "AAPL", 5);
    const id = await placedAgo("SELL", "AAPL", 5, 160);
    market.bars.AAPL = [bar(10, 158, 161, 157)];
    // The SELL limit got the shares first, so there are none left to sell at market.
    const res = await marketOrder(casey, "SELL", "AAPL", 5);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("No holdings for AAPL");
    expect((await orderRow(id)).status).toBe("FILLED");
  });
});

describe("the cron tick", () => {
  const original = process.env.CRON_SECRET;
  afterEach(() => {
    if (original === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = original;
  });

  const call = (authorization?: string) =>
    tick(request("/api/cron/tick", { headers: authorization ? { authorization } : {} }), params({}));

  it("needs CRON_SECRET to be set, and sent", async () => {
    delete process.env.CRON_SECRET;
    let res = await call("Bearer anything");
    expect(res.status).toBe(500);
    expect((await res.json()).error).toContain("CRON_SECRET is not set");

    process.env.CRON_SECRET = "s3cret";
    expect((await call()).status).toBe(401);
    expect((await call("Bearer wrong")).status).toBe(401);
    res = await call("Bearer s3cret");
    expect(res.status).toBe(200);
  });

  it("checks everyone's orders and reports counts", async () => {
    process.env.CRON_SECRET = "s3cret";
    const id = await placedAgo("BUY", "AAPL", 10, 140);
    market.bars.AAPL = [bar(10, 139, 139, 138)];
    const res = await call("Bearer s3cret");
    const body = await res.json();
    expect(body.limitOrders).toEqual({ filled: 1 });
    expect(body.stoppedEarly).toBe(false);
    expect(typeof body.cachePruned).toBe("number");
    expect((await orderRow(id)).status).toBe("FILLED");
    const db = await getDb();
    const [user] = await db.select().from(users).where(eq(users.id, casey.id));
    expect(user.buyingPower).toBe("98610.00");
  });
});
