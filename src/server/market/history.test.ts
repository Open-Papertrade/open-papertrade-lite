// Chart history (with coverage) and the intraday bars limit orders are checked against. Yahoo is faked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("yahoo-finance2", () => import("./fake-yahoo"));

import { GET as historyGET } from "@/app/api/stocks/history/[symbol]/route";
import { clearMemoryCache } from "../cache";
import { params, request, resetDb } from "../test/helpers";
import { chartOf, listQuotes, resetYahoo, yf } from "./fake-yahoo";
import { getIntradayBars } from "./service";

const NOW = new Date("2026-12-21T18:00:00Z"); // Monday, 1:00 PM in New York
const DAY = 86_400_000;

beforeEach(async () => {
  await resetDb();
  resetYahoo();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

const history = async (symbol: string, range?: string) => {
  const res = await historyGET(request(`/api/stocks/history/${symbol}${range ? `?range=${range}` : ""}`), params({ symbol }));
  return { status: res.status, body: await res.json() };
};

describe("GET /api/stocks/history/{symbol}", () => {
  it("reports that a recent listing doesn't fill a 5-year chart", async () => {
    // Jio Platforms: weekly bars dated Monday 26 Oct (IST), first trading day 28 Oct 2026.
    yf.chart.mockImplementation(async (_symbol: string, opts: { interval: string }) =>
      opts.interval === "1wk"
        ? chartOf([
          ["2026-10-25T18:30:00Z", 1358, 1489.7, 1357, 1431.3, 1],
          ["2026-11-01T18:30:00Z", 1465, 1475, 1388.1, 1421.7, 1],
          ["2026-11-02T10:00:02Z", 1466, 1466, 1466, 1466, 0], // the live bar, same week
        ], "Asia/Kolkata")
        : chartOf([["2026-10-28T03:45:00Z", 1358, 1400, 1350, 1390, 5], ["2026-10-29T03:45:00Z", 1390, 1420, 1380, 1410, 5]], "Asia/Kolkata"),
    );
    const { status, body } = await history("JPL.NS", "5y");
    expect(status).toBe(200);
    expect(body).toMatchObject({ success: true, symbol: "JPL.NS", period: "5y", interval: "1wk", count: 2, cached: false });
    expect(body.bars[0]).toEqual({ time: "2026-10-26", open: 1358, high: 1489.7, low: 1357, close: 1431.3, volume: 1 });
    expect(body.coverage).toEqual({ complete: false, firstDate: "2026-10-28", availableRanges: ["1D", "1W", "1M"] });

    const [symbol, opts] = yf.chart.mock.calls[0];
    expect(symbol).toBe("JPL.NS");
    expect(opts).toMatchObject({ interval: "1wk", includePrePost: false });
    expect(new Date(opts.period1).toISOString().slice(0, 10)).toBe("2021-12-21");

    // The second request is answered from the cache.
    clearMemoryCache();
    expect((await history("JPL.NS", "5Y")).body).toMatchObject({ cached: true, coverage: { complete: false } });
  });

  it("says a long history covers the range without looking up the first day", async () => {
    listQuotes({ AAPL: {} });
    yf.chart.mockResolvedValue(chartOf([["2026-11-23T14:30:00Z", 1, 2, 0.5, 1.5, 10], ["2026-11-24T14:30:00Z", 1.5, 2, 1, 1.25, 11]]));
    const { body } = await history("AAPL");
    expect(body).toMatchObject({ period: "1mo", interval: "1d", count: 2, coverage: { complete: true } });
    expect(body.bars.map((b: { time: string }) => b.time)).toEqual(["2026-11-23", "2026-11-24"]);
    expect(yf.chart).toHaveBeenCalledTimes(1);
  });

  it("keeps the last session for 1D, as Unix-second strings, without empty bars", async () => {
    yf.chart.mockResolvedValue(chartOf([
      ["2026-12-18T20:55:00Z", 10, 11, 9, 10.5, 1], // Friday
      ["2026-12-21T14:30:00Z", 11, 12, 10, 11.5, 2],
      ["2026-12-21T14:35:00Z", null, null, null, null, 0],
      ["2026-12-21T14:40:00Z", 11.5, 11.55555, 11.1, 11.2, 3],
      ["2026-12-21T14:42:17Z", 11.2, 11.9, 11.2, 11.8, 4], // the live bar: part of 14:40
    ]));
    const { body } = await history("MSFT.X", "1d");
    expect(body.interval).toBe("5m");
    expect(body.bars).toEqual([
      { time: String(Date.parse("2026-12-21T14:30:00Z") / 1000), open: 11, high: 12, low: 10, close: 11.5, volume: 2 },
      { time: String(Date.parse("2026-12-21T14:40:00Z") / 1000), open: 11.5, high: 11.9, low: 11.1, close: 11.8, volume: 4 },
    ]);
    expect(body.coverage).toEqual({ complete: true });
  });

  it("rejects an unknown range and is a 404 when Yahoo has nothing", async () => {
    expect(await history("AAPL", "2Y")).toEqual({ status: 400, body: { error: "Invalid range '2Y'. Valid: 1D, 1W, 1M, 6M, 1Y, 5Y" } });
    yf.chart.mockRejectedValue(new Error("No data found, symbol may be delisted"));
    expect(await history("GONE.NS", "1M")).toEqual({
      status: 404,
      body: { bars: [], success: false, symbol: "GONE.NS", period: "1mo", interval: "1d", count: 0, cached: false },
    });
  });
});

describe("getIntradayBars", () => {
  it("returns regular-session minute bars from `from` on, oldest first", async () => {
    yf.chart.mockResolvedValue(chartOf([
      ["2026-12-21T16:59:00Z", 1, 9, 0.1, 1, 1], // before `from`: left out
      ["2026-12-21T17:00:00Z", 10, 11, 9, 10.5, 1],
      ["2026-12-21T17:01:00Z", null, null, null, null, 0],
      ["2026-12-21T17:02:00Z", 10.5, 10.7, 10.4, 10.6, 1],
      ["2026-12-21T17:02:41Z", 10.6, 10.65, 10.3, 10.35, 1], // the live bar
    ]));
    const bars = await getIntradayBars("AAPL.X", new Date("2026-12-21T17:00:00Z"), NOW);
    expect(bars).toEqual([
      { time: new Date("2026-12-21T17:00:00Z"), open: 10, high: 11, low: 9, close: 10.5 },
      { time: new Date("2026-12-21T17:02:00Z"), open: 10.5, high: 10.7, low: 10.3, close: 10.35 },
    ]);
    expect(yf.chart).toHaveBeenCalledTimes(1);
    expect(yf.chart.mock.calls[0][1]).toMatchObject({ interval: "1m", includePrePost: false });
  });

  it("uses coarser bars further back, within Yahoo's limits", async () => {
    yf.chart.mockResolvedValue(chartOf([]));
    await getIntradayBars("AAPL.X", new Date(NOW.getTime() - 800 * DAY), NOW);
    const calls = yf.chart.mock.calls.map(([, o]) => ({
      interval: o.interval as string,
      from: (o.period1 as Date).getTime(),
      to: (o.period2 as Date).getTime(),
    }));
    expect(calls.map((c) => c.interval)).toEqual(["1d", "1h", "5m", "1m", "1m", "1m", "1m", "1m"]);
    for (let i = 1; i < calls.length; i++) expect(calls[i].from).toBe(calls[i - 1].to); // no gaps or overlaps
    const limits: Record<string, [number, number]> = { "1m": [30, 8], "5m": [60, 60], "1h": [730, 730] };
    for (const c of calls) {
      const limit = limits[c.interval];
      if (!limit) continue;
      expect(NOW.getTime() - c.from, c.interval).toBeLessThan(limit[0] * DAY);
      expect(c.to - c.from, c.interval).toBeLessThanOrEqual(limit[1] * DAY);
    }
    expect(calls.at(-1)?.to).toBe(NOW.getTime());
  });

  it("asks nothing for an empty or future range", async () => {
    expect(await getIntradayBars("AAPL", NOW, NOW)).toEqual([]);
    // Placed a moment ago, inside one minute: no bar can have started yet.
    const placed = new Date(Math.floor(NOW.getTime() / 60_000) * 60_000 + 1_000);
    expect(await getIntradayBars("AAPL", placed, new Date(placed.getTime() + 500))).toEqual([]);
    expect(await getIntradayBars("AAPL", new Date(NOW.getTime() + DAY), new Date(NOW.getTime() + 2 * DAY))).toEqual([]);
    expect(yf.chart).not.toHaveBeenCalled();
  });
});
