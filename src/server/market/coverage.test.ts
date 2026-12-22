// A recent listing has no long-range chart; the history endpoint says so instead of stretching a few bars.
import { describe, expect, it } from "vitest";
import { coverage } from "./coverage";

const TODAY = "2026-12-21";
const none = async () => null;

describe("history coverage", () => {
  it("counts a long history as covering every range", async () => {
    for (const r of ["1M", "6M", "1Y", "5Y"]) {
      expect(await coverage(r, "2021-12-20", TODAY, none), r).toEqual({ complete: true });
    }
  });

  it("still counts weekends and weekly bars", async () => {
    // A 1-month range starting on a Monday after a weekend, and a 5-year weekly series
    // whose first bar is dated a few days after the range's start.
    expect((await coverage("1M", "2026-11-23", TODAY, none)).complete).toBe(true);
    expect((await coverage("5Y", "2021-12-27", TODAY, none)).complete).toBe(true);
  });

  it("reports a recent listing's first day and the ranges it fills", async () => {
    // Jio Platforms: weekly bars from Monday 26 Oct, first trading day 28 Oct 2026.
    let lookups = 0;
    const result = await coverage("5Y", "2026-10-26", TODAY, async () => {
      lookups += 1;
      return "2026-10-28";
    });
    expect(result).toEqual({ complete: false, firstDate: "2026-10-28", availableRanges: ["1D", "1W", "1M"] });
    expect(lookups).toBe(1);
  });

  it("looks the first day up only when needed", async () => {
    const fail = async (): Promise<string | null> => {
      throw new Error("looked up");
    };
    await coverage("1M", "2026-11-21", TODAY, fail);
    await coverage("1D", null, TODAY, fail);
  });

  it("doesn't take a gap in the data for a listing date", async () => {
    // Daily data going back years while this range starts late: report this range's start.
    const result = await coverage("5Y", "2025-06-02", TODAY, async () => "2010-01-04");
    expect(result.complete).toBe(false);
    expect(result.complete === false && result.firstDate).toBe("2025-06-02");
  });
});
