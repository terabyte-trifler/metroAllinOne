import { NextResponse } from "next/server";
import { apiError, isErrorResponse, requireOperator } from "@/lib/auth";
import { DEFAULT_STATION_ID } from "@/lib/config";
import { getStationById } from "@/lib/metro-stations";
import {
  clearSafetyStationMemory,
  forceSafetyTrain,
  getSafetyLiveState,
  logSafetyAction,
} from "@/lib/safety";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const auth = await requireOperator(req);
  if (isErrorResponse(auth)) return auth;

  let body: { station_id?: unknown; action?: unknown; source?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return apiError("Invalid JSON body", "bad_request", 400);
  }

  const stationId =
    typeof body.station_id === "string" && body.station_id.trim()
      ? body.station_id.trim()
      : DEFAULT_STATION_ID;
  if (!getStationById(stationId)) {
    return apiError(`Unknown station_id: ${stationId}`, "not_found", 404);
  }

  const action = String(body.action || "");
  const isSimulated = body.source === "demo" || !body.source;

  if (action === "force_train") {
    const state = forceSafetyTrain(stationId, 30_000);
    await logSafetyAction({
      stationId,
      kind: "train_forced",
      text: "Operator marked train approaching for 30 s",
      by: auth.uid,
      isSimulated,
    });
    return NextResponse.json({ ok: true, state });
  }

  if (action === "clear_memory") {
    const state = clearSafetyStationMemory(stationId);
    await logSafetyAction({
      stationId,
      kind: "memory_cleared",
      text: "Operator cleared in-memory streaks & train memory",
      by: auth.uid,
      isSimulated,
    });
    return NextResponse.json({ ok: true, state });
  }

  if (action === "start" || action === "stop") {
    await logSafetyAction({
      stationId,
      kind: action === "start" ? "monitoring_started" : "monitoring_stopped",
      text: `Monitoring ${action === "start" ? "started" : "stopped"} (${
        typeof body.source === "string" ? body.source : "demo"
      })`,
      by: auth.uid,
      isSimulated,
    });
    return NextResponse.json({ ok: true, state: getSafetyLiveState(stationId) });
  }

  return apiError("Invalid action", "bad_request", 400);
}
