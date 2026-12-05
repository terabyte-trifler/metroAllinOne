import { NextResponse } from "next/server";
import { apiError, isErrorResponse, requireOperator } from "@/lib/auth";
import { DEFAULT_STATION_ID } from "@/lib/config";
import {
  FRAMES_IN_VIEW,
  processGateObservation,
  type GateObservation,
  type GateSource,
} from "@/lib/gate-flow";
import { analyzeGateFrameWithGemini, parseDataUrlImage } from "@/lib/gemini";
import { getStationById } from "@/lib/metro-stations";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const auth = await requireOperator(req);
  if (isErrorResponse(auth)) return auth;

  let body: {
    station_id?: unknown;
    source?: unknown;
    observation?: Partial<GateObservation>;
    image?: unknown;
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

  const source: GateSource =
    body.source === "camera" || body.source === "upload"
      ? body.source
      : "demo";

  let observation: GateObservation;
  if (source === "demo" && body.observation) {
    const o = body.observation;
    observation = {
      exits: Math.max(0, Math.round(Number(o.exits ?? 0))),
      entries: Math.max(0, Math.round(Number(o.entries ?? 0))),
      standQueue: Math.max(0, Math.round(Number(o.standQueue ?? 0))),
      autosWaiting: Math.max(0, Math.round(Number(o.autosWaiting ?? 0))),
      description: o.description || "Simulated concourse exit-gate count.",
    };
  } else {
    const rawImg = typeof body.image === "string" ? body.image.trim() : "";
    if (!rawImg) {
      return apiError("Provide observation (demo) or image (data URL)", "bad_request", 400);
    }
    const parsedImg = parseDataUrlImage(rawImg);
    const reading = await analyzeGateFrameWithGemini({
      imageBase64: parsedImg.data,
      mimeType: parsedImg.mimeType,
      stationName: station.name,
    });
    if (!reading) {
      return apiError(
        "Gemini vision unavailable for this gate frame; frame skipped.",
        "ai_fallback",
        502
      );
    }

    // Divide exits & entries by FRAMES_IN_VIEW = 2 (§6.15)
    observation = {
      exits: Math.round(Math.max(0, reading.people_exiting) / FRAMES_IN_VIEW),
      entries: Math.round(Math.max(0, reading.people_entering) / FRAMES_IN_VIEW),
      standQueue: Math.max(0, reading.people_waiting_for_autos),
      autosWaiting: Math.max(0, reading.autos_visible),
      description: reading.description,
    };
  }

  const state = await processGateObservation({
    stationId: station.id,
    source,
    observation,
  });

  return NextResponse.json({ state });
}
