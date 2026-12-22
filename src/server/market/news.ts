/**
 * Recent news for a symbol, cached for 30 minutes.
 *
 * Yahoo's search endpoint is asked by ticker first. It has little under
 * tickers outside the US ("INFY.NS"), so it's then asked by the ticker without
 * its exchange suffix and by the company's name. For a stock listed outside the
 * US, every search keeps only the articles tagged with this listing: Yahoo's
 * search matches text, so "TCS.NS" finds TransConnect Services (TCS), "TCS"
 * finds Tecsys, whose US ticker is TCS, and "RELIANCE" finds Reliance Steel.
 *
 * Yahoo has almost no news about most Indian companies, and what it has is
 * mostly press releases, so an Indian stock also gets Google News's India
 * edition, searched by the company's name; the two are shown newest first.
 */
import { cacheGet, cacheSet } from "../cache";
import { googleNews } from "./google-news";
import { normalizeSymbol, quoteEntry } from "./quotes";
import { INDEX_SYMBOLS, searchYahoo, toDate } from "./yahoo";

const NEWS_TTL = 1800;
/** How long news is kept when Google couldn't be asked, so the next visitor tries Google again soon. */
const RETRY_TTL = 300;
const MAX_ARTICLES = 10;
/** Exchanges that list the same companies: an article tagged with either listing is about this one. */
const SISTER_EXCHANGES: Record<string, string[]> = { NS: ["NS", "BO"], BO: ["NS", "BO"] };

export interface NewsArticle {
  title: string;
  url: string;
  source: string;
  publishedAt: string;
  thumbnail: string;
}

const COMPANY_SUFFIXES = new Set([
  "limited", "ltd", "ltd.", "inc", "inc.", "corporation", "corp", "corp.", "plc",
  "company", "co", "co.", "sa", "s.a.", "ag", "nv", "n.v.", "holdings",
]);

/** A ticker without its caret or exchange suffix: "RELIANCE.NS" and "RELIANCE.BO" are both "RELIANCE". */
export function tickerBase(ticker: string): string {
  return String(ticker ?? "").toUpperCase().replace(/^\^+/, "").split(".")[0];
}

/** The exchange suffix of a ticker, without its dot: "NS" for "TCS.NS", "" for a US ticker. */
export function exchangeOf(ticker: string): string {
  const parts = String(ticker ?? "").toUpperCase().split(".");
  return parts.length > 1 ? parts[parts.length - 1] : "";
}

/**
 * Whether an article tagged `related` is about `listing`. A US ticker takes any listing of the same
 * ticker. A ticker listed elsewhere takes only its own exchange (or its sister, NSE for BSE): the bare
 * "TCS" is Tecsys in the US, not Tata Consultancy Services ("TCS.NS").
 */
export function isAbout(related: string, listing: string): boolean {
  if (tickerBase(related) !== tickerBase(listing)) return false;
  const exchange = exchangeOf(listing);
  if (!exchange) return true;
  return (SISTER_EXCHANGES[exchange] ?? [exchange]).includes(exchangeOf(related));
}

/** Whether a ticker is listed in India (NSE or BSE), where Yahoo has the least news. */
export function isIndian(ticker: string): boolean {
  return exchangeOf(ticker) in SISTER_EXCHANGES;
}

/** The company's name as a search query ("Infosys Limited" -> "Infosys"); "" when it isn't known. */
export function companyQuery(name: string | null | undefined): string {
  const words = (name ?? "").replace(/,/g, " ").split(/\s+/).filter(Boolean);
  while (words.length && COMPANY_SUFFIXES.has(words[words.length - 1].toLowerCase())) words.pop();
  return words.join(" ");
}

/** "2023-11-14T22:13:20+00:00", the way Python's isoformat() writes a UTC time. */
function isoUtc(d: Date): string {
  return d.toISOString().replace(/\.\d{3}Z$/, "+00:00");
}

/** News from Yahoo's search endpoint. Throws when the request fails. With `about`, only articles tagged with that listing. */
async function searchNews(query: string, about = ""): Promise<NewsArticle[]> {
  const { news } = await searchYahoo(query, { quotesCount: 0, newsCount: MAX_ARTICLES });
  const articles: NewsArticle[] = [];
  for (const item of news.slice(0, MAX_ARTICLES)) {
    if (about && !(item.relatedTickers ?? []).some((t) => isAbout(t, about))) continue;
    if (!item.title || !item.link) continue;
    const published = toDate(item.providerPublishTime);
    articles.push({
      title: item.title,
      url: item.link,
      source: item.publisher ?? "",
      publishedAt: published ? isoUtc(published) : "",
      thumbnail: item.thumbnail?.resolutions?.[0]?.url ?? "",
    });
  }
  return articles;
}

/** Yahoo's articles followed by Google's, without repeats (by headline), newest first. */
function combine(yahoo: NewsArticle[], google: NewsArticle[]): NewsArticle[] {
  const seen = new Set<string>();
  const unique = [...yahoo, ...google].filter((a) => {
    const headline = a.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (seen.has(headline)) return false;
    seen.add(headline);
    return true;
  });
  return unique.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)).slice(0, MAX_ARTICLES);
}

/** Articles for `symbol`: an empty list when there are none; null when every request failed. */
export async function getNews(symbol: string): Promise<NewsArticle[] | null> {
  const s = normalizeSymbol(symbol);
  // v2: entries cached before the listing check could hold another company's news (Tecsys for TCS.NS).
  const key = `stocks:news:v2:${s}`;
  const hit = await cacheGet<NewsArticle[]>(key);
  if (hit !== null) return hit;

  const entry = INDEX_SYMBOLS[s] ? null : await quoteEntry(s);
  const yahooSymbol = INDEX_SYMBOLS[s] ?? entry?.yahoo ?? s;
  const base = tickerBase(yahooSymbol);
  // A US ticker's own search is about it; anywhere else, only tagged articles are.
  const sources: Array<() => Promise<NewsArticle[]>> = [() => searchNews(yahooSymbol, exchangeOf(yahooSymbol) ? yahooSymbol : "")];
  const company = companyQuery(entry?.company);
  for (const query of new Set([base, company])) {
    if (query && query !== yahooSymbol) sources.push(() => searchNews(query, yahooSymbol));
  }

  let answered = false;
  let articles: NewsArticle[] | null = null;
  for (const source of sources) {
    try {
      const found = await source();
      answered = true;
      if (found.length) {
        articles = found;
        break;
      }
    } catch (err) {
      console.warn(`[market] Yahoo news failed for ${s}:`, err instanceof Error ? err.message.slice(0, 200) : err);
    }
  }

  let ttl = NEWS_TTL;
  if (isIndian(yahooSymbol)) {
    try {
      articles = combine(articles ?? [], await googleNews(company || base));
      answered = true;
    } catch (err) {
      ttl = RETRY_TTL;
      console.warn(`[market] Google News failed for ${s}:`, err instanceof Error ? err.message.slice(0, 200) : err);
    }
  }

  articles ??= answered ? [] : null;
  if (articles !== null) await cacheSet(key, articles, ttl);
  return articles;
}
