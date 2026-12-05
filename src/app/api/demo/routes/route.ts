import { NextResponse } from "next/server";
import { isErrorResponse, requireOperator } from "@/lib/auth";
import { loadRoutePools } from "@/lib/demo-routes";

export const runtime = "nodejs";
export const maxDuration = 300;

/** Demo: an auto pool on every route (8 headings × from/to) of every open station. */
export async function POST(req: Request) {
  const auth = await requireOperator(req);
  if (isErrorResponse(auth)) return auth;

  let stationIds: string[] | undefined;
  try {
    const body = (await req.json()) as { station_ids?: unknown };
    if (Array.isArray(body.station_ids)) {
      stationIds = body.station_ids.filter((x): x is string => typeof x === "string");
    }
  } catch {
    // empty body → all open stations
  }

  const summary = await loadRoutePools({ stationIds });
  return NextResponse.json({ ok: true, ...summary });
}
