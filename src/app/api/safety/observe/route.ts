import { NextResponse } from "next/server";
import { apiError, isErrorResponse, requireOperator } from "@/lib/auth";
import { DEFAULT_STATION_ID } from "@/lib/config";
import {
  analyzePlatformFrameWithGemini,
  parseDataUrlImage,
} from "@/lib/gemini";
import { getStationById } from "@/lib/metro-stations";
import {
  processSafetyObservation,
  type SafetyObservation,
  type SafetySource,
  type TrainState,
} from "@/lib/safety";

const TRAIN_STATES: TrainState[] = ["none", "approaching", "stopped", "departing"];

export const runtime = "nodejs";

export async function POST(req: Request) {
  const auth = await requireOperator(req);
  if (isErrorResponse(auth)) return auth;

  let body: {
    station_id?: unknown;
    source?: unknown;
    observation?: Partial<SafetyObservation>;
    image?: unknown;
    evidence?: unknown;
  } = {};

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

  const source: SafetySource =
    body.source === "camera" || body.source === "upload"
      ? body.source
      : "demo";

  let observation: SafetyObservation;
  let reading: unknown = undefined;
  let evidenceDataUrl: string | null =
    typeof body.evidence === "string" ? body.evidence : null;

  if (source === "demo" && body.observation) {
    const o = body.observation;
    observation = {
      peopleCount: Math.max(0, Math.round(Number(o.peopleCount ?? 0))),
      beyondLine: Math.max(0, Math.round(Number(o.beyondLine ?? 0))),
      onTrack: Math.max(0, Math.round(Number(o.onTrack ?? 0))),
      inGap: Math.max(0, Math.round(Number(o.inGap ?? 0))),
      trainPresent: Boolean(o.trainPresent),
      trainConfidence: Number(o.trainConfidence ?? (o.trainPresent ? 1 : 0)),
      ...(TRAIN_STATES.includes(o.trainState as TrainState)
        ? { trainState: o.trainState as TrainState }
        : {}),
      objectOnTrack: Boolean(o.objectOnTrack),
      fall: Boolean(o.fall),
      overcrowded: Boolean(o.overcrowded),
      description: o.description || "Simulated platform observation.",
      ...(Array.isArray(o.personIds) ? { personIds: o.personIds } : {}),
      ...(Array.isArray(o.trackIds) ? { trackIds: o.trackIds } : {}),
    };
  } else {
    const rawImg = typeof body.image === "string" ? body.image.trim() : "";
    if (!rawImg) {
      return apiError("Provide observation (demo) or image (data URL)", "bad_request", 400);
    }
    if (!evidenceDataUrl && rawImg.startsWith("data:image/")) {
      evidenceDataUrl = rawImg;
    }

    const parsedImg = parseDataUrlImage(rawImg);
    const aiReading = await analyzePlatformFrameWithGemini({
      imageBase64: parsedImg.data,
      mimeType: parsedImg.mimeType,
      stationName: station.name,
    });
    if (!aiReading) {
      return apiError(
        "Gemini vision unavailable for this frame; frame skipped.",
        "ai_fallback",
        502
      );
    }
    reading = aiReading;
    observation = {
      peopleCount: Math.max(0, aiReading.people_count),
      beyondLine: Math.max(0, aiReading.beyond_line),
      onTrack: Math.max(0, aiReading.on_track),
      inGap: Math.max(0, Number(aiReading.in_gap || 0)),
      trainPresent: Boolean(aiReading.train_present),
      trainConfidence: Number(aiReading.train_confidence || 0),
      trainState: TRAIN_STATES.includes(aiReading.train_state)
        ? aiReading.train_state
        : aiReading.train_present
          ? "approaching"
          : "none",
      objectOnTrack: Boolean(aiReading.object_on_track),
      fall: Boolean(aiReading.fall),
      overcrowded: Boolean(aiReading.overcrowded),
      description: aiReading.description,
    };
  }

  const { state, opened } = await processSafetyObservation({
    stationId: station.id,
    source,
    observation,
    evidenceDataUrl,
  });

  return NextResponse.json({
    state,
    opened,
    ...(reading ? { reading } : {}),
  });
}
