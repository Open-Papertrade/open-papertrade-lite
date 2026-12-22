// GET /api/stocks/status: whether Yahoo answers, and how long quotes are cached.
import { handle, json } from "@/server/http";
import { quoteTtl } from "@/server/market/quotes";
import { fetchQuotes, PROVIDER } from "@/server/market/yahoo";

async function yahooAvailable(): Promise<boolean> {
  try {
    return Boolean((await fetchQuotes(["AAPL"])).get("AAPL")?.regularMarketPrice);
  } catch {
    return false;
  }
}

export const GET = handle(async () => {
  return json({
    provider: { name: PROVIDER, available: await yahooAvailable() },
    // Kept for the page's shape; the lite app doesn't use Finnhub.
    finnhubMarketStatus: { name: "finnhub", available: false },
    cacheSeconds: quoteTtl(),
  });
});
