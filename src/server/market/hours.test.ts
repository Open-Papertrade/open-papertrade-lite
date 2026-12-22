// Market hours: the weekday schedule, and Yahoo's market state for holidays and early closes. Yahoo is faked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("yahoo-finance2", () => import("./fake-yahoo"));

import { GET as marketStatusGET } from "@/app/api/stocks/market-status/route";
import { clearMemoryCache } from "../cache";
import { params, request, resetDb } from "../test/helpers";
import { listQuotes, resetYahoo, yf } from "./fake-yahoo";
import { isSymbolValidForMarket, marketForSymbol, scheduleStatus } from "./hours";
import { marketOpenNow } from "./service";

beforeEach(async () => {
  await resetDb();
  resetYahoo();
});
afterEach(() => {
  vi.useRealTimers();
});

/** Pretends the clock reads `iso`, so Yahoo is asked about "now". */
function clockAt(iso: string): Date {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(iso));
  return new Date(iso);
}

const HOURS_US = "Trading hours: 9:30 AM - 4:00 PM ET, Mon-Fri.";

describe("the weekday schedule", () => {
  it("knows each market's hours", () => {
    // Monday 21 Dec 2026.
    expect(scheduleStatus("US", new Date("2026-12-21T14:29:00Z"))).toMatchObject({ isOpen: false, reason: `US (NYSE) is closed. ${HOURS_US}` });
    expect(scheduleStatus("US", new Date("2026-12-21T14:30:00Z"))).toMatchObject({ isOpen: true, reason: "US (NYSE) is open" });
    expect(scheduleStatus("US", new Date("2026-12-21T21:00:00Z")).isOpen).toBe(false);
    expect(scheduleStatus("US", new Date("2026-12-19T15:00:00Z")).reason).toBe(`US (NYSE) is closed on weekends. ${HOURS_US}`);
    expect(scheduleStatus("IN", new Date("2026-12-21T03:45:00Z"))).toMatchObject({ isOpen: true, reason: "India (NSE) is open" });
    expect(scheduleStatus("IN", new Date("2026-12-21T10:00:00Z")).reason).toBe("India (NSE) is closed. Trading hours: 9:15 AM - 3:30 PM IST, Mon-Fri.");
    // Summer time in New York: the open is 13:30 UTC.
    expect(scheduleStatus("US", new Date("2026-07-15T13:30:00Z")).isOpen).toBe(true);
  });

  it("puts each symbol on its own market", async () => {
    expect(["AAPL", "RELIANCE.NS", "SBIN.BO", "BTC-USD", "VOD.L"].map(marketForSymbol)).toEqual(["US", "IN", "IN", "CRYPTO", "US"]);
    expect(await marketOpenNow("BTC-USD", new Date("2026-12-19T15:00:00Z"))).toMatchObject({ isOpen: true, reason: "Crypto markets are always open" });
    expect((await marketOpenNow("RELIANCE.NS", new Date("2026-12-21T15:00:00Z"))).isOpen).toBe(false);
  });

  it("doesn't ask Yahoo about a time far from now", async () => {
    expect((await marketOpenNow("AAPL", new Date("2026-12-21T15:00:00Z"))).isOpen).toBe(true);
    expect(yf.quote).not.toHaveBeenCalled();
  });

  it("checks a symbol against the account's market", () => {
    expect(isSymbolValidForMarket("BTC-USD", "IN")).toEqual({ valid: true, error: "" });
    expect(isSymbolValidForMarket("AAPL", "IN")).toEqual({ valid: false, error: "AAPL is not available in the India (NSE/BSE) market" });
    expect(isSymbolValidForMarket("TCS.NS", "US")).toEqual({ valid: false, error: "TCS.NS is not available in the US market" });
    expect(isSymbolValidForMarket("TCS.NS", "IN").valid).toBe(true);
  });
});

describe("Yahoo's market state during scheduled hours", () => {
  it("trusts REGULAR and keeps it for a minute", async () => {
    const now = clockAt("2026-12-21T15:00:00Z");
    const asked = listQuotes({ "^GSPC": { marketState: "REGULAR", regularMarketTime: now } });
    expect(await marketOpenNow("AAPL")).toMatchObject({ isOpen: true, reason: "US (NYSE) is open" });
    clearMemoryCache();
    expect((await marketOpenNow("MSFT")).isOpen).toBe(true);
    expect(asked).toEqual([["^GSPC"]]);
  });

  it("closes the market on a holiday", async () => {
    clockAt("2026-12-25T15:00:00Z"); // Christmas, a Friday
    listQuotes({ "^GSPC": { marketState: "CLOSED", regularMarketTime: new Date("2026-12-24T18:00:00Z") } });
    expect(await marketOpenNow("AAPL")).toMatchObject({
      isOpen: false,
      reason: `US (NYSE) is closed today for a market holiday. ${HOURS_US}`,
    });
    const res = await marketStatusGET(request("/api/stocks/market-status?exchange=us"), params({}));
    expect(await res.json()).toEqual({
      exchange: "US", isOpen: false, holiday: "Market holiday", session: "closed",
      reason: `US (NYSE) is closed today for a market holiday. ${HOURS_US}`, source: "yahoo",
    });
  });

  it("notices an early close", async () => {
    clockAt("2026-11-27T19:00:00Z"); // the day after Thanksgiving, 2 PM in New York
    listQuotes({ "^GSPC": { marketState: "POST", regularMarketTime: new Date("2026-11-27T18:00:00Z") } });
    expect(await marketOpenNow("AAPL")).toMatchObject({ isOpen: false, reason: `US (NYSE) closed early today. ${HOURS_US}` });
  });

  it("gives Yahoo a few minutes after the bell, without keeping its answer", async () => {
    clockAt("2026-12-21T03:46:00Z"); // 9:16 AM in Mumbai
    const asked = listQuotes({ "^NSEI": { marketState: "PRE", regularMarketTime: new Date("2026-12-18T10:00:00Z") } });
    expect((await marketOpenNow("TCS.NS")).isOpen).toBe(true);
    expect((await marketOpenNow("TCS.NS")).isOpen).toBe(true);
    expect(asked.length).toBe(2);
  });

  it("falls back to the schedule when Yahoo can't be reached", async () => {
    clockAt("2026-12-21T15:00:00Z");
    yf.quote.mockRejectedValue(new Error("network down"));
    const res = await marketStatusGET(request("/api/stocks/market-status?exchange=XX"), params({}));
    expect(await res.json()).toEqual({
      exchange: "US", isOpen: true, holiday: null, session: "open", reason: "US (NYSE) is open", source: "schedule",
    });
  });
});
