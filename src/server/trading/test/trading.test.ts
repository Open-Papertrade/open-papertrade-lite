/**
 * Market and limit orders through the routes, in one currency and across
 * currencies, and switching an account's currency. Ported from Django's
 * users/test_trading.py and users/test_trust.py.
 */
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../db";
import { holdings, limitOrders, trades, users } from "../../db/schema";
import { resetDb } from "../../test/helpers";
import { quoteFromResult } from "../quotes";
import { tryFillLimitOrder } from "../limit-orders";
import { valueAccount } from "../valuation";
import { market } from "./fake-market";
import {
  TEST_RATES,
  blockNetwork,
  cancel,
  cash,
  fill,
  held,
  limit,
  marketOrder,
  orderRow,
  person,
  setRates,
  settingsCurrency,
  switchTo,
  type Person,
} from "./support";

vi.mock("@/server/market/service", () => import("./fake-market"));
vi.mock("@/server/email", () => import("./fake-email"));

blockNetwork();

beforeEach(async () => {
  await resetDb();
  market.reset();
  await setRates();
});

async function account(p: Person) {
  const db = await getDb();
  const [user] = await db.select().from(users).where(eq(users.id, p.id));
  return user;
}

describe("market orders", () => {
  let casey: Person;
  beforeEach(async () => {
    casey = await person("casey");
  });

  it("fills at the server's price, not the client's", async () => {
    const res = await marketOrder(casey, "BUY", "AAPL", 10, { price: 1, currency: "JPY" });
    expect(res.status).toBe(201);
    const trade = res.body.trade;
    expect([trade.price, trade.total, trade.currency]).toEqual([150, 1500, "USD"]);
    expect(res.body.buyingPower).toBe(98500);
    expect(res.body.newAchievements).toEqual([]);
    expect(await cash(casey)).toBe("98500.00");
    const db = await getDb();
    const [h] = await db.select().from(holdings).where(eq(holdings.userId, casey.id));
    expect([Number(h.shares), Number(h.avgCost)]).toEqual([10, 150]);
  });

  it("credits a sell at the server's price", async () => {
    await marketOrder(casey, "BUY", "AAPL", 10);
    market.prices.AAPL = 160;
    const res = await marketOrder(casey, "SELL", "AAPL", 4, { price: 9999 });
    expect(res.status).toBe(201);
    expect(res.body.trade.price).toBe(160);
    expect(await cash(casey)).toBe("99140.00");
    expect(await held(casey, "AAPL")).toBe(6);
  });

  it("records the quote's currency", async () => {
    const res = await marketOrder(casey, "BUY", "SAP.DE", 1, { currency: "USD" });
    expect(res.status).toBe(201);
    expect(res.body.trade.currency).toBe("EUR");
  });

  it("changes nothing when an order is refused", async () => {
    market.open = false;
    let res = await marketOrder(casey, "BUY", "AAPL", 1);
    expect(res.status).toBe(400);
    expect(res.body.marketClosed).toBe(true);
    market.open = true;

    const cases: [[string, string, unknown], string][] = [
      [["BUY", "AAPL", "abc"], "Invalid trade parameters"],
      [["BUY", "AAPL", -1], "Invalid trade parameters"],
      [["BUY", "AAPL", "0.000000001"], "Invalid trade parameters"],
      [["BUY", "NOPE", 1], "No live price for NOPE"],
      [["BUY", "AAPL", 1000], "Insufficient buying power"],
      [["SELL", "MSFT", 1], "No holdings for MSFT"],
      [["BUY", "RELIANCE.NS", 1], "not available in the US market"],
    ];
    for (const [[side, symbol, shares], error] of cases) {
      res = await marketOrder(casey, side, symbol, shares);
      expect(res.status, `${side} ${symbol} ${shares}`).toBe(400);
      expect(res.body.error).toContain(error);
    }
    expect(await cash(casey)).toBe("100000.00");

    await marketOrder(casey, "BUY", "AAPL", 1);
    res = await marketOrder(casey, "SELL", "AAPL", 2);
    expect(res.body.error).toBe("Insufficient shares");
    expect(await held(casey, "AAPL")).toBe(1);
  });

  it("reports the numbers when buying power runs short", async () => {
    const res = await marketOrder(casey, "BUY", "AAPL", 1000);
    expect(res.body).toEqual({
      error: "Insufficient buying power",
      code: "insufficient_buying_power",
      cost: 150000,
      buyingPower: 100000,
      currency: "USD",
    });
  });

  it("averages the cost of repeated buys", async () => {
    await marketOrder(casey, "BUY", "AAPL", 3);
    market.prices.AAPL = 151;
    await marketOrder(casey, "BUY", "AAPL", 7);
    const db = await getDb();
    const [h] = await db.select().from(holdings).where(eq(holdings.userId, casey.id));
    // (3 x 150 + 7 x 151) / 10 = 150.7
    expect(h.avgCost).toBe("150.700000");
  });
});

describe("limit orders through the routes", () => {
  let casey: Person;
  beforeEach(async () => {
    casey = await person("casey");
  });

  async function placed(res: { status: number; body: { order: { id: string } } }) {
    expect(res.status).toBe(201);
    return orderRow(res.body.order.id);
  }

  it("sets cash aside for a BUY and releases it on cancel", async () => {
    const order = await placed(await limit(casey, "BUY", "AAPL", 10, 140));
    expect(order.currency).toBe("USD");
    expect(order.reservedAmount).toBe("1400.00");
    expect(await cash(casey)).toBe("98600.00");
    const res = await cancel(casey, order.id);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, buyingPower: 100000 });
    expect(await cash(casey)).toBe("100000.00");
    expect((await cancel(casey, order.id)).status).toBe(404);
    expect((await cancel(casey, "not-a-uuid")).status).toBe(404);
    expect(await cash(casey)).toBe("100000.00");
  });

  it("fills at the live price, not the client's", async () => {
    const order = await placed(await limit(casey, "BUY", "AAPL", 10, 140));
    let res = await fill(casey, order.id, { currentPrice: 1 }); // live price is 150, above the limit
    expect(res.status).toBe(409);
    expect(res.body.status).toBe("waiting");
    expect(res.body.price).toBe(150);
    expect((await orderRow(order.id)).status).toBe("PENDING");

    market.prices.AAPL = 135;
    res = await fill(casey, order.id, { currentPrice: 140 });
    expect(res.status).toBe(201);
    expect(res.body.trade.price).toBe(135);
    expect(res.body.order.status).toBe("FILLED");
    expect(await cash(casey)).toBe("98650.00"); // the $50 below the limit comes back
    const db = await getDb();
    const [h] = await db.select().from(holdings).where(eq(holdings.userId, casey.id));
    expect([Number(h.shares), Number(h.avgCost)]).toEqual([10, 135]);
    expect((await orderRow(order.id)).status).toBe("FILLED");
    expect((await fill(casey, order.id)).status).toBe(404);
  });

  it("fills nothing while the market is closed", async () => {
    const order = await placed(await limit(casey, "BUY", "AAPL", 10, 140));
    market.prices.AAPL = 135;
    market.open = false;
    const res = await fill(casey, order.id);
    expect(res.status).toBe(409);
    expect(res.body.status).toBe("waiting");
    expect((await orderRow(order.id)).status).toBe("PENDING");
  });

  it("cancels a SELL whose shares are gone", async () => {
    await marketOrder(casey, "BUY", "AAPL", 5);
    const order = await placed(await limit(casey, "SELL", "AAPL", 5, 160));
    await marketOrder(casey, "SELL", "AAPL", 5);
    market.prices.AAPL = 165;
    const res = await fill(casey, order.id);
    expect(res.body.status).toBe("cancelled");
    expect((await orderRow(order.id)).status).toBe("CANCELLED");
  });

  it("refuses invalid orders", async () => {
    const cases: [[string, string, unknown, unknown], string][] = [
      [["BUY", "AAPL", 1, "x"], "Invalid order parameters"],
      [["BUY", "NOPE", 1, 10], "No price found for NOPE"],
      [["BUY", "RELIANCE.NS", 1, 10], "not available in the US market"],
      [["BUY", "AAPL", 1000, 140], "Insufficient buying power"],
      [["SELL", "AAPL", 1, 200], "No holdings for AAPL"],
    ];
    for (const [args, error] of cases) {
      const res = await limit(casey, ...args);
      expect(res.status, args.join(" ")).toBe(400);
      expect(res.body.error).toContain(error);
    }
    expect(await cash(casey)).toBe("100000.00");
  });

  it("expires an overdue order and gives its cash back", async () => {
    const order = await placed(await limit(casey, "BUY", "MSFT", 1, 300));
    const db = await getDb();
    await db.update(limitOrders).set({ expiresAt: new Date(Date.now() - 60_000) }).where(eq(limitOrders.id, order.id));
    const res = await fill(casey, order.id);
    expect(res.status).toBe(409);
    expect(res.body.status).toBe("expired");
    expect((await orderRow(order.id)).status).toBe("EXPIRED");
    expect(await cash(casey)).toBe("100000.00");
  });
});

describe("trades across currencies", () => {
  // Sam holds dollars and trades Indian stocks; Ravi holds rupees and trades US stocks.
  let sam: Person;
  let ravi: Person;
  beforeEach(async () => {
    market.prices["RELIANCE.NS"] = 1335.6;
    market.prices.AMD = 416.69;
    market.currencies["RELIANCE.NS"] = "INR";
    sam = await person("sam", 100000, "USD", "IN");
    ravi = await person("ravi", 100000, "INR", "US");
  });

  it("charges the converted cost of a buy in another currency", async () => {
    const res = await marketOrder(sam, "BUY", "RELIANCE.NS", 5);
    expect(res.status).toBe(201);
    // 5 x 1,335.60 = 6,678 rupees = 83.475 dollars, rounded up to the cent. Not 6,678 dollars.
    expect(await cash(sam)).toBe("99916.52");
    expect(res.body.buyingPower).toBe(99916.52);
    expect([res.body.trade.total, res.body.trade.currency]).toEqual([6678, "INR"]);
    expect([res.body.trade.settledAmount, res.body.trade.settledCurrency]).toEqual([83.48, "USD"]);
    const db = await getDb();
    const [h] = await db.select().from(holdings).where(eq(holdings.userId, sam.id));
    expect([Number(h.avgCost), h.currency]).toEqual([1335.6, "INR"]);
  });

  it("pays the converted proceeds of a sell, rounded down", async () => {
    await marketOrder(sam, "BUY", "RELIANCE.NS", 5);
    market.prices["RELIANCE.NS"] = 1401;
    const res = await marketOrder(sam, "SELL", "RELIANCE.NS", 5);
    expect(res.status).toBe(201);
    // 7,005 rupees = 87.5625 dollars, rounded down: 99,916.52 + 87.56.
    expect(await cash(sam)).toBe("100004.08");
    expect(res.body.trade.settledAmount).toBe(87.56);
  });

  it("charges a rupee account rupees for a dollar stock", async () => {
    let res = await marketOrder(ravi, "BUY", "AAPL", 5); // 750 dollars
    expect(res.status).toBe(201);
    expect(await cash(ravi)).toBe("40000.00");

    res = await marketOrder(ravi, "BUY", "AAPL", 4); // 48,000 rupees, 40,000 left
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: "Insufficient buying power",
      code: "insufficient_buying_power",
      cost: 48000,
      buyingPower: 40000,
      currency: "INR",
    });
    expect(await cash(ravi)).toBe("40000.00");
    expect(await held(ravi, "AAPL")).toBe(5);
  });

  it("doesn't convert a trade in the account's own currency", async () => {
    const res = await marketOrder(sam, "BUY", "BTC-USD", 1);
    expect(res.status).toBe(201);
    expect(await cash(sam)).toBe("10000.00");
    expect(res.body.trade.settledAmount).toBe(90000);
  });

  it("refuses a currency without a rate", async () => {
    market.prices["ODD-USD"] = 10;
    market.currencies["ODD-USD"] = "XXX";
    const res = await marketOrder(sam, "BUY", "ODD-USD", 5);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("unsupported_currency");
    expect(res.body.error).toContain("no exchange rate");
    expect(await cash(sam)).toBe("100000.00");
    const db = await getDb();
    expect(await db.select().from(trades).where(eq(trades.userId, sam.id))).toEqual([]);
  });

  it("can't buy an index", async () => {
    market.prices.BSESN = 80000;
    market.currencies.BSESN = "INR";
    market.assetTypes.BSESN = "INDEX";
    for (const res of [await marketOrder(ravi, "BUY", "BSESN", 1), await limit(ravi, "BUY", "BSESN", 1, 70000)]) {
      expect(res.status).toBe(400);
      expect(res.body.error).toContain("market index");
    }
    expect(await cash(ravi)).toBe("100000.00");
    const db = await getDb();
    expect(await db.select().from(limitOrders)).toEqual([]);
  });

  it("turns prices quoted in pence into pounds", () => {
    const quote = quoteFromResult("SHOP.L", {
      success: true,
      primaryUsed: true,
      errors: [],
      cached: false,
      quote: {
        symbol: "SHOP.L", price: 150, change: 0, changePercent: 0, high: 150, low: 150, open: 150,
        previousClose: 150, volume: null, timestamp: null, name: "Shop plc", provider: "fake",
        currency: "GBp", assetType: "EQUITY",
      },
    });
    expect([quote?.price.toFixed(), quote?.currency]).toEqual(["1.5", "GBP"]);
  });

  it("sets aside the converted cost of a limit buy", async () => {
    const res = await limit(sam, "BUY", "RELIANCE.NS", 5, 1300);
    expect(res.status).toBe(201);
    // 6,500 rupees = 81.25 dollars.
    expect((await orderRow(res.body.order.id)).reservedAmount).toBe("81.25");
    expect(await cash(sam)).toBe("99918.75");
    expect((await valueAccount(await account(sam))).total.toFixed(2)).toBe("100000.00");
    expect((await cancel(sam, res.body.order.id)).status).toBe(200);
    expect(await cash(sam)).toBe("100000.00");
  });

  it("charges a limit fill the real cost at that moment's rate", async () => {
    const res = await limit(sam, "BUY", "RELIANCE.NS", 5, 1300);
    market.prices["RELIANCE.NS"] = 1290;
    await setRates({ ...TEST_RATES, INR: 86 }); // the rupee has weakened since the order
    expect((await fill(sam, res.body.order.id)).status).toBe(201);
    // 6,450 rupees at 86 = 75.00 dollars. The 81.25 set aside came back.
    expect(await cash(sam)).toBe("99925.00");
    const db = await getDb();
    const [trade] = await db.select().from(trades).where(eq(trades.userId, sam.id));
    expect([trade.total, trade.settledAmount]).toEqual(["6450.00", "75.00"]);
  });

  it("cancels and refunds an order the rate has made unaffordable", async () => {
    const res = await limit(ravi, "BUY", "AAPL", 8, 150); // 1,200 dollars = 96,000 rupees
    expect(res.status).toBe(201);
    expect(await cash(ravi)).toBe("4000.00");
    await setRates({ ...TEST_RATES, INR: 90 }); // now 108,000 rupees
    const outcome = await tryFillLimitOrder(res.body.order.id);
    expect(outcome.status).toBe("cancelled");
    expect((await orderRow(res.body.order.id)).status).toBe("CANCELLED");
    expect(await cash(ravi)).toBe("100000.00");
    expect(await held(ravi, "AAPL")).toBe(0);
  });

  describe("when only the built-in rates are left", () => {
    it("pauses a trade across currencies", async () => {
      await setRates(TEST_RATES, false);
      const res = await marketOrder(sam, "BUY", "RELIANCE.NS", 5);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe("fx_unavailable");
      expect(await cash(sam)).toBe("100000.00");
    });

    it("still allows a trade in one currency", async () => {
      const una = await person("una", 100000, "USD", "US");
      await setRates(TEST_RATES, false);
      expect((await marketOrder(una, "BUY", "AMD", 1)).status).toBe(201);
    });

    it("keeps a limit order waiting instead of cancelling it", async () => {
      const res = await limit(sam, "BUY", "RELIANCE.NS", 5, 1400);
      await setRates(TEST_RATES, false);
      const outcome = await tryFillLimitOrder(res.body.order.id);
      expect(outcome.status).toBe("waiting");
      expect((await orderRow(res.body.order.id)).status).toBe("PENDING");
      expect(await cash(sam)).toBe("99912.50");
    });

    it("refuses to switch the account's currency", async () => {
      await setRates(TEST_RATES, false);
      expect((await switchTo(sam, "INR")).status).toBe(400);
      expect(await settingsCurrency(sam)).toBe("USD");
    });
  });
});

describe("the account's currency", () => {
  let sam: Person;
  beforeEach(async () => {
    market.prices["RELIANCE.NS"] = 1335.6;
    market.currencies["RELIANCE.NS"] = "INR";
    sam = await person("sam", 100000, "USD", "IN");
  });

  it("converts the cash, the starting balance and reservations", async () => {
    await marketOrder(sam, "BUY", "BTC-USD", 0.05); // 4,500 dollars
    const orderId = (await limit(sam, "BUY", "RELIANCE.NS", 5, 1300)).body.order.id;
    const before = await valueAccount(await account(sam));
    expect([before.total.toFixed(2), before.contributed.toFixed(2)]).toEqual(["100000.00", "100000.00"]);

    const res = await switchTo(sam, "INR");
    expect(res.status).toBe(200);
    // (100,000 - 4,500 - 81.25) x 80, and the starting balance with it.
    const user = await account(sam);
    expect([user.buyingPower, user.initialBalance]).toEqual(["7633500.00", "8000000.00"]);
    expect(res.body).toEqual({
      success: true,
      currency: "INR",
      symbol: "₹",
      exchangeRate: 80,
      buyingPower: 7633500,
      initialBalance: 8000000,
    });
    expect((await orderRow(orderId)).reservedAmount).toBe("6500.00");
    expect(await settingsCurrency(sam)).toBe("INR");
    // Worth the same as before, in rupees: no gain or loss from switching.
    const after = await valueAccount(user);
    expect([after.currency, after.total.toFixed(2), after.contributed.toFixed(2)]).toEqual([
      "INR",
      "8000000.00",
      "8000000.00",
    ]);

    await cancel(sam, orderId);
    expect(await cash(sam)).toBe("7640000.00");
  });

  it("switches back, and does nothing when it's already in that currency", async () => {
    expect((await switchTo(sam, "INR")).status).toBe(200);
    expect(await cash(sam)).toBe("8000000.00");
    expect((await switchTo(sam, "USD")).status).toBe(200);
    expect(await cash(sam)).toBe("100000.00");
    expect((await switchTo(sam, "USD")).status).toBe(200);
    expect(await cash(sam)).toBe("100000.00");
  });

  it("changes nothing for an unknown currency", async () => {
    const res = await switchTo(sam, "XXX");
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("Invalid currency. Valid options: USD, EUR, GBP, INR, JPY, CAD, AUD, CHF, CNY, SGD");
    expect(await cash(sam)).toBe("100000.00");
    expect(await settingsCurrency(sam)).toBe("USD");
  });
});
