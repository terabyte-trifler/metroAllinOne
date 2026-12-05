import { NextResponse } from "next/server";
import { apiError, isErrorResponse, requireAuth } from "@/lib/auth";
import { DEFAULT_STATION_ID } from "@/lib/config";
import { runMatching } from "@/lib/matching-runner";
import { getStationById } from "@/lib/metro-stations";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if (isErrorResponse(auth)) return auth;

  let body: { station_id?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const stationId =
    typeof body.station_id === "string" && body.station_id.trim()
      ? body.station_id.trim()
      : DEFAULT_STATION_ID;

  if (!getStationById(stationId)) {
    return apiError(`Unknown station_id: ${stationId}`, "not_found", 404);
  }

  const result = await runMatching(stationId);
  return NextResponse.json(result);
}
