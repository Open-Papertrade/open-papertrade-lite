/**
 * News about an Indian company from Google News (its India edition's RSS search), for the stocks
 * Yahoo has little news about. Free and keyless; its articles carry no pictures, and their links go
 * through news.google.com, which forwards to the publisher.
 */
import type { NewsArticle } from "./news";

const FEED = "https://news.google.com/rss/search";
const TIMEOUT_MS = 8000;
const MAX_ARTICLES = 10;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** The text of an RSS field: CDATA unwrapped, entities decoded, whitespace collapsed. */
function text(raw: string | undefined): string {
  if (!raw) return "";
  const unwrapped = raw.replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, "$1");
  return unwrapped
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
      if (name[0] === "#") {
        const code = name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
      }
      return ENTITIES[name.toLowerCase()] ?? whole;
    })
    .replace(/\s+/g, " ")
    .trim();
}

function field(item: string, tag: string): string | undefined {
  return item.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i"))?.[1];
}

/** "2023-11-14T22:13:20+00:00", as the Yahoo articles have it. */
function isoUtc(d: Date): string {
  return d.toISOString().replace(/\.\d{3}Z$/, "+00:00");
}

/** The articles in a Google News RSS feed, newest first. Exported for the tests. */
export function parseFeed(xml: string): NewsArticle[] {
  const articles: NewsArticle[] = [];
  for (const [, item] of xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    const source = text(field(item, "source"));
    let title = text(field(item, "title"));
    // Google ends each headline with " - Publisher"; the publisher is shown on its own.
    if (source && title.endsWith(` - ${source}`)) title = title.slice(0, -(source.length + 3)).trim();
    const url = text(field(item, "link"));
    if (!title || !/^https?:\/\//.test(url)) continue;
    const published = new Date(text(field(item, "pubDate")));
    articles.push({
      title,
      url,
      source,
      publishedAt: Number.isNaN(published.getTime()) ? "" : isoUtc(published),
      thumbnail: "",
    });
  }
  return articles.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)).slice(0, MAX_ARTICLES);
}

/**
 * The last month's market news naming `company` ("HDFC Bank"), newest first. Throws when Google can't
 * be reached. "stock OR shares" keeps a short name on the company: "ITC" alone also finds GST's input
 * tax credit.
 */
export async function googleNews(company: string): Promise<NewsArticle[]> {
  const params = new URLSearchParams({ q: `"${company}" (stock OR shares) when:30d`, hl: "en-IN", gl: "IN", ceid: "IN:en" });
  const res = await fetch(`${FEED}?${params}`, {
    headers: { Accept: "application/rss+xml, application/xml;q=0.9", "User-Agent": "Mozilla/5.0 (compatible; OpenPapertradeLite)" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Google News answered ${res.status}`);
  return parseFeed(await res.text());
}
