// Quotes: finding a symbol's listing, the quote endpoints' JSON, and the overview lists. Yahoo is faked.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("yahoo-finance2", () => import("./fake-yahoo"));

import { GET as cryptoGET } from "@/app/api/stocks/crypto/route";
import { GET as indicesGET } from "@/app/api/stocks/indices/route";
import { GET as indianIndicesGET } from "@/app/api/stocks/indian/indices/route";
import { GET as popularGET } from "@/app/api/stocks/popular/route";
import { GET as profileGET } from "@/app/api/stocks/profile/[symbol]/route";
import { GET as quoteGET } from "@/app/api/stocks/quote/[symbol]/route";
import { POST as quotesPOST } from "@/app/api/stocks/quotes/route";
import { GET as searchGET } from "@/app/api/stocks/search/route";
import { GET as statusGET } from "@/app/api/stocks/status/route";
import { clearMemoryCache } from "../cache";
import { makeUser, params, request, resetDb, signIn } from "../test/helpers";
import { answerSearch, listQuotes, resetYahoo, yf } from "./fake-yahoo";
import { yahooSymbolFor } from "./quotes";
import { getQuote, getQuotes, isIndexSymbol } from "./service";

beforeEach(async () => {
  await resetDb();
  resetYahoo();
});

const quote = (symbol: string, query = "") =>
  quoteGET(request(`/api/stocks/quote/${symbol}${query}`), params({ symbol }));

describe("finding a symbol's listing", () => {
  it("finds an index without its caret", async () => {
    // The app shows "^BSESN" as "BSESN", then asks for "BSESN".
    const asked = listQuotes({ "^BSESN": { currency: "INR" } });
    const result = await getQuote("BSESN");
    expect([result.quote?.symbol, result.quote?.assetType]).toEqual(["BSESN", "INDEX"]);
    expect(asked).toEqual([["^BSESN"]]);
    expect(await yahooSymbolFor("bsesn")).toBe("^BSESN");
  });

  it("tries an index nobody listed with a caret, last", async () => {
    const asked = listQuotes({ "^CNX100": {} });
    const result = await getQuote("CNX100");
    expect(result.quote?.assetType).toBe("INDEX");
    expect(asked[0]).toEqual(["CNX100"]); // stocks first
    expect(asked[1].at(-1)).toBe("^CNX100");
    clearMemoryCache();
    const calls = yf.quote.mock.calls.length;
    expect(await yahooSymbolFor("CNX100")).toBe("^CNX100"); // remembered for news and charts
    expect(yf.quote.mock.calls.length).toBe(calls);
  });

  it("still finds a stock on its exchange", async () => {
    listQuotes({ "SBIN.NS": { currency: "INR" } });
    const result = await getQuote("sbin");
    expect(result.quote?.symbol).toBe("SBIN.NS");
    expect(result.quote?.currency).toBe("INR");
    expect((await getQuote("NOPE")).success).toBe(false);
  });

  it("knows which symbols are indices", () => {
    for (const s of ["^GSPC", "BSESN", "nsei", "SENSEX", "NIFTY"]) expect(isIndexSymbol(s), s).toBe(true);
    // SPY is a fund: it can be bought.
    for (const s of ["SPY", "AAPL", "RELIANCE.NS", "BTC-USD", ""]) expect(isIndexSymbol(s), s).toBe(false);
  });

  it("returns indices and minor-unit prices as Yahoo gives them", async () => {
    listQuotes({
      "^GSPC": { marketState: "CLOSED", regularMarketPrice: 7337.15 },
      "VOD.L": { currency: "GBp", regularMarketPrice: 125.6, marketState: "POSTPOST" },
      "BTC-USD": { quoteType: "CRYPTOCURRENCY", currency: undefined },
    });
    const results = await getQuotes(["^gspc", "VOD.L", "BTC-USD"]);
    expect(results["^GSPC"].quote).toMatchObject({ symbol: "GSPC", assetType: "INDEX", marketState: "CLOSED", price: 7337.15 });
    expect(results["VOD.L"].quote).toMatchObject({ symbol: "VOD.L", currency: "GBp", price: 125.6, marketState: "POSTPOST" });
    expect(results["BTC-USD"].quote).toMatchObject({ assetType: "CRYPTOCURRENCY", currency: "USD" });
  });

  it("reports a failure instead of throwing when Yahoo is down", async () => {
    yf.quote.mockRejectedValue(new Error("*** YAHOO! FINANCE IS CURRENTLY DOWN! ***"));
    const result = await getQuote("AAPL");
    expect(result.success).toBe(false);
    expect(result.errors[0].errorType).toBe("no_data");
  });
});

describe("GET /api/stocks/quote/{symbol}", () => {
  it("answers in Django's shape and caches the quote", async () => {
    listQuotes({ AAPL: { shortName: "Apple Inc.", regularMarketPrice: 102, regularMarketPreviousClose: 100 } });
    const res = await quote("AAPL");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual(["cached", "data", "errors", "primaryUsed", "success"]);
    expect(Object.keys(body.data).sort()).toEqual(
      ["change", "changePercent", "currency", "high", "low", "name", "open", "previousClose", "price", "provider",
        "symbol", "timestamp", "type", "volume"].sort(),
    );
    expect(body).toMatchObject({
      success: true, primaryUsed: false, errors: [], cached: false,
      data: { symbol: "AAPL", price: 102, change: 2, changePercent: 2, previousClose: 100, high: 101, low: 97, open: 99,
        volume: 12345, name: "Apple Inc.", provider: "yahoo", currency: "USD", type: "EQUITY" },
    });
    expect(new Date(body.data.timestamp).getTime()).toBeGreaterThan(Date.now() - 60_000);

    clearMemoryCache();
    expect((await (await quote("aapl")).json()).cached).toBe(true);
    expect(yf.quote).toHaveBeenCalledTimes(1);
    expect((await (await quote("AAPL", "?skip_cache=true")).json()).cached).toBe(false);
    expect(yf.quote).toHaveBeenCalledTimes(2);
  });

  it("is a 404 with the errors for an unknown symbol", async () => {
    listQuotes({});
    const res = await quote("NOPE");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      data: null, success: false, primaryUsed: false, cached: false,
      errors: [{ provider: "yahoo", errorType: "no_data", message: "No data returned for NOPE" }],
    });
  });

  it("quotes the best match for a company name", async () => {
    listQuotes({ AAPL: { shortName: "Apple Inc." } });
    answerSearch({ "apple inc": { quotes: [{ symbol: "AAPL", quoteType: "EQUITY", shortname: "Apple Inc.", exchange: "NMS" }] } });
    const res = await quoteGET(request("/api/stocks/quote/apple%20inc"), params({ symbol: "apple%20inc" }));
    expect((await res.json()).data.symbol).toBe("AAPL");

    const none = await quoteGET(request("/api/stocks/quote/zzz%20qqq"), params({ symbol: "zzz qqq" }));
    expect(none.status).toBe(404);
    expect(await none.json()).toEqual({ error: "No stocks found matching 'zzz qqq'", success: false });
  });
});

describe("POST /api/stocks/quotes", () => {
  const post = async (body: unknown) => {
    const res = await quotesPOST(request("/api/stocks/quotes", { body }), params({}));
    return { status: res.status, body: await res.json() };
  };

  it("checks the request like Django's serializer", async () => {
    expect(await post({})).toEqual({ status: 400, body: { error: "Invalid request", details: { symbols: ["This field is required."] } } });
    expect((await post({ symbols: "AAPL" })).body.details).toEqual({ symbols: ['Expected a list of items but got type "str".'] });
    expect((await post({ symbols: Array(51).fill("A") })).body.details).toEqual({ symbols: ["Ensure this field has no more than 50 elements."] });
    expect((await post({ symbols: ["AAPL", "X".repeat(21)] })).body.details).toEqual({ symbols: { 1: ["Ensure this field has no more than 20 characters."] } });
    expect((await post({ symbols: ["AAPL"], skipCache: "maybe" })).body.details).toEqual({ skipCache: ["Must be a valid boolean."] });
  });

  it("answers nothing for blank symbols", async () => {
    expect(await post({ symbols: [" ", ""] })).toEqual({ status: 200, body: { quotes: {}, total: 0, successful: 0 } });
  });

  it("keys the quotes by upper-cased symbol and counts the ones found", async () => {
    listQuotes({ AAPL: {}, "RELIANCE.NS": { currency: "INR" } });
    const { status, body } = await post({ symbols: ["aapl", "RELIANCE.NS", "NOPE"], skipCache: false });
    expect(status).toBe(200);
    expect(Object.keys(body.quotes).sort()).toEqual(["AAPL", "NOPE", "RELIANCE.NS"]);
    expect(body.total).toBe(3);
    expect(body.successful).toBe(2);
    expect(body.quotes["RELIANCE.NS"].data.currency).toBe("INR");
    expect(body.quotes.NOPE.success).toBe(false);
  });
});

describe("overview lists", () => {
  it("shows crypto without -USD and indices under their names", async () => {
    listQuotes({ "BTC-USD": { quoteType: "CRYPTOCURRENCY" }, "ETH-USD": { quoteType: "CRYPTOCURRENCY" }, "^GSPC": {}, "^DJI": {} });
    const crypto = await (await cryptoGET(request("/api/stocks/crypto"), params({}))).json();
    expect(crypto).toMatchObject({ count: 2, market: "US" });
    expect(crypto.crypto.map((q: { symbol: string }) => q.symbol)).toEqual(["BTC", "ETH"]);

    const indices = await (await indicesGET(request("/api/stocks/indices"), params({}))).json();
    expect(indices.indices.map((q: { symbol: string; type: string }) => [q.symbol, q.type])).toEqual([["S&P 500", "INDEX"], ["DOW JONES", "INDEX"]]);
    expect(indices.market).toBe("US");
  });

  it("uses the signed-in user's market when none is asked for", async () => {
    listQuotes({ "RELIANCE.NS": { currency: "INR" }, "TCS.NS": { currency: "INR" }, "^NSEI": {}, AAPL: {} });
    const cookie = await signIn(await makeUser({}, { market: "IN" }));
    const popular = await (await popularGET(request("/api/stocks/popular", { cookie }), params({}))).json();
    expect(popular.market).toBe("IN");
    expect(popular.stocks.map((q: { symbol: string }) => q.symbol)).toEqual(["RELIANCE.NS", "TCS.NS"]);

    const us = await (await popularGET(request("/api/stocks/popular?market=us", { cookie }), params({}))).json();
    expect(us).toMatchObject({ market: "US", count: 1 });

    const indian = await (await indianIndicesGET(request("/api/stocks/indian/indices"), params({}))).json();
    expect(indian).toEqual({ indices: [expect.objectContaining({ symbol: "NIFTY" })], count: 1 });
  });

  it("reports the provider's status", async () => {
    listQuotes({ AAPL: {} });
    const body = await (await statusGET(request("/api/stocks/status"), params({}))).json();
    expect(body).toEqual({ provider: { name: "yahoo", available: true }, finnhubMarketStatus: { name: "finnhub", available: false }, cacheSeconds: 60 });
  });
});

describe("GET /api/stocks/search", () => {
  const appleResults = {
    quotes: [
      { symbol: "APLE", quoteType: "EQUITY", shortname: "Apple Hospitality REIT", exchange: "NYQ" },
      { symbol: "SAAPL=F", quoteType: "FUTURE", exchange: "CME" },
      { symbol: "AAPL", quoteType: "EQUITY", shortname: "Apple Inc.", exchange: "NMS", exchDisp: "NASDAQ" },
      { symbol: "AAPL.NS", quoteType: "EQUITY", shortname: "Apple (NSE)", exchange: "NSI" },
      { symbol: "APPLE-USD", quoteType: "CRYPTOCURRENCY", shortname: "Apple coin", exchange: "CCC" },
    ],
  };

  it("needs a query", async () => {
    const res = await searchGET(request("/api/stocks/search?q=%20"), params({}));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Query parameter 'q' is required" });
  });

  it("puts the exact ticker first and keeps to the market's exchanges", async () => {
    answerSearch({ aapl: appleResults });
    const us = await (await searchGET(request("/api/stocks/search?q=aapl"), params({}))).json();
    expect(us.market).toBe("US");
    expect(us.results.map((r: { symbol: string }) => r.symbol)).toEqual(["AAPL", "APLE", "APPLE-USD"]);
    expect(us.results[0]).toEqual({
      symbol: "AAPL", yahooSymbol: "AAPL", name: "Apple Inc.", type: "EQUITY", exchange: "NMS", exchangeDisplay: "NASDAQ", provider: "yahoo",
    });

    const india = await (await searchGET(request("/api/stocks/search?q=aapl&market=in"), params({}))).json();
    expect(india.results.map((r: { symbol: string }) => r.symbol)).toEqual(["AAPL.NS", "APPLE-USD"]);
    expect(india.count).toBe(2);
  });

  it("falls back to looking the query up as a ticker when the search fails", async () => {
    answerSearch({ tcs: new Error("search down") });
    listQuotes({ "TCS.NS": { shortName: "TATA CONSULTANCY", exchange: "NSI" } });
    const body = await (await searchGET(request("/api/stocks/search?q=tcs&market=IN"), params({}))).json();
    expect(body.results).toEqual([{
      symbol: "TCS.NS", yahooSymbol: "TCS.NS", name: "TATA CONSULTANCY", type: "EQUITY", exchange: "NSI", exchangeDisplay: "NSI", provider: "yahoo",
    }]);
  });
});

describe("GET /api/stocks/profile/{symbol}", () => {
  it("answers the company's profile, or a 404", async () => {
    listQuotes({ "SBIN.NS": { currency: "INR" } });
    yf.quoteSummary.mockResolvedValue({
      price: { shortName: "STATE BANK OF INDIA", exchange: "NSI", marketCap: 9.6e12 },
      assetProfile: { country: "India", industry: "Banks - Regional", sector: "Financial Services", website: "https://sbi.co.in", longBusinessSummary: "A bank." },
    });
    const res = await profileGET(request("/api/stocks/profile/SBIN"), params({ symbol: "SBIN" }));
    expect(await res.json()).toEqual({
      symbol: "SBIN.NS", name: "STATE BANK OF INDIA", country: "India", exchange: "NSI", industry: "Banks - Regional",
      sector: "Financial Services", weburl: "https://sbi.co.in", marketCap: 9.6e12, description: "A bank.",
    });
    expect(yf.quoteSummary.mock.calls[0][0]).toBe("SBIN.NS");

    const missing = await profileGET(request("/api/stocks/profile/nope"), params({ symbol: "nope" }));
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "Profile not found for nope" });
  });
});
