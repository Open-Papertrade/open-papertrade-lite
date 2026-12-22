// Any /api path without a route of its own: answer in JSON, not with the HTML 404 page.
import { NextResponse } from "next/server";

function notFound(): NextResponse {
  return NextResponse.json({ error: "There is no API endpoint at this address." }, { status: 404 });
}

export const GET = notFound;
export const POST = notFound;
export const PUT = notFound;
export const PATCH = notFound;
export const DELETE = notFound;
