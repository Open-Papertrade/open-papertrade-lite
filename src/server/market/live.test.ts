// Against the real Yahoo Finance. Runs only with LIVE_YAHOO=1:
//   LIVE_YAHOO=1 npx vitest run src/server/market/live.test.ts
import { beforeAll, describe, expect, it } from "vitest";
import { GET as historyGET } from "@/app/api/stocks/history/[symbol]/route";
import { GET as searchGET } from "@/app/api/stocks/search/route";
import { params, request, resetDb } from "../test/helpers";
import { marketStatus } from "./hours";
import { getIntradayBars, getQuotes } from "./service";

const live = process.env.LIVE_YAHOO === "1";

describe.skipIf(!live)("live Yahoo Finance", () => {
  beforeAll(resetDb);

  it("quotes a US stock, an NSE stock, a coin and an index", async () => {
    const results = await getQuotes(["AAPL", "RELIANCE.NS", "BTC-USD", "^GSPC"]);
    const seen = Object.fromEntries(
      Object.entries(results).map(([s, r]) => [s, r.quote && [r.quote.price, r.quote.currency, r.quote.assetType, r.quote.marketState]]),
    );
    console.log("quotes:", JSON.stringify(seen));
    for (const r of Object.values(results)) expect(r.success && r.quote!.price > 0).toBe(true);
    expect(results.AAPL.quote).toMatchObject({ currency: "USD", assetType: "EQUITY" });
    expect(results["RELIANCE.NS"].quote).toMatchObject({ currency: "INR", assetType: "EQUITY" });
    expect(results["BTC-USD"].quote).toMatchObject({ currency: "USD", assetType: "CRYPTOCURRENCY" });
    expect(results["^GSPC"].quote).toMatchObject({ symbol: "GSPC", assetType: "INDEX" });
  });

  it("says a 5-year chart of Jio Platforms isn't covered", async () => {
    const res = await historyGET(request("/api/stocks/history/JPL.NS?range=5Y"), params({ symbol: "JPL.NS" }));
    const body = await res.json();
    console.log("JPL.NS 5Y:", body.count, "bars from", body.bars[0]?.time, "coverage", JSON.stringify(body.coverage));
    expect(res.status).toBe(200);
    expect(body.coverage.complete).toBe(false);
    expect(body.coverage.firstDate >= "2026-10-01").toBe(true);
  });

  it("draws 1D from the last session and 1W from the last five", async () => {
    const day = (t: string) => new Date(Number(t) * 1000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    for (const [range, sessions] of [["1D", 1], ["1W", 5]] as const) {
      const res = await historyGET(request(`/api/stocks/history/RELIANCE.NS?range=${range}`), params({ symbol: "RELIANCE.NS" }));
      const body = await res.json();
      const days = [...new Set(body.bars.map((b: { time: string }) => day(b.time)))];
      console.log(`RELIANCE.NS ${range}: ${body.count} ${body.interval} bars over ${days.join(", ")}`);
      expect(days.length).toBe(sessions);
    }
  });

  it("finds news for an NSE stock", async () => {
    const { GET } = await import("@/app/api/stocks/news/[symbol]/route");
    const body = await (await GET(request("/api/stocks/news/INFY.NS"), params({ symbol: "INFY.NS" }))).json();
    console.log("INFY.NS news:", body.count, "articles;", body.articles[0]?.title);
    expect(Array.isArray(body.articles)).toBe(true);
  });

  it("finds Apple by name", async () => {
    const body = await (await searchGET(request("/api/stocks/search?q=apple&market=US"), params({}))).json();
    console.log("search apple:", body.results.map((r: { symbol: string; type: string }) => `${r.symbol}(${r.type})`).join(" "));
    expect(body.results.some((r: { symbol: string }) => r.symbol === "AAPL")).toBe(true);
  });

  it("gives AAPL's minute bars for the last two days, oldest first", async () => {
    const to = new Date();
    const from = new Date(to.getTime() - 2 * 86_400_000);
    const bars = await getIntradayBars("AAPL", from, to);
    const status = await marketStatus("US");
    console.log("AAPL intraday:", bars.length, "bars", bars[0]?.time.toISOString(), "->", bars.at(-1)?.time.toISOString(),
      "| US market:", status.isOpen ? "open" : "closed", `(${status.source}: ${status.reason})`);
    expect(bars.length).toBeGreaterThan(0);
    for (let i = 0; i < bars.length; i++) {
      expect(bars[i].time.getTime()).toBeGreaterThanOrEqual(from.getTime());
      expect(bars[i].time.getTime()).toBeLessThan(to.getTime());
      if (i) expect(bars[i].time.getTime()).toBeGreaterThan(bars[i - 1].time.getTime());
      expect(bars[i].low).toBeLessThanOrEqual(bars[i].high);
    }
  });
});
