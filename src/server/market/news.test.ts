// News from Yahoo's search endpoint. Yahoo is faked.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("yahoo-finance2", () => import("./fake-yahoo"));

import { GET as newsGET } from "@/app/api/stocks/news/[symbol]/route";
import { clearMemoryCache } from "../cache";
import { params, request, resetDb } from "../test/helpers";
import { answerSearch, listQuotes, resetYahoo } from "./fake-yahoo";
import { getNews } from "./news";
import type { YahooNewsItem } from "./yahoo";

const ARTICLE: YahooNewsItem = {
  title: "Reliance posts results",
  link: "https://example.com/a",
  publisher: "Example Wire",
  providerPublishTime: 1700000000,
  thumbnail: { resolutions: [{ url: "https://example.com/t.jpg" }] },
};

beforeEach(async () => {
  await resetDb();
  resetYahoo();
  listQuotes({});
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
    const asked = answerSearch({ Infosys: { news: [{ ...ARTICLE, relatedTickers: ["INFY"] }] } });
    const articles = await getNews("INFY.NS");
    expect(asked).toEqual(["INFY.NS", "INFY", "Infosys"]);
    expect(articles?.length).toBe(1);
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
