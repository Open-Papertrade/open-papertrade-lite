/** Exchange rates and conversion, where the rates come from, and the stats maths. */
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../db";
import { cacheEntries } from "../../db/schema";
import { clearMemoryCache } from "../../cache";
import { resetDb } from "../../test/helpers";
import { dec, pyRound, toDecimal } from "../decimal";
import { CHARGE, CREDIT, FxUnavailable, loadFx } from "../fx";
import { parsePrice, parseQuantity } from "../parse";
import { getRateSnapshot } from "../rates";
import { tradeStats } from "../stats";
import { TEST_RATES, blockNetwork, get, setRates } from "./support";
import { params, request } from "../../test/helpers";
import { GET as exchangeRates, POST as refreshRates } from "@/app/api/users/exchange-rates/route";
import { GET as currencies } from "@/app/api/users/currency/route";

vi.mock("@/server/market/service", () => import("./fake-market"));
vi.mock("@/server/email", () => import("./fake-email"));

beforeEach(async () => {
  blockNetwork();
  await resetDb();
});

afterEach(() => {
  delete process.env.FX_RATES;
});

describe("conversion", () => {
  beforeEach(() => setRates());

  it("converts at the rates, rounding as each direction needs", async () => {
    const fx = await loadFx();
    expect(fx.rate("INR", "USD").eq(dec(1).div(80))).toBe(true);
    expect(fx.rate("EUR", "INR").toFixed()).toBe("100");
    expect(fx.convert(dec("6678"), "INR", "USD", CHARGE).toFixed()).toBe("83.48");
    expect(fx.convert(dec("6678"), "INR", "USD", CREDIT).toFixed()).toBe("83.47");
    expect(fx.convert(dec("12.345"), "usd", "USD").toFixed()).toBe("12.345"); // same currency: untouched
    expect(() => fx.convert(dec(1), "XXX", "USD")).toThrow(FxUnavailable);

    await setRates({ ...TEST_RATES, INR: 86 });
    // Exactly 75: no extra cent from rounding up a hair above it.
    expect((await loadFx()).convert(dec("6450"), "INR", "USD", CHARGE).toFixed(2)).toBe("75.00");
    await setRates({ ...TEST_RATES, INR: 0 });
    await expect(loadFx().then((f) => f.rate("USD", "INR"))).rejects.toThrow(FxUnavailable);
  });

  it("serves the rates trades use, and says where they came from", async () => {
    const res = await get(null, exchangeRates, "/api/users/exchange-rates");
    expect(res.status).toBe(200);
    expect([res.body.rates.USD, res.body.rates.INR, res.body.rates.EUR]).toEqual([1, 80, 0.8]);
    // The built-in table fills in currencies the source didn't give.
    expect(res.body.rates.JPY).toBe(152.7);
    expect(res.body.source).toEqual({
      source: "frankfurter",
      label: "European Central Bank (via Frankfurter)",
      asOf: null,
      trusted: true,
    });
    expect(res.body.status).toMatchObject({ success: true, cached: true, rates_count: 3, currencies: ["EUR", "INR", "USD"] });
    const refused = await refreshRates(request("/api/users/exchange-rates", { body: {} }), params({}));
    expect(refused.status).toBe(403);
  });

  it("lists the account currencies with their symbols and rates", async () => {
    const res = await get(null, currencies, "/api/users/currency");
    expect(res.body.currencies[0]).toEqual({ code: "USD", name: "US Dollar", symbol: "$", rate: 1 });
    expect(res.body.currencies.find((c: { code: string }) => c.code === "INR")).toEqual({
      code: "INR",
      name: "Indian Rupee",
      symbol: "₹",
      rate: 80,
    });
    expect(res.body.currencies).toHaveLength(10);
    expect(res.body.symbols.GBP).toBe("£");
  });
});

describe("where the rates come from", () => {
  function frankfurter(payload: unknown) {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(payload), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  async function cachedFor(): Promise<number> {
    const db = await getDb();
    const [row] = await db.select().from(cacheEntries).where(eq(cacheEntries.key, "fx:rates"));
    return Math.round((row.expiresAt.getTime() - Date.now()) / 1000);
  }

  it("uses the central bank's rates, without a key, and caches them for an hour", async () => {
    const fetchMock = frankfurter({ base: "USD", date: "2026-12-18", rates: { INR: 92.38, EUR: 0.934 } });
    const snapshot = await getRateSnapshot();
    expect(snapshot.rates).toEqual({ INR: 92.38, EUR: 0.934, USD: 1 });
    expect([snapshot.source, snapshot.asOf]).toEqual(["frankfurter", "2026-12-18"]);
    expect((await loadFx()).info.trusted).toBe(true);
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain("api.frankfurter.dev/v1/latest?base=USD&symbols=AUD,CAD,CHF,CNY,EUR,GBP,INR,JPY,SGD");
    expect(await cachedFor()).toBeGreaterThan(3500);
    // Read from the cache now, in another instance too.
    clearMemoryCache();
    await getRateSnapshot();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("falls back to FX_RATES when the central bank doesn't answer", async () => {
    process.env.FX_RATES = '{"inr": 90.5, "EUR": "0.86", "BAD": -1}';
    const fx = await loadFx();
    expect(fx.info).toMatchObject({ source: "admin", label: "Set by this site's admin", trusted: true });
    expect(fx.rate("USD", "INR").toNumber()).toBe(90.5);
    expect(fx.rate("USD", "EUR").toNumber()).toBe(0.86);
    expect(fx.isSupported("BAD")).toBe(false);
  });

  it("doesn't trust the built-in table, and tries again in five minutes", async () => {
    const fx = await loadFx();
    expect(fx.info).toEqual({ source: "hardcoded", label: "Built-in fallback table (not current)", asOf: null, trusted: false });
    expect(fx.rate("USD", "INR").toNumber()).toBe(90.55);
    expect(() => fx.requireTrusted("INR", "USD")).toThrow("No current exchange rate is available for INR.");
    expect(() => fx.requireTrusted("USD", "USD")).not.toThrow();
    expect(await cachedFor()).toBeLessThanOrEqual(300);
  });

  it("trusts only currencies the live source covers", async () => {
    await setRates({ USD: 1, INR: 80 });
    const fx = await loadFx();
    expect(() => fx.requireTrusted("USD", "INR")).not.toThrow();
    expect(() => fx.requireTrusted("USD", "JPY")).toThrow("JPY");
  });
});

describe("reading numbers from requests", () => {
  it("reads quantities and prices like the Django backend", () => {
    expect(parseQuantity(10)?.toFixed()).toBe("10");
    expect(parseQuantity("0.00000001")?.toFixed()).toBe("0.00000001");
    expect(parseQuantity("1.000000000")?.toFixed()).toBe("1");
    expect(parseQuantity("0.000000001")).toBeNull();
    expect(parseQuantity(0)).toBeNull();
    expect(parseQuantity("1000000001")).toBeNull();
    expect(parseQuantity(" 5 ")?.toFixed()).toBe("5");
    expect(parseQuantity("0x10")).toBeNull();
    expect(parseQuantity(true)).toBeNull();
    expect(parseQuantity("NaN")).toBeNull();
    expect(parsePrice("140.1234565")?.toFixed()).toBe("140.123457");
    expect(parsePrice(-1)).toBeNull();
    expect(toDecimal(1e-7)?.toFixed()).toBe("0.0000001");
  });

  it("rounds floats as Python's round() does", () => {
    expect(pyRound(2.675, 2)).toBe(2.67); // the double is just below 2.675
    expect(pyRound(0.125, 2)).toBe(0.12); // an exact tie goes to even
    expect(pyRound(0.375, 2)).toBe(0.38);
    expect(pyRound(-1.005, 2)).toBe(-1);
    expect(pyRound(33.33333333, 1)).toBe(33.3);
  });
});

describe("trade stats", () => {
  const start = Date.now();
  const t = (minutes: number, side: string, shares: number, price: number, symbol = "AAPL", currency = "USD") => ({
    executedAt: new Date(start + minutes * 60_000),
    tradeType: side,
    symbol,
    shares: String(shares),
    price: String(price),
    currency,
  });

  it("measures each sell against the average of the buys before it", () => {
    const stats = tradeStats([t(3, "SELL", 5, 180), t(0, "BUY", 10, 100), t(1, "BUY", 10, 200), t(4, "SELL", 5, 140)], null);
    // Both sells are measured against 150.
    expect(stats).toEqual({
      realizedProfit: 100,
      realizedProfitCurrency: "USD",
      totalTrades: 4,
      closedTrades: 2,
      winRate: 50,
    });
  });

  it("counts buys at the same moment as a sell toward it", () => {
    const stats = tradeStats([t(0, "SELL", 1, 120), t(0, "BUY", 1, 100)], null);
    expect([stats.realizedProfit, stats.winRate]).toEqual([20, 100]);
  });

  it("reports realized profit in dollars", async () => {
    await setRates();
    const fx = await loadFx();
    const stats = tradeStats(
      [
        t(0, "BUY", 10, 1000, "RELIANCE.NS", "INR"),
        t(1, "SELL", 10, 1800, "RELIANCE.NS", "INR"),
        t(2, "BUY", 10, 100),
        t(3, "SELL", 10, 90),
      ],
      fx,
    );
    // 8,000 rupees of profit is 100 dollars; less the 100 dollars lost on AAPL.
    expect([stats.realizedProfit, stats.winRate]).toEqual([0, 50]);
  });

  it("has no win rate before the first sell", () => {
    expect(tradeStats([], null)).toMatchObject({ winRate: null, closedTrades: 0, totalTrades: 0 });
  });
});
