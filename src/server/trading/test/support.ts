/**
 * Shared set-up for the trading tests. Each test file mocks the market and
 * email services itself (vi.mock is per file):
 *
 *   vi.mock("@/server/market/service", () => import("./fake-market"));
 *   vi.mock("@/server/email", () => import("./fake-email"));
 */
import { and, eq } from "drizzle-orm";
import { vi } from "vitest";
import { cacheSet } from "../../cache";
import { getDb } from "../../db";
import { holdings, limitOrders, users, userSettings, type LimitOrderRow } from "../../db/schema";
import { makeUser, params, request, signIn } from "../../test/helpers";
import { POST as executeTrade } from "@/app/api/users/trades/execute/route";
import { POST as placeOrder } from "@/app/api/users/orders/route";
import { DELETE as cancelOrder } from "@/app/api/users/orders/[id]/cancel/route";
import { POST as fillOrder } from "@/app/api/users/orders/[id]/fill/route";
import { POST as switchCurrency } from "@/app/api/users/currency/route";

/** Tests never reach the network: a stray fetch fails at once. */
export function blockNetwork(): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("network is off in tests");
    }),
  );
}

/** The fixed rates the currency tests use: 80 rupees or 0.8 euros to the dollar. */
export const TEST_RATES = { USD: 1.0, INR: 80.0, EUR: 0.8 };

/** Puts rates in the cache as if a source had answered: a trusted one, or only the built-in table. */
export async function setRates(rates: Record<string, number> = TEST_RATES, trusted = true): Promise<void> {
  await cacheSet("fx:rates", { rates, source: trusted ? "frankfurter" : "hardcoded", asOf: null }, 3600);
}

export interface Person {
  id: string;
  cookie: string;
}

/** A signed-in account with `cash` in `currency`, on `market`. */
export async function person(username: string, cash = 100000, currency = "USD", market = "US"): Promise<Person> {
  const user = await makeUser(
    { username, name: username, email: `${username}@example.com`, buyingPower: String(cash), initialBalance: String(cash) },
    { currency, market },
  );
  return { id: user.id, cookie: await signIn(user) };
}

export async function cash(p: Person): Promise<string> {
  const db = await getDb();
  const [row] = await db.select({ v: users.buyingPower }).from(users).where(eq(users.id, p.id));
  return row.v;
}

export async function held(p: Person, symbol: string): Promise<number> {
  const db = await getDb();
  const [row] = await db
    .select({ v: holdings.shares })
    .from(holdings)
    .where(and(eq(holdings.userId, p.id), eq(holdings.symbol, symbol)));
  return row ? Number(row.v) : 0;
}

export async function orderRow(id: string): Promise<LimitOrderRow> {
  const db = await getDb();
  const [row] = await db.select().from(limitOrders).where(eq(limitOrders.id, id));
  return row;
}

export async function settingsCurrency(p: Person): Promise<string> {
  const db = await getDb();
  const [row] = await db.select({ c: userSettings.currency }).from(userSettings).where(eq(userSettings.userId, p.id));
  return row.c;
}

export interface Reply {
  status: number;
  // The JSON as the pages read it; tests index into it freely.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
}

async function reply(res: Response): Promise<Reply> {
  return { status: res.status, body: await res.json() };
}

export async function marketOrder(
  p: Person,
  side: string,
  symbol: string,
  shares: unknown,
  extra: Record<string, unknown> = {},
): Promise<Reply> {
  const body = { symbol, type: side, shares, ...extra };
  return reply(await executeTrade(request("/api/users/trades/execute", { cookie: p.cookie, body }), params({})));
}

export async function limit(p: Person, side: string, symbol: string, shares: unknown, limitPrice: unknown): Promise<Reply> {
  const body = { symbol, type: side, shares, limitPrice };
  return reply(await placeOrder(request("/api/users/orders", { cookie: p.cookie, body }), params({})));
}

export async function cancel(p: Person, id: string): Promise<Reply> {
  return reply(
    await cancelOrder(request(`/api/users/orders/${id}/cancel`, { cookie: p.cookie, method: "DELETE" }), params({ id })),
  );
}

export async function fill(p: Person, id: string, body: Record<string, unknown> = {}): Promise<Reply> {
  return reply(await fillOrder(request(`/api/users/orders/${id}/fill`, { cookie: p.cookie, body }), params({ id })));
}

export async function switchTo(p: Person, currency: string): Promise<Reply> {
  return reply(await switchCurrency(request("/api/users/currency", { cookie: p.cookie, body: { currency } }), params({})));
}

/** A GET route called as the person. */
export async function get(
  p: Person | null,
  handler: (req: ReturnType<typeof request>, ctx: ReturnType<typeof params>) => Promise<Response>,
  path: string,
): Promise<Reply> {
  return reply(await handler(request(path, { cookie: p?.cookie }), params({})));
}
