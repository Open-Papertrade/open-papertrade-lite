// POST /api/stocks/quotes  { "symbols": ["AAPL", ...], "skipCache": false }
import { fail, handle, json, readBody } from "@/server/http";
import { getQuotes, resultToDict } from "@/server/market/service";

const MAX_SYMBOLS = 50;
const MAX_SYMBOL_LENGTH = 20;
const TRUE_VALUES = new Set<unknown>(["t", "T", "y", "Y", "yes", "Yes", "YES", "true", "True", "TRUE", "on", "On", "ON", "1", 1, true]);
const FALSE_VALUES = new Set<unknown>(["f", "F", "n", "N", "no", "No", "NO", "false", "False", "FALSE", "off", "Off", "OFF", "0", 0, false]);

/** Python's name for a JSON value's type, as Django's error messages give it. */
function pyType(value: unknown): string {
  if (value === null) return "NoneType";
  if (typeof value === "string") return "str";
  if (typeof value === "boolean") return "bool";
  if (typeof value === "number") return Number.isInteger(value) ? "int" : "float";
  return Array.isArray(value) ? "list" : "dict";
}

/** The request's symbols and skipCache, checked like Django's BulkQuoteRequestSerializer. */
function parse(body: Record<string, unknown>): { symbols: string[]; skipCache: boolean } {
  const errors: Record<string, unknown> = {};
  const symbols: string[] = [];

  const raw = body.symbols;
  if (raw === undefined) errors.symbols = ["This field is required."];
  else if (raw === null) errors.symbols = ["This field may not be null."];
  else if (!Array.isArray(raw)) errors.symbols = [`Expected a list of items but got type "${pyType(raw)}".`];
  else {
    const itemErrors: Record<string, string[]> = {};
    raw.forEach((item, i) => {
      if (item === null) itemErrors[i] = ["This field may not be null."];
      else if (typeof item !== "string" && typeof item !== "number") itemErrors[i] = ["Not a valid string."];
      else {
        const value = String(item).trim();
        if (value.length > MAX_SYMBOL_LENGTH) itemErrors[i] = [`Ensure this field has no more than ${MAX_SYMBOL_LENGTH} characters.`];
        else symbols.push(value);
      }
    });
    if (Object.keys(itemErrors).length) errors.symbols = itemErrors;
    else if (raw.length > MAX_SYMBOLS) errors.symbols = [`Ensure this field has no more than ${MAX_SYMBOLS} elements.`];
  }

  let skipCache = false;
  const rawSkip = body.skipCache;
  if (rawSkip === null) errors.skipCache = ["This field may not be null."];
  else if (rawSkip !== undefined) {
    if (TRUE_VALUES.has(rawSkip)) skipCache = true;
    else if (!FALSE_VALUES.has(rawSkip)) errors.skipCache = ["Must be a valid boolean."];
  }

  if (Object.keys(errors).length) throw fail(400, "Invalid request", { details: errors });
  return { symbols, skipCache };
}

export const POST = handle(async (req) => {
  const { symbols, skipCache } = parse(await readBody(req));
  const wanted = symbols.filter((s) => s.trim());
  if (!wanted.length) return json({ quotes: {}, total: 0, successful: 0 });

  const results = await getQuotes(wanted, { skipCache });
  const quotes: Record<string, unknown> = {};
  let successful = 0;
  for (const [symbol, result] of Object.entries(results)) {
    quotes[symbol] = resultToDict(result);
    if (result.success) successful += 1;
  }
  return json({ quotes, total: Object.keys(results).length, successful });
});
