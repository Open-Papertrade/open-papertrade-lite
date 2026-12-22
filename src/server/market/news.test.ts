// News from Yahoo's search endpoint, and Google News for Indian stocks. Both are faked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("yahoo-finance2", () => import("./fake-yahoo"));

import { GET as newsGET } from "@/app/api/stocks/news/[symbol]/route";
import { clearMemoryCache } from "../cache";
import { params, request, resetDb } from "../test/helpers";
import { answerSearch, listQuotes, resetYahoo } from "./fake-yahoo";
import { parseFeed } from "./google-news";
import { getNews, isAbout } from "./news";
import type { YahooNewsItem } from "./yahoo";

const ARTICLE: YahooNewsItem = {
  title: "Reliance posts results",
  link: "https://example.com/a",
  publisher: "Example Wire",
  providerPublishTime: 1700000000,
  thumbnail: { resolutions: [{ url: "https://example.com/t.jpg" }] },
};

/** One Google News RSS item. */
function rssItem(title: string, source: string, date: string, link = `https://news.google.com/rss/articles/${encodeURIComponent(title)}`) {
  return `<item><title>${title} - ${source}</title><link>${link}</link><pubDate>${date}</pubDate><source url="https://example.com">${source}</source></item>`;
}
function feed(...items: string[]) {
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Google News</title>${items.join("")}</channel></rss>`;
}

/** Answers Google News searches from `byCompany` (the quoted name -> a feed, or an Error). Returns the names asked. */
function answerGoogle(byCompany: Record<string, string | Error>): string[] {
  const asked: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string | URL) => {
    const u = new URL(String(url));
    expect(u.origin + u.pathname).toBe("https://news.google.com/rss/search");
    expect(u.searchParams.get("ceid")).toBe("IN:en");
    const company = /^"(.*)" \(stock OR shares\) when:30d$/.exec(u.searchParams.get("q") ?? "")?.[1] ?? "";
    asked.push(company);
    const answer = byCompany[company] ?? feed();
    if (answer instanceof Error) throw answer;
    return new Response(answer, { status: 200, headers: { "Content-Type": "application/rss+xml" } });
  }));
  return asked;
}

beforeEach(async () => {
  await resetDb();
  resetYahoo();
  listQuotes({});
  answerGoogle({});
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("news", () => {
  it("comes from the search endpoint", async () => {
    listQuotes({ AMD: { longName: "Advanced Micro Devices, Inc." } });
    const asked = answerSearch({ AMD: { news: [ARTICLE] } });
    expect(await getNews("AMD")).toEqual([{
      title: "Reliance posts results", url: "https://example.com/a", source: "Example Wire",
      publishedAt: "2023-11-14T22:13:20+00:00", thumbnail: "https://example.com/t.jpg",
    }]);
    expect(asked).toEqual(["AMD"]);
  });

  it("keeps only the articles about this ticker from a wider search", async () => {
    const aboutReliance = { ...ARTICLE, relatedTickers: ["RELIANCE.BO", "TCS.NS"] };
    const aboutRelianceSteel = { ...ARTICLE, title: "Steel mills", relatedTickers: ["RS", "NUE"] };
    const asked = answerSearch({ RELIANCE: { news: [aboutRelianceSteel, aboutReliance, ARTICLE] } });
    const articles = await getNews("RELIANCE.NS");
    expect(asked).toEqual(["RELIANCE.NS", "RELIANCE"]);
    expect(articles?.map((a) => a.title)).toEqual(["Reliance posts results"]);
  });

  it("searches the company's name when the ticker finds nothing", async () => {
    listQuotes({ "INFY.NS": { longName: "Infosys Limited" } });
    const asked = answerSearch({ Infosys: { news: [{ ...ARTICLE, relatedTickers: ["INFY.NS"] }] } });
    const articles = await getNews("INFY.NS");
    expect(asked).toEqual(["INFY.NS", "INFY", "Infosys"]);
    expect(articles?.length).toBe(1);
  });

  it("never takes a US company's news for an Indian one with the same ticker", async () => {
    listQuotes({ "TCS.NS": { longName: "Tata Consultancy Services Limited" } });
    const tecsys = { ...ARTICLE, title: "What Tecsys (TCS) said on its earnings call", relatedTickers: ["TCS"] };
    const tata = { ...ARTICLE, title: "Indian IT stocks gain", relatedTickers: ["INFY", "TCS.BO"] };
    const transConnect = { ...ARTICLE, title: "TransConnect Services (TCS) wins an award" }; // matched on text, untagged
    answerSearch({ "TCS.NS": { news: [transConnect, tecsys] }, TCS: { news: [tecsys, tata] } });
    expect((await getNews("TCS.NS"))?.map((a) => a.title)).toEqual(["Indian IT stocks gain"]);

    expect(isAbout("TCS", "TCS.NS")).toBe(false);
    expect(isAbout("TCS.BO", "TCS.NS")).toBe(true);
    expect(isAbout("TCS.L", "TCS.NS")).toBe(false);
    expect(isAbout("AAPL.MX", "AAPL")).toBe(true); // a US ticker takes any listing of itself
  });

  it("adds Google News to an Indian stock's news, newest first and without repeats", async () => {
    listQuotes({ "HDFCBANK.NS": { longName: "HDFC Bank Limited" } });
    answerSearch({ HDFCBANK: { news: [{ ...ARTICLE, title: "HDFC Bank raises rates", relatedTickers: ["HDFCBANK.NS"] }] } });
    const asked = answerGoogle({
      "HDFC Bank": feed(
        rssItem("HDFC Bank names a new group head", "Mint", "Mon, 21 Dec 2026 09:30:00 GMT"),
        rssItem("HDFC Bank raises rates", "The Hindu", "Sun, 20 Dec 2026 08:00:00 GMT"),
        rssItem("HDFC Bank Q3 preview", "Moneycontrol", "Tue, 22 Dec 2026 06:15:00 GMT"),
      ),
    });
    const articles = await getNews("HDFCBANK.NS");
    expect(asked).toEqual(["HDFC Bank"]);
    expect(articles?.map((a) => [a.title, a.source])).toEqual([
      ["HDFC Bank Q3 preview", "Moneycontrol"],
      ["HDFC Bank names a new group head", "Mint"],
      ["HDFC Bank raises rates", "Example Wire"], // Yahoo's copy; Google's repeat is dropped
    ]);
    expect(articles?.[0]).toMatchObject({ publishedAt: "2026-12-22T06:15:00+00:00", thumbnail: "" });
  });

  it("asks Google only about Indian stocks, even when Yahoo has plenty", async () => {
    const asked = answerGoogle({});
    answerSearch({});
    await getNews("AMD");
    await getNews("SHEL.L");
    expect(asked).toEqual([]);

    listQuotes({ "SBIN.NS": { longName: "State Bank of India" } });
    const plenty = Array.from({ length: 10 }, (_, i) => ({ ...ARTICLE, title: `Story ${i}`, relatedTickers: ["SBIN.NS"] }));
    answerSearch({ "SBIN.NS": { news: plenty } });
    expect(await getNews("SBIN.NS")).toHaveLength(10);
    expect(asked).toEqual(["State Bank of India"]);
  });

  it("uses Google News when Yahoo is down, and is null only when both are", async () => {
    listQuotes({ "ITC.NS": { longName: "ITC Limited" }, "WIPRO.NS": { longName: "Wipro Limited" } });
    const down = new Error("down");
    answerSearch({ "ITC.NS": down, ITC: down, "WIPRO.NS": down, WIPRO: down, Wipro: down });
    answerGoogle({ ITC: feed(rssItem("ITC demerger update", "Mint", "Mon, 21 Dec 2026 09:30:00 GMT")), Wipro: new Error("offline") });
    expect((await getNews("ITC.NS"))?.map((a) => a.title)).toEqual(["ITC demerger update"]);
    expect(await getNews("WIPRO.NS")).toBeNull();
  });

  it("asks Google again after 5 minutes, not 30, when it couldn't be reached", async () => {
    listQuotes({ "ITC.NS": { longName: "ITC Limited" } });
    answerSearch({});
    const offline = answerGoogle({ ITC: new Error("429") });
    expect(await getNews("ITC.NS")).toEqual([]);
    expect(offline).toEqual(["ITC"]);

    const start = Date.now();
    const clock = vi.spyOn(Date, "now");
    const back = answerGoogle({ ITC: feed(rssItem("ITC demerger update", "Mint", "Mon, 21 Dec 2026 09:30:00 GMT")) });
    clock.mockReturnValue(start + 4 * 60_000);
    expect(await getNews("ITC.NS")).toEqual([]); // still cached
    clock.mockReturnValue(start + 6 * 60_000);
    expect((await getNews("ITC.NS"))?.map((a) => a.title)).toEqual(["ITC demerger update"]);
    expect(back).toEqual(["ITC"]);
    clock.mockRestore();
  });

  it("asks for an index by its Yahoo ticker", async () => {
    const asked = answerSearch({ "^BSESN": { news: [ARTICLE] } });
    await getNews("BSESN");
    expect(asked).toEqual(["^BSESN"]);
  });

  it("is an empty list when there is none, and null when every request failed", async () => {
    const down = new Error("*** YAHOO! FINANCE IS CURRENTLY DOWN! ***");
    answerSearch({});
    expect(await getNews("AMD")).toEqual([]);
    answerSearch({ AMD: down });
    expect(await getNews("NVDA.X")).toEqual([]); // nothing failed for NVDA.X: answered, nothing found
    answerSearch({ "TSLA.X": down, TSLA: down });
    expect(await getNews("TSLA.X")).toBeNull();
  });

  it("drops articles without a title or link", async () => {
    answerSearch({ AMD: { news: [{ title: "No link" }, { ...ARTICLE, providerPublishTime: "soon" }] } });
    expect((await getNews("AMD"))?.map((a) => a.publishedAt)).toEqual([""]);
  });
});

describe("Google News feed", () => {
  it("reads titles, links, sources and dates, and skips broken items", () => {
    const xml = feed(
      "<item><title><![CDATA[Tata &amp; Sons&#39; plan - Business Standard]]></title><link>https://news.google.com/rss/articles/a</link>" +
        "<pubDate>Mon, 21 Dec 2026 09:30:00 GMT</pubDate><source url=\"https://www.business-standard.com\">Business Standard</source></item>",
      "<item><title>No link here - Mint</title><pubDate>Mon, 21 Dec 2026 10:00:00 GMT</pubDate><source url=\"x\">Mint</source></item>",
      "<item><title>Undated - Reuters</title><link>https://news.google.com/rss/articles/b</link><source url=\"x\">Reuters</source></item>",
    );
    expect(parseFeed(xml)).toEqual([
      { title: "Tata & Sons' plan", url: "https://news.google.com/rss/articles/a", source: "Business Standard", publishedAt: "2026-12-21T09:30:00+00:00", thumbnail: "" },
      { title: "Undated", url: "https://news.google.com/rss/articles/b", source: "Reuters", publishedAt: "", thumbnail: "" },
    ]);
  });
});

describe("GET /api/stocks/news/{symbol}", () => {
  it("answers the articles, cached, or a 404 when Yahoo can't be reached", async () => {
    answerSearch({ AMD: { news: [ARTICLE] } });
    const res = await newsGET(request("/api/stocks/news/amd"), params({ symbol: "amd" }));
    const body = await res.json();
    expect(body).toMatchObject({ symbol: "AMD", count: 1 });
    expect(body.articles[0].title).toBe("Reliance posts results");

    clearMemoryCache();
    answerSearch({});
    expect((await (await newsGET(request("/api/stocks/news/AMD"), params({ symbol: "AMD" }))).json()).count).toBe(1);

    answerSearch({ "GONE.X": new Error("down"), GONE: new Error("down") });
    const failed = await newsGET(request("/api/stocks/news/gone.x"), params({ symbol: "gone.x" }));
    expect(failed.status).toBe(404);
    expect(await failed.json()).toEqual({ error: "Could not fetch news for gone.x", success: false });
  });
});
