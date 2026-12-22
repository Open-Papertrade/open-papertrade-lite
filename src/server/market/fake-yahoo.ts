/**
 * A stand-in for yahoo-finance2 in tests, so they never touch the network:
 *
 *   vi.mock("yahoo-finance2", () => import("./fake-yahoo"));
 *
 * Each module method is a vi.fn on `yf`; the helpers below give them answers.
 */
import { vi } from "vitest";
import type { YahooChart, YahooNewsItem, YahooQuote, YahooSearchQuote } from "./yahoo";

export const yf = {
  quote: vi.fn(),
  chart: vi.fn(),
  search: vi.fn(),
  quoteSummary: vi.fn(),
};

export default class FakeYahooFinance {
  quote = yf.quote;
  chart = yf.chart;
  search = yf.search;
  quoteSummary = yf.quoteSummary;
}

export function resetYahoo(): void {
  for (const fn of Object.values(yf)) fn.mockReset();
}

/** A quote the way Yahoo sends it, priced at 100 unless overridden. */
export function yahooQuote(symbol: string, overrides: Partial<YahooQuote> = {}): YahooQuote {
  return {
    symbol,
    quoteType: symbol.startsWith("^") ? "INDEX" : "EQUITY",
    marketState: "REGULAR",
    currency: "USD",
    shortName: `${symbol} Short`,
    longName: `${symbol} Long Name`,
    regularMarketPrice: 100,
    regularMarketPreviousClose: 98,
    regularMarketDayHigh: 101,
    regularMarketDayLow: 97,
    regularMarketOpen: 99,
    regularMarketVolume: 12345,
    regularMarketTime: new Date(),
    ...overrides,
  };
}

/**
 * Answers quote() with the listed Yahoo symbols (the others don't exist).
 * Returns the batches of symbols asked for.
 */
export function listQuotes(listed: Record<string, Partial<YahooQuote>>): string[][] {
  const asked: string[][] = [];
  yf.quote.mockImplementation(async (symbols: string[]) => {
    asked.push([...symbols]);
    return symbols.filter((s) => listed[s]).map((s) => yahooQuote(s, listed[s]));
  });
  return asked;
}

/** A chart answer from [ISO time, open, high, low, close, volume?] rows. */
export function chartOf(
  rows: Array<[string, number | null, number | null, number | null, number | null, number?]>,
  tz = "America/New_York",
): YahooChart {
  return {
    meta: { exchangeTimezoneName: tz, gmtoffset: 0, firstTradeDate: null },
    quotes: rows.map(([time, open, high, low, close, volume]) => ({
      date: new Date(time), open, high, low, close, volume: volume ?? 0,
    })),
  };
}

/** Answers search() from `byQuery` (query -> quotes and news, or an Error to throw). Returns the queries asked. */
export function answerSearch(
  byQuery: Record<string, { quotes?: YahooSearchQuote[]; news?: YahooNewsItem[] } | Error>,
): string[] {
  const asked: string[] = [];
  yf.search.mockImplementation(async (query: string) => {
    asked.push(query);
    const answer = byQuery[query] ?? {};
    if (answer instanceof Error) throw answer;
    return { quotes: answer.quotes ?? [], news: answer.news ?? [] };
  });
  return asked;
}
