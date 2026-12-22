/**
 * Helpers for the API route handlers in src/app/api.
 *
 * Every handler is wrapped in `handle`, which turns a thrown HttpError into a
 * JSON response and anything else into a logged 500. Error bodies match the
 * Django backend's: `{ "error": "<message>", ...extra }`.
 */
import { NextResponse, type NextRequest } from "next/server";

export class HttpError extends Error {
  constructor(
    public status: number,
    public body: Record<string, unknown>,
  ) {
    super(typeof body.error === "string" ? body.error : `HTTP ${status}`);
  }
}

/** An error to throw from a handler: `throw fail(400, "Shares must be more than 0.")`. */
export function fail(status: number, error: string, extra: Record<string, unknown> = {}): HttpError {
  return new HttpError(status, { error, ...extra });
}

export function json(data: unknown, status = 200, headers?: HeadersInit): NextResponse {
  return NextResponse.json(data, { status, headers });
}

/** The request's JSON body as an object; `{}` when empty. A body that isn't JSON is a 400. */
export async function readBody(req: Request): Promise<Record<string, unknown>> {
  const text = await req.text();
  if (!text.trim()) return {};
  try {
    const value: unknown = JSON.parse(text);
    if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch {
    // fall through
  }
  throw fail(400, "The request body must be a JSON object.");
}

/** Route params in Next 16 arrive as a promise. */
export type RouteContext<P extends Record<string, string> = Record<string, string>> = {
  params: Promise<P>;
};

type Handler<C> = (req: NextRequest, ctx: C) => Promise<Response> | Response;

export function handle<C = RouteContext>(fn: Handler<C>): (req: NextRequest, ctx: C) => Promise<Response> {
  return async (req, ctx) => {
    try {
      return await fn(req, ctx);
    } catch (err) {
      if (err instanceof HttpError) return NextResponse.json(err.body, { status: err.status });
      console.error(`[api] ${req.method} ${req.nextUrl.pathname} failed:`, err);
      return NextResponse.json({ error: "Something went wrong on the server. Try again." }, { status: 500 });
    }
  };
}

/** The client's IP address, for rate limits. */
export function clientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return req.headers.get("x-real-ip") ?? "unknown";
}

/** True when the request came over HTTPS (directly or through Vercel's proxy). */
export function isHttps(req: Request): boolean {
  if (req.headers.get("x-forwarded-proto") === "https") return true;
  try {
    return new URL(req.url).protocol === "https:";
  } catch {
    return false;
  }
}
