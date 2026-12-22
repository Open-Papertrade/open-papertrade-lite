/**
 * The lite app's database. Money columns are Postgres numerics, read and
 * written as strings: do the arithmetic with decimal.js, never with floats.
 *
 * After changing this file run `npm run db:generate` to write a migration.
 */
import { sql } from "drizzle-orm";
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

/** Cash and totals, in a currency's main unit (2 places). */
const money = (name: string) => numeric(name, { precision: 20, scale: 2 });
/** Share counts: crypto trades in fractions (8 places). */
const quantity = (name: string) => numeric(name, { precision: 20, scale: 8 });
/** Per-share prices (6 places). */
const price = (name: string) => numeric(name, { precision: 20, scale: 6 });
const at = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: varchar("name", { length: 100 }).notNull(),
  username: varchar("username", { length: 30 }).notNull().unique(),
  /** Stored lower-cased; compare lower-cased. */
  email: varchar("email", { length: 254 }).notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  isEmailVerified: boolean("is_email_verified").notNull().default(false),
  /** SHA-256 of the emailed token; the token itself is never stored. */
  emailVerificationTokenHash: text("email_verification_token_hash"),
  emailVerificationSentAt: at("email_verification_sent_at"),
  passwordResetTokenHash: text("password_reset_token_hash"),
  passwordResetSentAt: at("password_reset_sent_at"),
  passwordChangedAt: at("password_changed_at"),
  /** Cash, in the account's currency (user_settings.currency). */
  buyingPower: money("buying_power").notNull().default("20000.00"),
  /**
   * Money put in so far, in the account's currency: the starting cash, plus
   * transfers received from friends, less transfers sent.
   */
  initialBalance: money("initial_balance").notNull().default("20000.00"),
  lastResetAt: at("last_reset_at"),
  createdAt: at("created_at").notNull().defaultNow(),
  updatedAt: at("updated_at").notNull().defaultNow(),
});

export const userSettings = pgTable("user_settings", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  notifyPriceAlerts: boolean("notify_price_alerts").notNull().default(true),
  notifyTradeConfirmations: boolean("notify_trade_confirmations").notNull().default(true),
  notifyWeeklyReport: boolean("notify_weekly_report").notNull().default(false),
  notifyMarketNews: boolean("notify_market_news").notNull().default(true),
  defaultOrderType: varchar("default_order_type", { length: 10 }).notNull().default("MARKET"),
  confirmTrades: boolean("confirm_trades").notNull().default(true),
  showProfitLoss: boolean("show_profit_loss").notNull().default(true),
  compactMode: boolean("compact_mode").notNull().default(false),
  theme: varchar("theme", { length: 10 }).notNull().default("DARK"),
  /** The account's currency: cash and P/L are kept in it. */
  currency: varchar("currency", { length: 3 }).notNull().default("USD"),
  market: varchar("market", { length: 10 }).notNull().default("US"),
});

/** One row per signed-in browser. The cookie holds a random token; this holds its SHA-256. */
export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: at("created_at").notNull().defaultNow(),
    lastSeenAt: at("last_seen_at").notNull().defaultNow(),
    expiresAt: at("expires_at").notNull(),
    userAgent: varchar("user_agent", { length: 200 }).notNull().default(""),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

export const trades = pgTable(
  "trades",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    symbol: varchar("symbol", { length: 20 }).notNull(),
    name: varchar("name", { length: 200 }).notNull().default(""),
    tradeType: varchar("trade_type", { length: 4 }).notNull(),
    shares: quantity("shares").notNull(),
    /** Price and total are in the stock's currency (`currency`). */
    price: price("price").notNull(),
    total: money("total").notNull(),
    currency: varchar("currency", { length: 3 }).notNull().default("USD"),
    /** What the account's cash moved by, in `settledCurrency`. */
    settledAmount: money("settled_amount"),
    settledCurrency: varchar("settled_currency", { length: 3 }).notNull().default(""),
    executedAt: at("executed_at").notNull().defaultNow(),
  },
  (t) => [index("trades_user_time_idx").on(t.userId, t.executedAt)],
);

export const holdings = pgTable(
  "holdings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    symbol: varchar("symbol", { length: 20 }).notNull(),
    name: varchar("name", { length: 200 }).notNull().default(""),
    shares: quantity("shares").notNull(),
    /** Average cost per share, in `currency` (the stock's). */
    avgCost: price("avg_cost").notNull(),
    currency: varchar("currency", { length: 3 }).notNull().default("USD"),
  },
  (t) => [uniqueIndex("holdings_user_symbol_uq").on(t.userId, t.symbol)],
);

export const watchlist = pgTable(
  "watchlist",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    symbol: varchar("symbol", { length: 20 }).notNull(),
    name: varchar("name", { length: 200 }).notNull().default(""),
    starred: boolean("starred").notNull().default(false),
    addedAt: at("added_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("watchlist_user_symbol_uq").on(t.userId, t.symbol)],
);

export const priceAlerts = pgTable(
  "price_alerts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    symbol: varchar("symbol", { length: 20 }).notNull(),
    /** "above" or "below". */
    condition: varchar("condition", { length: 10 }).notNull(),
    targetPrice: price("target_price").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    triggered: boolean("triggered").notNull().default(false),
    triggeredAt: at("triggered_at"),
    triggeredPrice: price("triggered_price"),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("price_alerts_user_idx").on(t.userId)],
);

export const limitOrders = pgTable(
  "limit_orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    symbol: varchar("symbol", { length: 20 }).notNull(),
    name: varchar("name", { length: 200 }).notNull().default(""),
    tradeType: varchar("trade_type", { length: 4 }).notNull(),
    shares: quantity("shares").notNull(),
    limitPrice: price("limit_price").notNull(),
    /** The stock's currency; the limit price is in it. */
    currency: varchar("currency", { length: 3 }).notNull().default("USD"),
    /** Cash set aside for a pending BUY, in the account's currency. Empty on SELLs. */
    reservedAmount: money("reserved_amount"),
    /** PENDING, FILLED, CANCELLED or EXPIRED. */
    status: varchar("status", { length: 10 }).notNull().default("PENDING"),
    createdAt: at("created_at").notNull().defaultNow(),
    filledAt: at("filled_at"),
    expiresAt: at("expires_at"),
    /**
     * The price history has been checked up to this time. There is no worker
     * watching prices, so each check reads the minute bars since this point.
     */
    checkedThrough: at("checked_through"),
  },
  (t) => [
    index("limit_orders_user_idx").on(t.userId),
    index("limit_orders_status_idx").on(t.status),
  ],
);

export const portfolioSnapshots = pgTable(
  "portfolio_snapshots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** The day this snapshot closes (New York date). */
    date: date("date", { mode: "string" }).notNull(),
    currency: varchar("currency", { length: 3 }).notNull().default("USD"),
    cash: money("cash").notNull(),
    reserved: money("reserved").notNull().default("0"),
    allocated: money("allocated").notNull().default("0"),
    holdingsValue: money("holdings_value").notNull(),
    costBasis: money("cost_basis").notNull().default("0"),
    totalValue: money("total_value").notNull(),
    contributed: money("contributed").notNull(),
    pricesMissing: jsonb("prices_missing").$type<string[]>().notNull().default([]),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("snapshots_user_date_uq").on(t.userId, t.date),
    index("snapshots_date_idx").on(t.date),
  ],
);

/**
 * A friend request (`pending`) or a friendship (`accepted`). A declined request
 * is deleted. One row per pair of people, whichever of them asked.
 */
export const friendships = pgTable(
  "friendships",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    fromUserId: uuid("from_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    toUserId: uuid("to_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** "pending" or "accepted". */
    status: varchar("status", { length: 10 }).notNull().default("pending"),
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("friendships_pair_uq").on(
      sql`least(${t.fromUserId}, ${t.toUserId})`,
      sql`greatest(${t.fromUserId}, ${t.toUserId})`,
    ),
    index("friendships_from_user_idx").on(t.fromUserId),
    index("friendships_to_user_idx").on(t.toUserId),
  ],
);

/** Cash sent to a friend. Each side's amount is in that account's currency at the time. */
export const transfers = pgTable(
  "transfers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    fromUserId: uuid("from_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    toUserId: uuid("to_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    amount: money("amount").notNull(),
    currency: varchar("currency", { length: 3 }).notNull(),
    recipientAmount: money("recipient_amount").notNull(),
    recipientCurrency: varchar("recipient_currency", { length: 3 }).notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("transfers_from_user_idx").on(t.fromUserId, t.createdAt),
    index("transfers_to_user_idx").on(t.toUserId, t.createdAt),
  ],
);

/**
 * A shared cache. Serverless functions share no memory, so quotes, exchange
 * rates and company profiles are cached here.
 */
export const cacheEntries = pgTable(
  "cache_entries",
  {
    key: text("key").primaryKey(),
    value: jsonb("value").notNull(),
    expiresAt: at("expires_at").notNull(),
  },
  (t) => [index("cache_entries_expires_idx").on(t.expiresAt)],
);

/** Counters for rate limits and sign-in lockouts, keyed by purpose and subject. */
export const throttles = pgTable("throttles", {
  key: text("key").primaryKey(),
  count: integer("count").notNull().default(0),
  resetAt: at("reset_at").notNull(),
});

export type User = typeof users.$inferSelect;
export type UserSettings = typeof userSettings.$inferSelect;
export type TradeRow = typeof trades.$inferSelect;
export type HoldingRow = typeof holdings.$inferSelect;
export type LimitOrderRow = typeof limitOrders.$inferSelect;
export type PriceAlertRow = typeof priceAlerts.$inferSelect;
export type WatchlistRow = typeof watchlist.$inferSelect;
export type SnapshotRow = typeof portfolioSnapshots.$inferSelect;
export type FriendshipRow = typeof friendships.$inferSelect;
export type TransferRow = typeof transfers.$inferSelect;
