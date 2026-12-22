// GET /api/stocks/crypto: popular cryptocurrencies in US dollars, shown without "-USD".
import { handle, json } from "@/server/http";
import { CRYPTO, quoteList } from "@/server/market/lists";
import { preferredMarket } from "@/server/market/preference";

export const GET = handle(async (req) => {
  const market = await preferredMarket(req);
  const crypto = await quoteList(CRYPTO, (symbol) => symbol.replace("-USD", ""));
  return json({ crypto, count: crypto.length, market });
});
