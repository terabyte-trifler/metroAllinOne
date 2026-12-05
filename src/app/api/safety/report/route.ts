import { NextResponse } from "next/server";
import { apiError, isErrorResponse, requireOperator } from "@/lib/auth";
import { DEFAULT_STATION_ID } from "@/lib/config";
import { writeSafetyReportWithGemini } from "@/lib/gemini";
import { getStationById } from "@/lib/metro-stations";
import { logSafetyAction } from "@/lib/safety";
import { buildSafetyContext } from "@/lib/safety-context";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const auth = await requireOperator(req);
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
  const station = getStationById(stationId);
  if (!station) {
    return apiError(`Unknown station_id: ${stationId}`, "not_found", 404);
  }

  const context = await buildSafetyContext(station.id);
  const markdown = await writeSafetyReportWithGemini({
    stationName: station.name,
    context,
  });

  if (!markdown) {
    return apiError(
      "Gemini couldn't write the report right now; try again.",
      "ai_fallback",
      502
    );
  }

  await logSafetyAction({
    stationId: station.id,
    kind: "report",
    text: "Generated Markdown shift safety report",
    by: auth.uid,
    isSimulated: false,
  });

  return NextResponse.json({ markdown });
}
