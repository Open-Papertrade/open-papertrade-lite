/**
 * Stands in for src/server/market/service in the trading tests, like the
 * Django tests' FakeStockService: fixed prices the test changes, a market
 * that is open while `market.open`, and price bars the test supplies.
 *
 *   vi.mock("@/server/market/service", () => import("./fake-market"));
 */
import type { IntradayBar, MarketOpen, StockServiceResult } from "../../market/types";

const DEFAULT_PRICES: Record<string, number> = {
  AAPL: 150.0,
  MSFT: 400.0,
  TSLA: 250.0,
  SPY: 500.0,
  "BTC-USD": 90000.0,
  "SAP.DE": 120.0,
};

export const market = {
  prices: { ...DEFAULT_PRICES } as Record<string, number>,
  currencies: { "SAP.DE": "EUR" } as Record<string, string>,
  assetTypes: {} as Record<string, string>,
  open: true,
  bars: {} as Record<string, IntradayBar[]>,
  /** Every getIntradayBars call, to check what was read. */
  barCalls: [] as { symbol: string; from: Date; to: Date }[],
  /** Symbols whose bars fail to load. */
  failingBars: new Set<string>(),
  reset(): void {
    this.prices = { ...DEFAULT_PRICES };
    this.currencies = { "SAP.DE": "EUR" };
    this.assetTypes = {};
    this.open = true;
    this.bars = {};
    this.barCalls = [];
    this.failingBars = new Set();
  },
};

function result(symbol: string): StockServiceResult {
  const upper = symbol.toUpperCase();
  const price = market.prices[upper];
  if (price === undefined) return { quote: null, success: false, primaryUsed: false, errors: [], cached: false };
  return {
    quote: {
      symbol: upper,
      price,
      change: 0,
      changePercent: 0,
      high: price,
      low: price,
      open: price,
      previousClose: price,
      volume: null,
      timestamp: null,
      name: `${upper} Inc.`,
      provider: "fake",
      currency: market.currencies[upper] ?? "USD",
      assetType: market.assetTypes[upper] ?? "EQUITY",
    },
    success: true,
    primaryUsed: false,
    errors: [],
    cached: false,
  };
}

export async function getQuote(symbol: string): Promise<StockServiceResult> {
  return result(symbol);
}

export async function getQuotes(symbols: string[]): Promise<Record<string, StockServiceResult>> {
  return Object.fromEntries(symbols.map((s) => [s.toUpperCase(), result(s)]));
}

export async function getIntradayBars(symbol: string, from: Date, to: Date): Promise<IntradayBar[]> {
  const upper = symbol.toUpperCase();
  market.barCalls.push({ symbol: upper, from, to });
  if (market.failingBars.has(upper)) throw new Error("bars unavailable");
  // Like the real service: bars that start in [from, to), oldest first.
  return (market.bars[upper] ?? []).filter((b) => b.time >= from && b.time < to).sort((a, b) => +a.time - +b.time);
}

export async function marketOpenNow(symbol: string): Promise<MarketOpen> {
  if (symbol.toUpperCase().includes("-USD")) return { isOpen: true, reason: "" };
  const name = /\.(NS|BO)$/i.test(symbol) ? "India (NSE)" : "US (NYSE)";
  return market.open ? { isOpen: true, reason: "" } : { isOpen: false, reason: `${name} is closed` };
}

export function quoteToDict(q: unknown): Record<string, unknown> {
  return { ...(q as Record<string, unknown>) };
}

export function resultToDict(r: StockServiceResult): Record<string, unknown> {
  return { data: r.quote, success: r.success };
}
