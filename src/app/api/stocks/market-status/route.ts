// GET /api/stocks/market-status?exchange=US|IN
// The same rules trading uses: the weekday schedule, then Yahoo's market state for holidays.
import { handle, json } from "@/server/http";
import { marketStatus, type Market } from "@/server/market/hours";

export const GET = handle(async (req) => {
  const asked = (req.nextUrl.searchParams.get("exchange") ?? "").toUpperCase() || "US";
  const exchange: Market = asked === "IN" ? "IN" : "US";
  const status = await marketStatus(exchange);
  return json({
    exchange,
    isOpen: status.isOpen,
    holiday: status.holiday,
    session: status.isOpen ? "open" : "closed",
    reason: status.reason,
    source: status.source,
  });
});
