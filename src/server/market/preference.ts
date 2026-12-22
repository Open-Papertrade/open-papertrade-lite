/**
 * Which market (US or IN) a market-data request is about: the `market` query
 * parameter, else the signed-in user's setting, else the US. Market data is
 * public, so a visitor gets the US.
 */
import { eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { getSessionUser } from "../auth/session";
import { getDb } from "../db";
import { userSettings } from "../db/schema";

export async function preferredMarket(req: NextRequest): Promise<string> {
  const param = (req.nextUrl.searchParams.get("market") ?? "").toUpperCase();
  if (param) return param;
  const user = await getSessionUser(req);
  if (user) {
    const db = await getDb();
    const [row] = await db
      .select({ market: userSettings.market })
      .from(userSettings)
      .where(eq(userSettings.userId, user.id))
      .limit(1);
    if (row?.market) return row.market;
  }
  return "US";
}

/** A route's symbol parameter, decoded once ("BRK%2DB" -> "BRK-B") and trimmed. */
export function symbolParam(raw: string): string {
  let value = raw ?? "";
  try {
    if (value.includes("%")) value = decodeURIComponent(value);
  } catch {
    // keep it as given
  }
  return value.trim();
}
