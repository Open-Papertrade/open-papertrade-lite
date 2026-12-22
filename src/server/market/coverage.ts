/**
 * Whether a chart range is covered by a stock's price history.
 *
 * A stock that listed two months ago has no 5-year chart. Yahoo still answers a
 * 5-year request with the few bars there are, and drawn across a 5-year axis
 * they look like a real long-term chart. The history endpoint reports
 * coverage, so the chart can say the range isn't available instead.
 */

export type RangeKey = "1D" | "1W" | "1M" | "6M" | "1Y" | "5Y";

/**
 * How far back each range reaches in days, and how much later than that its
 * first bar may start and still count as covering it: weekends, holidays, and
 * weekly bars dated to the Monday.
 */
const RANGE_SPANS: Partial<Record<string, [number, number]>> = {
  "1M": [30, 7],
  "6M": [182, 14],
  "1Y": [365, 21],
  "5Y": [1826, 31],
};
export const RANGE_ORDER: RangeKey[] = ["1D", "1W", "1M", "6M", "1Y", "5Y"];

export type Coverage =
  | { complete: true }
  | { complete: false; firstDate: string; availableRanges: RangeKey[] };

const DAY_MS = 86_400_000;

function dayNumber(isoDate: string): number {
  return Date.parse(`${isoDate.slice(0, 10)}T00:00:00Z`) / DAY_MS;
}

/** Whether prices starting on `firstDate` fill `rangeKey` up to `today` (both "YYYY-MM-DD"). */
export function covers(rangeKey: string, firstDate: string, today: string): boolean {
  const span = RANGE_SPANS[rangeKey];
  if (!span) return true; // intraday ranges: any listed stock has them
  const [days, slack] = span;
  return dayNumber(firstDate) <= dayNumber(today) - (days - slack);
}

/**
 * `{ complete: true }`, or the first date and the ranges that are covered when
 * the prices start too late for the range. `firstTrade` looks up the first
 * trading day; it is only called when the range isn't covered.
 */
export async function coverage(
  rangeKey: string,
  firstBar: string | null | undefined,
  today: string,
  firstTrade: () => Promise<string | null>,
): Promise<Coverage> {
  if (!RANGE_SPANS[rangeKey] || !firstBar) return { complete: true };
  const barDate = firstBar.slice(0, 10);
  if (covers(rangeKey, barDate, today)) return { complete: true };
  let start = barDate;
  const lookedUp = await firstTrade();
  if (lookedUp) {
    const found = lookedUp.slice(0, 10);
    // A weekly bar is dated to its Monday, so the first day can be a few days later.
    // A much earlier date means a gap in this range's data, not a later listing.
    if (dayNumber(found) >= dayNumber(barDate) - 7) start = found;
  }
  return {
    complete: false,
    firstDate: start,
    availableRanges: RANGE_ORDER.filter((r) => covers(r, start, today)),
  };
}
