// GET /api/stocks/quote/{symbol}?skip_cache=true
// A symbol with a space in it is taken as a company name: the best search match is quoted.
import { fail, handle, json, type RouteContext } from "@/server/http";
import { symbolParam } from "@/server/market/preference";
import { search } from "@/server/market/search";
import { getQuote, resultToDict } from "@/server/market/service";

export const GET = handle<RouteContext<{ symbol: string }>>(async (req, ctx) => {
  let symbol = symbolParam((await ctx.params).symbol);
  const skipCache = (req.nextUrl.searchParams.get("skip_cache") ?? "false").toLowerCase() === "true";

  if (symbol.includes(" ")) {
    const matches = await search(symbol);
    if (!matches.length) throw fail(404, `No stocks found matching '${symbol}'`, { success: false });
    symbol = matches[0].symbol || symbol;
  }

  const result = await getQuote(symbol, { skipCache });
  return json(resultToDict(result), result.success ? 200 : 404);
});
