// GET /api/stocks/news/{symbol}
import { fail, handle, json, type RouteContext } from "@/server/http";
import { getNews } from "@/server/market/news";
import { symbolParam } from "@/server/market/preference";

export const GET = handle<RouteContext<{ symbol: string }>>(async (_req, ctx) => {
  const symbol = symbolParam((await ctx.params).symbol);
  const articles = await getNews(symbol);
  if (articles === null) throw fail(404, `Could not fetch news for ${symbol}`, { success: false });
  return json({ symbol: symbol.toUpperCase(), articles, count: articles.length });
});
