/** A time budget for the scheduled tick: jobs stop starting new work once it has passed. */
export class Deadline {
  private readonly end: number;

  constructor(budgetMs: number) {
    this.end = Date.now() + budgetMs;
  }

  /** Milliseconds left (negative once passed). */
  left(): number {
    return this.end - Date.now();
  }

  /** True when less than `marginMs` is left. */
  passed(marginMs = 0): boolean {
    return this.left() <= marginMs;
  }
}
