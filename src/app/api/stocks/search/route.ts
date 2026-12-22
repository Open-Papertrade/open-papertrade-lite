// GET /api/stocks/search?q=apple&market=US
// Results are kept to the market's exchanges; crypto is always included.
import { fail, handle, json } from "@/server/http";
import { preferredMarket } from "@/server/market/preference";
import { search, type SearchResult } from "@/server/market/search";

const US_EXCHANGES = new Set(["NMS", "NYQ", "NGM", "NCM", "PCX", "ASE", "BTS", "NASDAQ", "NYSE", "AMEX"]);
const IN_EXCHANGES = new Set(["NSI", "BSE", "NSE", "BOM"]);

const isCrypto = (r: SearchResult) => (r.type ?? "").toUpperCase() === "CRYPTOCURRENCY" || (r.symbol ?? "").endsWith("-USD");

export const GET = handle(async (req) => {
  const query = (req.nextUrl.searchParams.get("q") ?? "").trim();
  if (!query) throw fail(400, "Query parameter 'q' is required");
  const market = await preferredMarket(req);

  const results = await search(query);
  let filtered = results;
  if (market === "US") {
    filtered = results.filter((r) => US_EXCHANGES.has(r.exchange ?? "") || isCrypto(r));
  } else if (market === "IN") {
    filtered = results.filter(
      (r) => IN_EXCHANGES.has(r.exchange ?? "") || /\.(NS|BO)$/.test(r.yahooSymbol ?? "") || isCrypto(r),
    );
  }
  return json({ results: filtered, count: filtered.length, market });
});
