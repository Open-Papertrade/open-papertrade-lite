/**
 * Recent news for a symbol, from Yahoo's search endpoint, cached for 30 minutes.
 *
 * Yahoo is asked by ticker first. It has little under tickers outside the US
 * ("INFY.NS"), so it's then asked by the ticker without its exchange suffix
 * and by the company's name, keeping only the articles tagged with this
 * ticker: a search for "RELIANCE" also finds Reliance Steel.
 */
import { cacheGet, cacheSet } from "../cache";
import { normalizeSymbol, quoteEntry } from "./quotes";
import { INDEX_SYMBOLS, searchYahoo, toDate } from "./yahoo";

const NEWS_TTL = 1800;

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

/** News from Yahoo's search endpoint. Throws when the request fails. With `about`, only articles tagged with that ticker base. */
async function searchNews(query: string, about = ""): Promise<NewsArticle[]> {
  const { news } = await searchYahoo(query, { quotesCount: 0, newsCount: 10 });
  const articles: NewsArticle[] = [];
  for (const item of news.slice(0, 10)) {
    if (about && !(item.relatedTickers ?? []).some((t) => tickerBase(t) === about)) continue;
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

/** Articles for `symbol`: an empty list when there are none; null when every request failed. */
export async function getNews(symbol: string): Promise<NewsArticle[] | null> {
  const s = normalizeSymbol(symbol);
  const key = `stocks:news:${s}`;
  const hit = await cacheGet<NewsArticle[]>(key);
  if (hit !== null) return hit;

  const entry = INDEX_SYMBOLS[s] ? null : await quoteEntry(s);
  const yahooSymbol = INDEX_SYMBOLS[s] ?? entry?.yahoo ?? s;
  const base = tickerBase(yahooSymbol);
  const sources: Array<() => Promise<NewsArticle[]>> = [() => searchNews(yahooSymbol)];
  for (const query of new Set([base, companyQuery(entry?.company)])) {
    if (query && query !== yahooSymbol) sources.push(() => searchNews(query, base));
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
  articles ??= answered ? [] : null;
  if (articles !== null) await cacheSet(key, articles, NEWS_TTL);
  return articles;
}
