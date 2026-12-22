// GET /api/stocks/profile/{symbol}
import { fail, handle, json, type RouteContext } from "@/server/http";
import { symbolParam } from "@/server/market/preference";
import { getCompanyProfile } from "@/server/market/profile";

export const GET = handle<RouteContext<{ symbol: string }>>(async (_req, ctx) => {
  const symbol = symbolParam((await ctx.params).symbol);
  const profile = await getCompanyProfile(symbol);
  if (!profile) throw fail(404, `Profile not found for ${symbol}`);
  return json(profile);
});
