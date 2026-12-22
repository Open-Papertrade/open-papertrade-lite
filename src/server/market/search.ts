/**
 * Symbol search by name or ticker ("Apple" -> AAPL), from Yahoo's search endpoint.
 */
import { EXCHANGE_SUFFIXES, PROVIDER, displaySymbol, fetchQuotes, num, searchYahoo } from "./yahoo";

export interface SearchResult {
  symbol: string;
  /** Yahoo's full ticker, for reference. */
  yahooSymbol: string;
  name: string;
  type: string;
  exchange: string;
  exchangeDisplay: string;
  provider: string;
}

const SEARCH_TYPES = new Set(["EQUITY", "ETF", "CRYPTOCURRENCY", "INDEX", "MUTUALFUND"]);

/** Up to 10 matches from Yahoo's search, or a direct ticker lookup when the search fails. */
async function searchSymbols(query: string): Promise<SearchResult[]> {
  const q = query.trim();
  if (!q) return [];
  let quotes;
  try {
    ({ quotes } = await searchYahoo(q, { quotesCount: 15, newsCount: 0, fuzzy: true }));
  } catch (err) {
    console.warn("[market] Yahoo search failed:", err instanceof Error ? err.message : err);
    return fallbackSearch(q);
  }
  const results: SearchResult[] = [];
  const seen = new Set<string>();
  for (const item of quotes) {
    const symbol = typeof item.symbol === "string" ? item.symbol : "";
    if (!symbol || seen.has(symbol)) continue;
    const type = item.quoteType ?? "";
    if (!SEARCH_TYPES.has(type)) continue;
    const display = displaySymbol(symbol);
    seen.add(symbol);
    seen.add(display);
    results.push({
      symbol: display,
      yahooSymbol: symbol,
      name: item.shortname || item.longname || display,
      type,
      exchange: item.exchange ?? "",
      exchangeDisplay: item.exchDisp ?? "",
      provider: PROVIDER,
    });
    if (results.length >= 10) break;
  }
  return results;
}

/** The query as a ticker on each exchange, when Yahoo's search is down. */
async function fallbackSearch(query: string): Promise<SearchResult[]> {
  const base = query.toUpperCase().trim();
  const candidates = EXCHANGE_SUFFIXES.map((suffix) => base + suffix);
  let found;
  try {
    found = await fetchQuotes(candidates);
  } catch {
    return [];
  }
  const results: SearchResult[] = [];
  for (const yahooSymbol of candidates) {
    const q = found.get(yahooSymbol);
    if (!q?.shortName || !num(q.regularMarketPrice)) continue;
    const display = displaySymbol(yahooSymbol);
    if (results.some((r) => r.symbol === display)) continue;
    results.push({
      symbol: display,
      yahooSymbol,
      name: q.shortName,
      type: q.quoteType || "EQUITY",
      exchange: q.exchange ?? "",
      exchangeDisplay: q.exchange ?? "",
      provider: PROVIDER,
    });
    if (results.length >= 5) break;
  }
  return results;
}

/** Search results, best first: exact ticker, then stocks named like the query, then funds and crypto. At most 15. */
export async function search(query: string): Promise<SearchResult[]> {
  const unique: Array<{ r: SearchResult; order: number }> = [];
  const seen = new Set<string>();
  (await searchSymbols(query)).forEach((r, order) => {
    const symbol = (r.symbol ?? "").toUpperCase();
    if (!symbol || seen.has(symbol)) return;
    seen.add(symbol);
    unique.push({ r, order });
  });

  const q = query.toUpperCase();
  const priority = (r: SearchResult): number => {
    const symbol = r.symbol.toUpperCase();
    const name = (r.name ?? "").toUpperCase();
    const type = (r.type ?? "").toUpperCase();
    const equity = type === "EQUITY" || type === "COMMON STOCK";
    if (symbol === q && equity) return 0;
    if (symbol === q) return 1;
    if (equity && name.includes(q)) return 2;
    if (equity && symbol.startsWith(q)) return 3;
    if (equity) return 4;
    if (type === "ETF") return 5;
    if (type === "CRYPTOCURRENCY" && (symbol.startsWith(q) || name.includes(q))) return 6;
    return 7;
  };
  unique.sort((a, b) => priority(a.r) - priority(b.r) || a.order - b.order);
  return unique.slice(0, 15).map(({ r }) => r);
}
