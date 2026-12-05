import { NextResponse } from "next/server";
import { apiError } from "@/lib/auth";
import { stationArrivals } from "@/lib/buses";
import { getStationById } from "@/lib/metro-stations";

export const runtime = "nodejs";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  if (!getStationById(id)) {
    return apiError(`Unknown station id: ${id}`, "not_found", 404);
  }

  const { searchParams } = new URL(req.url);
  const rawWin = Number(searchParams.get("window") ?? 30);
  const windowMin = Number.isFinite(rawWin)
    ? Math.max(5, Math.min(60, Math.round(rawWin)))
    : 30;

  const data = await stationArrivals(id, windowMin);
  return NextResponse.json({
    station_id: id,
    window_min: windowMin,
    ...data,
  });
}
