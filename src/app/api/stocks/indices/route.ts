// GET /api/stocks/indices?market=US|IN (default: the user's market, else US)
import { handle, json } from "@/server/http";
import { IN_INDICES, US_INDICES, indexList } from "@/server/market/lists";
import { preferredMarket } from "@/server/market/preference";

export const GET = handle(async (req) => {
  const market = await preferredMarket(req);
  const indices = await indexList(market === "IN" ? IN_INDICES : US_INDICES);
  return json({ indices, count: indices.length, market });
});
