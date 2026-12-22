/**
 * GET /api/users/settings: the user's settings.
 * PATCH /api/users/settings: change any subset of them (Django's UserSettingsView).
 *
 * Unlike Django, values are checked before anything is saved, so a bad value
 * is a 400 instead of a crash or a stored typo.
 */
import { eq } from "drizzle-orm";
import { getDb } from "@/server/db";
import { userSettings, type UserSettings } from "@/server/db/schema";
import { fail, handle, json, readBody } from "@/server/http";
import { requireUser } from "@/server/auth/session";
import { getSettings, settingsToDict } from "@/server/serialize";
import { AccountCurrencyError, changeAccountCurrency } from "@/server/trading/account-currency";
import { loadFx } from "@/server/trading/fx";
import { CURRENCY_NAMES } from "@/server/trading/rate-table";

type Changes = Partial<Omit<UserSettings, "userId">>;
type Group = Record<string, unknown>;

const BOOLEANS: Record<string, Record<string, keyof Changes>> = {
  notifications: {
    priceAlerts: "notifyPriceAlerts",
    tradeConfirmations: "notifyTradeConfirmations",
    weeklyReport: "notifyWeeklyReport",
    marketNews: "notifyMarketNews",
  },
  preferences: {
    confirmTrades: "confirmTrades",
    showProfitLoss: "showProfitLoss",
    compactMode: "compactMode",
  },
};

const CHOICES: { group: string; key: string; column: keyof Changes; options: string[]; error: string }[] = [
  {
    group: "preferences",
    key: "defaultOrderType",
    column: "defaultOrderType",
    options: ["MARKET", "LIMIT"],
    error: "Invalid default order type. Valid options: MARKET, LIMIT",
  },
  { group: "display", key: "theme", column: "theme", options: ["DARK", "LIGHT", "AUTO"], error: "Invalid theme" },
  { group: "display", key: "market", column: "market", options: ["US", "IN"], error: "Invalid market. Valid options: US, IN" },
];

function groupOf(body: Record<string, unknown>, name: string): Group | null {
  if (!(name in body)) return null;
  const value = body[name];
  if (!value || typeof value !== "object" || Array.isArray(value)) throw fail(400, `${name} must be an object.`);
  return value as Group;
}

/** The column changes a PATCH body asks for. Throws a 400 for any bad value. */
function readChanges(body: Record<string, unknown>): Changes {
  const changes: Changes = {};
  const set = <K extends keyof Changes>(column: K, value: Changes[K]) => {
    changes[column] = value;
  };
  for (const [name, fields] of Object.entries(BOOLEANS)) {
    const group = groupOf(body, name);
    if (!group) continue;
    for (const [key, column] of Object.entries(fields)) {
      if (!(key in group)) continue;
      if (typeof group[key] !== "boolean") throw fail(400, `${key} must be true or false.`);
      set(column, group[key] as never);
    }
  }
  for (const choice of CHOICES) {
    const group = groupOf(body, choice.group);
    if (!group || !(choice.key in group)) continue;
    const raw = group[choice.key];
    const value = typeof raw === "string" ? raw.trim().toUpperCase() : "";
    if (!choice.options.includes(value)) throw fail(400, choice.error);
    set(choice.column, value as never);
  }
  return changes;
}

/**
 * A currency change converts the account's cash, so it goes through the
 * trading code rather than a plain update. Same rules as POST /api/users/currency.
 */
async function changeCurrency(userId: string, requested: string): Promise<void> {
  const currency = requested.toUpperCase();
  const fx = await loadFx();
  const valid = CURRENCY_NAMES.map(([code]) => code).filter((code) => fx.isSupported(code));
  if (!valid.includes(currency)) throw fail(400, `Invalid currency. Valid options: ${valid.join(", ")}`);
  try {
    await changeAccountCurrency(userId, currency, fx);
  } catch (err) {
    if (err instanceof AccountCurrencyError) throw fail(400, err.message);
    throw err;
  }
}

export const GET = handle(async (req) => {
  const user = await requireUser(req);
  const db = await getDb();
  return json(settingsToDict(await getSettings(db, user.id)));
});

export const PATCH = handle(async (req) => {
  const user = await requireUser(req);
  const body = await readBody(req);
  const changes = readChanges(body);
  const display = groupOf(body, "display");
  const currency = display?.currency;
  if (currency !== undefined && currency !== null && currency !== "" && typeof currency !== "string") {
    throw fail(400, "Invalid currency.");
  }

  const db = await getDb();
  await getSettings(db, user.id);
  if (Object.keys(changes).length) {
    await db.update(userSettings).set(changes).where(eq(userSettings.userId, user.id));
  }
  if (typeof currency === "string" && currency.trim()) await changeCurrency(user.id, currency.trim());
  return json(settingsToDict(await getSettings(db, user.id)));
});
