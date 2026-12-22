// GET /api/stocks/popular?market=US|IN (default: the user's market, else US)
import { handle, json } from "@/server/http";
import { INDIAN_POPULAR, US_POPULAR, quoteList } from "@/server/market/lists";
import { preferredMarket } from "@/server/market/preference";

export const GET = handle(async (req) => {
  const market = await preferredMarket(req);
  const stocks = await quoteList(market === "IN" ? INDIAN_POPULAR : US_POPULAR);
  return json({ stocks, count: stocks.length, market });
});
