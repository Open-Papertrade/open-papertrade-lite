/**
 * Price alerts (Django's PriceAlertsView).
 *
 * GET     the user's alerts, newest first
 * POST    {symbol, condition: "above"|"below", targetPrice}
 * PATCH   ?id=<alert id> {enabled}: turn an alert on or off; turning it on re-arms a triggered one
 * DELETE  ?id=<alert id>
 */
import { and, desc, eq } from "drizzle-orm";
import { Decimal } from "decimal.js";
import { getDb } from "@/server/db";
import { priceAlerts, type PriceAlertRow } from "@/server/db/schema";
import { fail, handle, json, readBody } from "@/server/http";
import { requireUser } from "@/server/auth/session";

const MAX_PRICE = new Decimal(1_000_000_000);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function alertToDict(a: PriceAlertRow) {
  return {
    id: a.id,
    symbol: a.symbol,
    condition: a.condition,
    targetPrice: Number(a.targetPrice),
    enabled: a.enabled,
    triggered: a.triggered,
    triggeredAt: a.triggeredAt ? a.triggeredAt.toISOString() : null,
    triggeredPrice: a.triggeredPrice !== null ? Number(a.triggeredPrice) : null,
  };
}

/** A positive price rounded to 6 places, or null (Django's trading.parse_price). */
function parsePrice(value: unknown): string | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  let price: Decimal;
  try {
    price = new Decimal(typeof value === "string" ? value.trim() : value);
  } catch {
    return null;
  }
  if (!price.isFinite() || price.lte(0) || price.gt(MAX_PRICE)) return null;
  const rounded = price.toDecimalPlaces(6, Decimal.ROUND_HALF_UP);
  return rounded.gt(0) ? rounded.toFixed(6) : null;
}

/** The ?id= alert id, or null when it isn't a UUID (which matches no alert). */
function alertId(req: { nextUrl: URL }): string | null {
  const id = req.nextUrl.searchParams.get("id") ?? "";
  return UUID.test(id) ? id : null;
}

export const GET = handle(async (req) => {
  const user = await requireUser(req);
  const db = await getDb();
  const alerts = await db
    .select()
    .from(priceAlerts)
    .where(eq(priceAlerts.userId, user.id))
    .orderBy(desc(priceAlerts.createdAt));
  return json(alerts.map(alertToDict));
});

export const POST = handle(async (req) => {
  const user = await requireUser(req);
  const body = await readBody(req);
  const symbol = (body.symbol ? String(body.symbol) : "").trim().toUpperCase();
  const condition = "condition" in body ? body.condition : "above";
  const targetPrice = parsePrice(body.targetPrice);
  if (!symbol || symbol.length > 20 || (condition !== "above" && condition !== "below") || targetPrice === null) {
    throw fail(400, "Invalid alert parameters");
  }

  const db = await getDb();
  const [alert] = await db.insert(priceAlerts).values({ userId: user.id, symbol, condition, targetPrice }).returning();
  return json(alertToDict(alert), 201);
});

export const PATCH = handle(async (req) => {
  const user = await requireUser(req);
  const { enabled } = await readBody(req);
  if (typeof enabled !== "boolean") throw fail(400, "enabled must be true or false");
  const id = alertId(req);
  if (!id) throw fail(404, "Alert not found");

  const db = await getDb();
  const rearm = enabled ? { triggered: false, triggeredAt: null, triggeredPrice: null } : {};
  const [alert] = await db
    .update(priceAlerts)
    .set({ enabled, ...rearm })
    .where(and(eq(priceAlerts.userId, user.id), eq(priceAlerts.id, id)))
    .returning();
  if (!alert) throw fail(404, "Alert not found");
  return json(alertToDict(alert));
});

export const DELETE = handle(async (req) => {
  const user = await requireUser(req);
  const id = alertId(req);
  const db = await getDb();
  const deleted = id
    ? await db
        .delete(priceAlerts)
        .where(and(eq(priceAlerts.userId, user.id), eq(priceAlerts.id, id)))
        .returning({ id: priceAlerts.id })
    : [];
  if (!deleted.length) throw fail(404, "Alert not found");
  return json({ success: true });
});
