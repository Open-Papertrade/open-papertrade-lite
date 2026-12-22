// GET /api/stocks/indian: popular NSE stocks.
import { handle, json } from "@/server/http";
import { INDIAN_POPULAR, quoteList } from "@/server/market/lists";

export const GET = handle(async () => {
  const stocks = await quoteList(INDIAN_POPULAR);
  return json({ stocks, count: stocks.length, market: "NSE" });
});
