/**
 * A company's profile (sector, industry, website, description), cached for a day.
 */
import { cached } from "../cache";
import { normalizeSymbol, quoteEntry } from "./quotes";
import { displaySymbol, fetchProfile, num } from "./yahoo";

/** Profiles change rarely, and Yahoo's profile call is slow. */
const PROFILE_TTL = 24 * 3600;

export interface CompanyProfile {
  symbol: string;
  name: string;
  country: string;
  exchange: string;
  industry: string;
  sector: string;
  weburl: string;
  marketCap: number;
  description: string;
}

/** The profile, or null when Yahoo has no such symbol or no name for it. */
export async function getCompanyProfile(symbol: string): Promise<CompanyProfile | null> {
  const s = normalizeSymbol(symbol);
  return cached(`stocks:profile:${s}`, PROFILE_TTL, async () => {
    // The quote finds the listing ("SBIN" is SBIN.NS) and confirms the symbol exists.
    const entry = await quoteEntry(s);
    if (!entry) return null;
    try {
      const p = await fetchProfile(entry.yahoo);
      const name = p.price?.shortName || p.price?.longName;
      if (!name) return null;
      const a = p.assetProfile ?? {};
      return {
        symbol: displaySymbol(entry.yahoo),
        name,
        country: a.country ?? "",
        exchange: p.price?.exchange ?? "",
        industry: a.industry ?? "",
        sector: a.sector ?? "",
        weburl: a.website ?? "",
        marketCap: num(p.price?.marketCap) ?? num(p.summaryDetail?.marketCap) ?? 0,
        description: a.longBusinessSummary ?? "",
      };
    } catch (err) {
      console.warn(`[market] Yahoo profile failed for ${s}:`, err instanceof Error ? err.message : err);
      return null;
    }
  });
}
