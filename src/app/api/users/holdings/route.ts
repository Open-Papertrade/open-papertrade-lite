/** GET /api/users/holdings: the account's holdings (Django's HoldingsView). */
import { asc, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getDb } from "@/server/db";
import { holdings } from "@/server/db/schema";
import { handle, json } from "@/server/http";
import { requireUser } from "@/server/auth/session";
import { syncLimitOrders } from "@/server/trading/limit-check";
import { holdingToDict } from "@/server/trading/serialize";

export const GET = handle(async (req: NextRequest) => {
  const user = await requireUser(req);
  await syncLimitOrders(user.id);
  const db = await getDb();
  const rows = await db.select().from(holdings).where(eq(holdings.userId, user.id)).orderBy(asc(holdings.symbol));
  return json(rows.map(holdingToDict));
});
