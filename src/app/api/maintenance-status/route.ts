/**
 * GET /api/maintenance-status: whether the app is down for maintenance.
 * Set MAINTENANCE_MODE=true (and optionally MAINTENANCE_MESSAGE) to show the
 * maintenance page; CONTACT_EMAIL, CONTACT_GITHUB, CONTACT_TWITTER and
 * CONTACT_DISCORD add links to it.
 */
import { handle, json } from "@/server/http";

export const dynamic = "force-dynamic";

const DEFAULT_MESSAGE = "We are currently undergoing scheduled maintenance. Please check back soon.";
const LINKS = { email: "CONTACT_EMAIL", github: "CONTACT_GITHUB", twitter: "CONTACT_TWITTER", discord: "CONTACT_DISCORD" };

export const GET = handle(async () => {
  const links: Record<string, string> = {};
  for (const [key, name] of Object.entries(LINKS)) {
    const value = (process.env[name] ?? "").trim();
    if (value) links[key] = value;
  }
  const mode = (process.env.MAINTENANCE_MODE ?? "").trim().toLowerCase();
  return json(
    {
      enabled: ["1", "true", "yes", "on"].includes(mode),
      message: (process.env.MAINTENANCE_MESSAGE ?? "").trim() || DEFAULT_MESSAGE,
      links,
    },
    200,
    { "Cache-Control": "no-store" },
  );
});
