import { NextResponse } from "next/server";
import { apiError, isErrorResponse, requireOperator } from "@/lib/auth";
import { DEFAULT_STATION_ID } from "@/lib/config";
import { answerSafetyQuestionWithGemini } from "@/lib/gemini";
import { getStationById } from "@/lib/metro-stations";
import { logSafetyAction } from "@/lib/safety";
import { buildSafetyContext } from "@/lib/safety-context";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const auth = await requireOperator(req);
  if (isErrorResponse(auth)) return auth;

  let body: { station_id?: unknown; question?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return apiError("Invalid JSON body", "bad_request", 400);
  }

  const stationId =
    typeof body.station_id === "string" && body.station_id.trim()
      ? body.station_id.trim()
      : DEFAULT_STATION_ID;
  const station = getStationById(stationId);
  if (!station) {
    return apiError(`Unknown station_id: ${stationId}`, "not_found", 404);
  }

  const question =
    typeof body.question === "string" ? body.question.trim() : "";
  if (!question || question.length > 500) {
    return apiError("question is required (max 500 chars)", "bad_request", 400);
  }

  const context = await buildSafetyContext(station.id);
  const res = await answerSafetyQuestionWithGemini({
    question,
    stationName: station.name,
    context,
  });

  if (!res) {
    return apiError(
      "Gemini couldn't answer right now; try again.",
      "ai_fallback",
      502
    );
  }

  await logSafetyAction({
    stationId: station.id,
    kind: "question",
    text: `Operator Q&A: "${question}"`,
    by: auth.uid,
    isSimulated: false,
  });

  return NextResponse.json(res);
}
