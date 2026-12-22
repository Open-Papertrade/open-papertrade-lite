/** Stands in for src/server/email in the trading tests: records price-alert emails. */
import { vi } from "vitest";

export const sendPriceAlertEmail = vi.fn(async (args: { to: string }) => {
  void args;
  return true;
});
export const sendEmail = vi.fn(async () => true);
export const emailConfigured = vi.fn(() => true);
