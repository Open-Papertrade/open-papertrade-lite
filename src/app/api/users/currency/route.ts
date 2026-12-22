/**
 * The account's currency: the one its cash is held in and amounts are shown in
 * (Django's UpdateCurrencyView).
 *
 * GET /api/users/currency: the currencies on offer and their rates (public).
 * POST /api/users/currency {"currency"}: switch, converting the cash at the
 * current rate. /api/users/settings calls this for a currency change too.
 */
import { NextRequest } from "next/server";
import { fail, handle, json, readBody } from "@/server/http";
import { requireUser } from "@/server/auth/session";
import { AccountCurrencyError, changeAccountCurrency } from "@/server/trading/account-currency";
import { loadFx } from "@/server/trading/fx";
import { CURRENCY_NAMES, CURRENCY_SYMBOLS, ratesPerDollar } from "@/server/trading/rate-table";

export const GET = handle(async () => {
  const rates = ratesPerDollar(await loadFx());
  return json({
    currencies: CURRENCY_NAMES.filter(([code]) => code in rates).map(([code, name]) => ({
      code,
      name,
      symbol: CURRENCY_SYMBOLS[code] ?? code,
      rate: rates[code],
    })),
    exchangeRates: rates,
    symbols: CURRENCY_SYMBOLS,
  });
});

export const POST = handle(async (req: NextRequest) => {
  const user = await requireUser(req);
  const body = await readBody(req);
  const currency = String(body.currency || "USD").toUpperCase();
  const fx = await loadFx();

  const valid = CURRENCY_NAMES.map(([code]) => code).filter((code) => fx.isSupported(code));
  if (!valid.includes(currency)) throw fail(400, `Invalid currency. Valid options: ${valid.join(", ")}`);
  try {
    const updated = await changeAccountCurrency(user.id, currency, fx);
    return json({
      success: true,
      currency,
      symbol: CURRENCY_SYMBOLS[currency] ?? currency,
      exchangeRate: fx.rate("USD", currency).toNumber(),
      buyingPower: Number(updated.buyingPower),
      initialBalance: Number(updated.initialBalance),
    });
  } catch (err) {
    if (err instanceof AccountCurrencyError) throw fail(400, err.message);
    throw err;
  }
});
