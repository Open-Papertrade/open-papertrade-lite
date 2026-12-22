/** Which symbols an account on a market may buy. */

/**
 * Crypto (-USD) is open to every market. The India market (IN) needs an .NS
 * or .BO symbol; the US market refuses them. Returns the reason, or null.
 */
export function symbolMarketError(symbol: string, market: string): string | null {
  const upper = symbol.toUpperCase();
  if (upper.includes("-USD")) return null;
  const indian = upper.endsWith(".NS") || upper.endsWith(".BO");
  if (market === "IN" && !indian) return `${symbol} is not available in the India (NSE/BSE) market`;
  if (market === "US" && indian) return `${symbol} is not available in the US market`;
  return null;
}
