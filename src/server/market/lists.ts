/**
 * The fixed symbol lists behind the market overview endpoints.
 */
import { getQuotes, quoteToDict } from "./service";

export const US_POPULAR = ["AAPL", "GOOGL", "MSFT", "AMZN", "NVDA", "META", "TSLA", "NFLX", "AMD", "INTC"];

// The NSE listings by name: a bare "INFY" is the US-listed ADR, priced in dollars.
export const INDIAN_POPULAR = [
  "RELIANCE.NS", "TCS.NS", "INFY.NS", "HDFCBANK.NS", "ICICIBANK.NS",
  "HINDUNILVR.NS", "SBIN.NS", "BHARTIARTL.NS", "ITC.NS", "KOTAKBANK.NS",
];

export const CRYPTO = ["BTC-USD", "ETH-USD", "BNB-USD", "XRP-USD", "SOL-USD", "ADA-USD", "DOGE-USD", "AVAX-USD", "LINK-USD", "SHIB-USD"];

/** [shown name, Yahoo ticker] */
export const US_INDICES: Array<[string, string]> = [["S&P 500", "^GSPC"], ["NASDAQ", "^IXIC"], ["DOW JONES", "^DJI"]];
export const IN_INDICES: Array<[string, string]> = [["NIFTY 50", "^NSEI"], ["SENSEX", "^BSESN"], ["BANK NIFTY", "^NSEBANK"]];
export const INDIAN_INDICES: Array<[string, string]> = [["NIFTY", "^NSEI"], ["SENSEX", "^BSESN"], ["BANKNIFTY", "^NSEBANK"]];

/**
 * Quote dicts for `symbols` in order, leaving out the ones without a price.
 * `rename` gives the symbol to show instead of the quote's own.
 */
export async function quoteList(symbols: string[], rename?: (symbol: string) => string): Promise<Record<string, unknown>[]> {
  const results = await getQuotes(symbols);
  const out: Record<string, unknown>[] = [];
  for (const symbol of symbols) {
    const result = results[symbol.toUpperCase()];
    if (!result?.success || !result.quote) continue;
    const dict = quoteToDict(result.quote);
    if (rename) dict.symbol = rename(symbol);
    out.push(dict);
  }
  return out;
}

/** Quotes for indices, each shown under its name. */
export function indexList(indices: Array<[string, string]>): Promise<Record<string, unknown>[]> {
  const names = new Map(indices.map(([name, ticker]) => [ticker, name]));
  return quoteList(indices.map(([, ticker]) => ticker), (ticker) => names.get(ticker) ?? ticker);
}
