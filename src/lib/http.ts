import { NextResponse } from "next/server";

/**
 * JSON response with optional extra headers (e.g. Cache-Control).
 * Note: don't hand-gzip here. Next.js strips a route handler's Content-Encoding
 * header but keeps the body, which corrupts the response. Keep payloads lean instead
 * (see /api/buses/live?view=map).
 */
export function jsonResponse(
  _req: Request,
  data: unknown,
  init: { status?: number; headers?: Record<string, string> } = {}
): Response {
  return NextResponse.json(data, { status: init.status ?? 200, headers: init.headers });
}
