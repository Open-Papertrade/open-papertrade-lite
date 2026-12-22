/** GET /api/users/stats: trading statistics, with totals in the account's currency (Django's UserStatsView). */
import { and, count, eq, gt } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getDb } from "@/server/db";
import { holdings, trades } from "@/server/db/schema";
import { handle, json } from "@/server/http";
import { requireUser } from "@/server/auth/session";
import { pyRound } from "@/server/trading/decimal";
import { loadFx } from "@/server/trading/fx";
import { needsRates, tradeStats } from "@/server/trading/stats";
import { valueAccount } from "@/server/trading/valuation";

// XP and ranks are not part of the lite app: everyone stays at the first rank.
const RANK = { level: 1, rank: "Retail Trader", xp: 0, nextRank: null };

export const GET = handle(async (req: NextRequest) => {
  const user = await requireUser(req);
  const db = await getDb();
  // Only the cost basis is read, and it needs no prices.
  const valuation = await valueAccount(user, { quotes: new Map() });
  const list = await db.select().from(trades).where(eq(trades.userId, user.id));
  const stats = tradeStats(list, needsRates(list) ? await loadFx() : null);
  const [{ held }] = await db
    .select({ held: count() })
    .from(holdings)
    .where(and(eq(holdings.userId, user.id), gt(holdings.shares, "0")));

  return json({
    totalTrades: stats.totalTrades,
    totalInvested: pyRound(valuation.costBasis.toNumber(), 2),
    buyingPower: Number(user.buyingPower),
    initialBalance: Number(user.initialBalance),
    holdingsCount: held,
    winRate: stats.winRate, // null before the first sell
    closedTrades: stats.closedTrades,
    memberSince: user.createdAt.toISOString(),
    rank: RANK,
  });
});
