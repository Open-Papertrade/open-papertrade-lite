// POST /api/auth/2fa/verify: the lite app has no two-factor sign-in, so login never asks for a code.
import { fail, handle } from "@/server/http";

export const POST = handle(async () => {
  throw fail(400, "Two-factor sign-in isn't available in this app. Sign in with your email and password.");
});
