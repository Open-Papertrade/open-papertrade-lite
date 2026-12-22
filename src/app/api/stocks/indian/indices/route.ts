// GET /api/stocks/indian/indices: the Nifty, the Sensex and Bank Nifty.
import { handle, json } from "@/server/http";
import { INDIAN_INDICES, indexList } from "@/server/market/lists";

export const GET = handle(async () => {
  const indices = await indexList(INDIAN_INDICES);
  return json({ indices, count: indices.length });
});
