/**
 * GET /api/users/exchange-rates: the rates the server converts with, where
 * they came from, and whether money can move at them (Django's ExchangeRatesView).
 * Public, like Django's.
 */
import { NextRequest } from "next/server";
import { handle, json } from "@/server/http";
import { fxFrom } from "@/server/trading/fx";
import { describeSource, getRateSnapshot, type RateSnapshot } from "@/server/trading/rates";
import { ratesPerDollar } from "@/server/trading/rate-table";

export const GET = handle(async () => {
  let snapshot: RateSnapshot | null = null;
  let status: Record<string, unknown>;
  try {
    snapshot = await getRateSnapshot();
    const info = describeSource(snapshot.source, snapshot.asOf);
    status = {
      success: true,
      ...info,
      cached: snapshot.cached,
      rates_count: Object.keys(snapshot.rates).length,
      currencies: Object.keys(snapshot.rates).sort(),
    };
  } catch (err) {
    status = { success: false, error: err instanceof Error ? err.message : String(err), source: "error" };
  }
  const fx = fxFrom(snapshot);
  return json({ rates: ratesPerDollar(fx), status, source: fx.info });
});

/** Refreshing the rates was for Django's staff accounts; nobody here is one. */
export const POST = handle(async (req: NextRequest) => {
  void req;
  return json({ error: "Admin only" }, 403);
});
