/**
 * JSON shapes shared by several routes. They match the Django backend's
 * `to_dict()` output, so the pages read them unchanged. Fields for features
 * the lite app leaves out (avatars, plans, 2FA, XP) keep fixed values.
 */
import { eq } from "drizzle-orm";
import type { Queryable } from "./db";
import { userSettings, type User, type UserSettings } from "./db/schema";

export function initials(name: string): string {
  const parts = name.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return name ? name.slice(0, 2).toUpperCase() : "??";
}

export function userToDict(user: User) {
  return {
    id: user.id,
    name: user.name,
    username: user.username,
    email: user.email,
    initials: initials(user.name),
    avatarUrl: null,
    buyingPower: Number(user.buyingPower),
    initialBalance: Number(user.initialBalance),
    plan: "FREE",
    passwordChangedAt: user.passwordChangedAt ? user.passwordChangedAt.toISOString() : null,
    is2faEnabled: false,
    xp: 0,
    rank: "Retail Trader",
    level: 1,
    isAdmin: false,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  };
}

export function settingsToDict(s: UserSettings) {
  return {
    notifications: {
      priceAlerts: s.notifyPriceAlerts,
      tradeConfirmations: s.notifyTradeConfirmations,
      weeklyReport: s.notifyWeeklyReport,
      marketNews: s.notifyMarketNews,
    },
    preferences: {
      defaultOrderType: s.defaultOrderType,
      confirmTrades: s.confirmTrades,
      showProfitLoss: s.showProfitLoss,
      compactMode: s.compactMode,
    },
    display: {
      theme: s.theme,
      currency: s.currency,
      market: s.market,
    },
  };
}

/** The user's settings row, created with defaults when missing (like Django's get_or_create). */
export async function getSettings(db: Queryable, userId: string): Promise<UserSettings> {
  const [row] = await db.select().from(userSettings).where(eq(userSettings.userId, userId)).limit(1);
  if (row) return row;
  const [created] = await db.insert(userSettings).values({ userId }).onConflictDoNothing().returning();
  if (created) return created;
  const [again] = await db.select().from(userSettings).where(eq(userSettings.userId, userId)).limit(1);
  return again;
}
