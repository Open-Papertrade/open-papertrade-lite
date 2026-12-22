/**
 * The market-data contract shared by the routes, trading and the jobs.
 * Shapes mirror the Django backend's (stocks/services/base_provider.py), so
 * `toDict` output is what the pages already read.
 */

/** A quote as the provider gave it. `currency` is Yahoo's code, which can be a minor unit like "GBp". */
export interface StockQuote {
  symbol: string;
  price: number;
  change: number;
  changePercent: number;
  high: number;
  low: number;
  open: number;
  previousClose: number;
  volume: number | null;
  /** ISO time of the price. */
  timestamp: string | null;
  name: string | null;
  provider: string;
  currency: string;
  /** Yahoo's quoteType: EQUITY, ETF, INDEX, CRYPTOCURRENCY, MUTUALFUND, ... */
  assetType: string;
  /** Yahoo's marketState when known: REGULAR, PRE, POST, PREPRE, POSTPOST, CLOSED. */
  marketState?: string | null;
}

export interface ProviderError {
  provider: string;
  errorType: string;
  message: string;
}

export interface StockServiceResult {
  quote: StockQuote | null;
  success: boolean;
  primaryUsed: boolean;
  errors: ProviderError[];
  cached: boolean;
}

/** One OHLC bar. `time` is "YYYY-MM-DD" for daily bars and Unix seconds for intraday ones. */
export interface HistoricalBar {
  time: string | number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

/** A regular-session intraday bar, for checking whether a limit price was touched. */
export interface IntradayBar {
  /** Start of the bar. */
  time: Date;
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface MarketOpen {
  isOpen: boolean;
  /** Why it's closed, in words a person reads ("The NSE is closed for the weekend."); "" when open. */
  reason: string;
}
