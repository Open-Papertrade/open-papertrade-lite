import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { getDb } from "../db";
import { priceAlerts, userSettings, users, type User } from "../db/schema";
import { cacheSet } from "../cache";
import { makeUser, params, request, resetDb, signIn } from "./helpers";
import * as settingsRoute from "@/app/api/users/settings/route";
import * as themeRoute from "@/app/api/users/theme/route";
import * as marketRoute from "@/app/api/users/market/route";
import * as watchlistRoute from "@/app/api/users/watchlist/route";
import * as starRoute from "@/app/api/users/watchlist/[symbol]/star/route";
import * as alertsRoute from "@/app/api/users/alerts/route";

const ctx = { params: Promise.resolve({}) };

async function body<T = Record<string, unknown>>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

let user: User;
let cookie: string;

beforeEach(async () => {
  await resetDb();
  user = await makeUser();
  cookie = await signIn(user);
});

describe("settings", () => {
  const patch = (b: unknown) => settingsRoute.PATCH(request("/api/users/settings", { method: "PATCH", body: b, cookie }), ctx);

  it("needs a sign-in", async () => {
    expect((await settingsRoute.GET(request("/api/users/settings"), ctx)).status).toBe(401);
  });

  it("returns the defaults, creating the row when missing", async () => {
    const db = await getDb();
    await db.delete(userSettings).where(eq(userSettings.userId, user.id));
    const res = await settingsRoute.GET(request("/api/users/settings", { cookie }), ctx);
    expect(res.status).toBe(200);
    expect(await body(res)).toEqual({
      notifications: { priceAlerts: true, tradeConfirmations: true, weeklyReport: false, marketNews: true },
      preferences: { defaultOrderType: "MARKET", confirmTrades: true, showProfitLoss: true, compactMode: false },
      display: { theme: "DARK", currency: "USD", market: "US" },
    });
  });

  it("changes any subset of fields", async () => {
    const res = await patch({
      notifications: { weeklyReport: true, priceAlerts: false },
      preferences: { defaultOrderType: "LIMIT", compactMode: true },
      display: { theme: "LIGHT", market: "IN" },
    });
    expect(res.status).toBe(200);
    expect(await body(res)).toEqual({
      notifications: { priceAlerts: false, tradeConfirmations: true, weeklyReport: true, marketNews: true },
      preferences: { defaultOrderType: "LIMIT", confirmTrades: true, showProfitLoss: true, compactMode: true },
      display: { theme: "LIGHT", currency: "USD", market: "IN" },
    });
    const again = await body<{ preferences: { confirmTrades: boolean } }>(await patch({ preferences: { confirmTrades: false } }));
    expect(again.preferences.confirmTrades).toBe(false);
  });

  it("converts the cash when the currency changes", async () => {
    // Rates as if the ECB feed had answered: 80 rupees to the dollar.
    await cacheSet("fx:rates", { rates: { USD: 1, INR: 80 }, source: "frankfurter", asOf: null }, 3600);
    const res = await patch({ display: { currency: "INR", theme: "AUTO" } });
    expect(res.status).toBe(200);
    expect((await body<{ display: unknown }>(res)).display).toEqual({ theme: "AUTO", currency: "INR", market: "US" });
    const [row] = await (await getDb()).select().from(users).where(eq(users.id, user.id));
    // The $20,000 a new account starts with, at 80 rupees to the dollar.
    expect(row.buyingPower).toBe("1600000.00");

    const bad = await patch({ display: { currency: "XXX" } });
    expect(bad.status).toBe(400);
    expect((await body<{ error: string }>(bad)).error).toMatch(/^Invalid currency\. Valid options: USD, /);
  });

  it("refuses bad values and saves nothing", async () => {
    for (const [input, error] of [
      [{ notifications: { priceAlerts: "yes" } }, "priceAlerts must be true or false."],
      [{ preferences: { defaultOrderType: "STOP" } }, "Invalid default order type. Valid options: MARKET, LIMIT"],
      [{ display: { theme: "PURPLE" } }, "Invalid theme"],
      [{ display: { market: "UK" }, notifications: { weeklyReport: true } }, "Invalid market. Valid options: US, IN"],
      [{ display: "LIGHT" }, "display must be an object."],
    ] as const) {
      const res = await patch(input);
      expect(res.status).toBe(400);
      expect((await body(res)).error).toBe(error);
    }
    const db = await getDb();
    const [row] = await db.select().from(userSettings).where(eq(userSettings.userId, user.id));
    expect(row.notifyWeeklyReport).toBe(false);
  });
});

describe("theme and market", () => {
  it("sets the theme", async () => {
    const res = await themeRoute.POST(request("/api/users/theme", { body: { theme: "light" }, cookie }), ctx);
    expect(await body(res)).toEqual({ success: true, theme: "LIGHT" });
    const bad = await themeRoute.POST(request("/api/users/theme", { body: { theme: "neon" }, cookie }), ctx);
    expect(bad.status).toBe(400);
    expect((await body(bad)).error).toBe("Invalid theme");
    const settings = await body<{ display: { theme: string } }>(
      await settingsRoute.GET(request("/api/users/settings", { cookie }), ctx),
    );
    expect(settings.display.theme).toBe("LIGHT");
  });

  it("lists markets without a sign-in and sets the user's", async () => {
    const list = await body<{ markets: { code: string; defaultCurrency: string }[] }>(
      await marketRoute.GET(request("/api/users/market"), ctx),
    );
    expect(list.markets.map((m) => [m.code, m.defaultCurrency])).toEqual([["US", "USD"], ["IN", "INR"]]);

    const res = await marketRoute.POST(request("/api/users/market", { body: { market: "in" }, cookie }), ctx);
    expect(await body(res)).toEqual({
      success: true,
      market: "IN",
      marketInfo: { name: "India", exchanges: ["NSE", "BSE"], defaultCurrency: "INR" },
    });
    const bad = await marketRoute.POST(request("/api/users/market", { body: { market: "UK" }, cookie }), ctx);
    expect(bad.status).toBe(400);
    expect((await body(bad)).error).toBe("Invalid market. Valid options: US, IN");
    expect((await marketRoute.POST(request("/api/users/market", { body: { market: "US" } }), ctx)).status).toBe(401);
  });
});

describe("watchlist", () => {
  const add = (b: unknown, c = cookie) => watchlistRoute.POST(request("/api/users/watchlist", { body: b, cookie: c }), ctx);
  const list = async () =>
    body<{ symbol: string; name: string; starred: boolean; addedAt: string }[]>(
      await watchlistRoute.GET(request("/api/users/watchlist", { cookie }), ctx),
    );
  const star = (symbol: string) =>
    starRoute.POST(request(`/api/users/watchlist/${symbol}/star`, { method: "POST", cookie }), params({ symbol }));

  it("adds, lists, stars and removes symbols", async () => {
    const added = await add({ symbol: "aapl", name: "Apple Inc." });
    expect(added.status).toBe(201);
    expect(await body(added)).toEqual({ symbol: "AAPL", name: "Apple Inc.", starred: false, newAchievements: [] });
    expect(await body(await add({ symbol: "msft" }))).toMatchObject({ symbol: "MSFT", name: "MSFT" });

    const duplicate = await add({ symbol: "AAPL" });
    expect(duplicate.status).toBe(400);
    expect((await body(duplicate)).error).toBe("Already in watchlist");
    const missing = await add({});
    expect((await body(missing)).error).toBe("Symbol required");

    expect(await body(await star("aapl"))).toEqual({ starred: true });
    const items = await list();
    expect(items.map((i) => [i.symbol, i.starred])).toEqual([["AAPL", true], ["MSFT", false]]);
    expect(typeof items[0].addedAt).toBe("string");
    expect(await body(await star("AAPL"))).toEqual({ starred: false });
    const notThere = await star("TSLA");
    expect(notThere.status).toBe(404);
    expect((await body(notThere)).error).toBe("Not in watchlist");

    const removed = await watchlistRoute.DELETE(request("/api/users/watchlist?symbol=aapl", { method: "DELETE", cookie }), ctx);
    expect(await body(removed)).toEqual({ success: true });
    const again = await watchlistRoute.DELETE(request("/api/users/watchlist?symbol=AAPL", { method: "DELETE", cookie }), ctx);
    expect(again.status).toBe(404);
    expect((await list()).map((i) => i.symbol)).toEqual(["MSFT"]);
  });

  it("keeps each user's list separate", async () => {
    await add({ symbol: "AAPL" });
    const other = await makeUser();
    const otherCookie = await signIn(other);
    expect((await add({ symbol: "AAPL" }, otherCookie)).status).toBe(201);
    const theirs = await watchlistRoute.GET(request("/api/users/watchlist", { cookie: otherCookie }), ctx);
    expect((await body<unknown[]>(theirs)).length).toBe(1);
  });

  it("decodes encoded symbols in the path", async () => {
    await add({ symbol: "^GSPC" });
    const res = await starRoute.POST(
      request("/api/users/watchlist/%5EGSPC/star", { method: "POST", cookie }),
      params({ symbol: "%5EGSPC" }),
    );
    expect(await body(res)).toEqual({ starred: true });
  });
});

describe("price alerts", () => {
  type Alert = { id: string; symbol: string; condition: string; targetPrice: number; enabled: boolean; triggered: boolean; triggeredAt: string | null; triggeredPrice: number | null };
  const create = (b: unknown, c = cookie) => alertsRoute.POST(request("/api/users/alerts", { body: b, cookie: c }), ctx);
  const toggle = (id: string, b: unknown) =>
    alertsRoute.PATCH(request(`/api/users/alerts?id=${id}`, { method: "PATCH", body: b, cookie }), ctx);
  const remove = (id: string) => alertsRoute.DELETE(request(`/api/users/alerts?id=${id}`, { method: "DELETE", cookie }), ctx);

  it("creates and lists alerts", async () => {
    const res = await create({ symbol: "aapl", condition: "above", targetPrice: 160 });
    expect(res.status).toBe(201);
    const alert = await body<Alert>(res);
    expect(alert).toMatchObject({
      symbol: "AAPL", condition: "above", targetPrice: 160, enabled: true, triggered: false, triggeredAt: null, triggeredPrice: null,
    });
    await create({ symbol: "MSFT", condition: "below", targetPrice: "99.1234567" });
    const alerts = await body<Alert[]>(await alertsRoute.GET(request("/api/users/alerts", { cookie }), ctx));
    expect(alerts.map((a) => [a.symbol, a.targetPrice])).toEqual([["MSFT", 99.123457], ["AAPL", 160]]);
  });

  it("refuses invalid alerts and toggles", async () => {
    for (const input of [
      { symbol: "AAPL", condition: "above", targetPrice: "lots" },
      { symbol: "AAPL", condition: "sideways", targetPrice: 10 },
      { symbol: "AAPL", condition: "above", targetPrice: -5 },
      { symbol: "", condition: "above", targetPrice: 10 },
      { symbol: "AAPL", condition: "above", targetPrice: true },
    ]) {
      const res = await create(input);
      expect(res.status).toBe(400);
      expect((await body(res)).error).toBe("Invalid alert parameters");
    }
    const alert = await body<Alert>(await create({ symbol: "AAPL", condition: "above", targetPrice: 160 }));
    const junk = await toggle("junk", { enabled: false });
    expect(junk.status).toBe(404);
    expect((await body(junk)).error).toBe("Alert not found");
    const yes = await toggle(alert.id, { enabled: "yes" });
    expect(yes.status).toBe(400);
    expect((await body(yes)).error).toBe("enabled must be true or false");
    expect((await remove("junk")).status).toBe(404);
  });

  it("turning an alert back on re-arms it", async () => {
    const alert = await body<Alert>(await create({ symbol: "AAPL", condition: "above", targetPrice: 160 }));
    const db = await getDb();
    await db
      .update(priceAlerts)
      .set({ enabled: false, triggered: true, triggeredAt: new Date(), triggeredPrice: "161" })
      .where(eq(priceAlerts.id, alert.id));
    const listed = await body<Alert[]>(await alertsRoute.GET(request("/api/users/alerts", { cookie }), ctx));
    expect(listed[0]).toMatchObject({ triggered: true, triggeredPrice: 161 });

    const off = await body<Alert>(await toggle(alert.id, { enabled: false }));
    expect(off).toMatchObject({ enabled: false, triggered: true });
    const on = await toggle(alert.id, { enabled: true });
    expect(on.status).toBe(200);
    expect(await body(on)).toMatchObject({ enabled: true, triggered: false, triggeredAt: null, triggeredPrice: null });
  });

  it("deletes only the user's own alerts", async () => {
    const alert = await body<Alert>(await create({ symbol: "AAPL", condition: "above", targetPrice: 160 }));
    const other = await makeUser();
    const otherCookie = await signIn(other);
    const theirs = await alertsRoute.DELETE(
      request(`/api/users/alerts?id=${alert.id}`, { method: "DELETE", cookie: otherCookie }),
      ctx,
    );
    expect(theirs.status).toBe(404);
    expect(await body(await remove(alert.id))).toEqual({ success: true });
    expect(await body(await alertsRoute.GET(request("/api/users/alerts", { cookie }), ctx))).toEqual([]);
  });
});
