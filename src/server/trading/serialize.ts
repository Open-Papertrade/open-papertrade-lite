/** JSON shapes for trades, holdings and limit orders, as the Django models' to_dict(). */
import type { HoldingRow, LimitOrderRow, TradeRow } from "../db/schema";

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

export function tradeToDict(t: TradeRow) {
  return {
    id: t.id,
    symbol: t.symbol,
    name: t.name,
    type: t.tradeType,
    shares: Number(t.shares),
    price: Number(t.price),
    total: Number(t.total),
    currency: t.currency,
    settledAmount: t.settledAmount === null ? null : Number(t.settledAmount),
    settledCurrency: t.settledCurrency || null,
    executedAt: t.executedAt.toISOString(),
  };
}

export function holdingToDict(h: HoldingRow) {
  return {
    symbol: h.symbol,
    name: h.name,
    shares: Number(h.shares),
    avgCost: Number(h.avgCost),
    currency: h.currency,
  };
}

export function limitOrderToDict(o: LimitOrderRow) {
  return {
    id: o.id,
    type: o.tradeType,
    orderType: "LIMIT",
    symbol: o.symbol,
    name: o.name,
    shares: Number(o.shares),
    price: Number(o.limitPrice),
    currency: o.currency,
    reservedAmount: o.reservedAmount === null ? null : Number(o.reservedAmount),
    status: o.status,
    createdAt: o.createdAt.toISOString(),
    filledAt: iso(o.filledAt),
    expiresAt: iso(o.expiresAt),
  };
}

/** XP and achievements are not part of the lite app; responses that carried them keep fixed values. */
export const NO_REWARDS = { xp: 0, level: 1, rank: "Retail Trader", newAchievements: [] as never[] };
