// GET /api/stocks/history/{symbol}?range=1M
import { fail, handle, json, type RouteContext } from "@/server/http";
import { coverage } from "@/server/market/coverage";
import { firstTradeDate, getHistoricalData, historyToDict } from "@/server/market/history";
import { symbolParam } from "@/server/market/preference";
import type { ChartInterval } from "@/server/market/yahoo";

/** Each chart range as Yahoo's period and bar interval. */
const RANGE_MAP: Record<string, [string, ChartInterval]> = {
  "1D": ["1d", "5m"],
  "1W": ["5d", "15m"],
  "1M": ["1mo", "1d"],
  "6M": ["6mo", "1d"],
  "1Y": ["1y", "1wk"],
  "5Y": ["5y", "1wk"],
};

export const GET = handle<RouteContext<{ symbol: string }>>(async (req, ctx) => {
  const symbol = symbolParam((await ctx.params).symbol);
  const range = (req.nextUrl.searchParams.get("range") ?? "1M").toUpperCase();
  const spec = RANGE_MAP[range];
  if (!spec) throw fail(400, `Invalid range '${range}'. Valid: ${Object.keys(RANGE_MAP).join(", ")}`);

  const [period, interval] = spec;
  const result = await getHistoricalData(symbol, period, interval);
  if (!result.success) return json(historyToDict(result), 404);

  // Whether the prices reach back far enough for this range (a recent listing has
  // no 5-year chart), so the chart can say so instead of stretching a few bars.
  const today = new Date().toISOString().slice(0, 10);
  const firstBar = result.bars?.[0]?.time;
  return json({
    ...historyToDict(result),
    coverage: await coverage(range, typeof firstBar === "string" ? firstBar : null, today, () => firstTradeDate(symbol)),
  });
});
