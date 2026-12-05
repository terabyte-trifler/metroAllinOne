import { NextResponse } from "next/server";
import { apiError, isErrorResponse, requireOperator } from "@/lib/auth";
import { DEFAULT_STATION_ID } from "@/lib/config";
import { getAdminDb } from "@/lib/firebase-admin";
import { crowdSnapshotWithGemini } from "@/lib/gemini";
import { getStationById } from "@/lib/metro-stations";
import { readPhotoFromStorage, validatePhotoPath } from "@/lib/storage";
import type { CrowdSnapshot, DemandLevel } from "@/lib/types";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const auth = await requireOperator(req);
  if (isErrorResponse(auth)) return auth;

  let body: {
    station_id?: unknown;
    photo_path?: unknown;
    manual_demand?: unknown;
    people_min?: unknown;
    people_max?: unknown;
    autos_present?: unknown;
    is_simulated?: unknown;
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

  let peopleMin = Number(body.people_min ?? 0);
  let peopleMax = Number(body.people_max ?? peopleMin);
  let autosPresent = Number(body.autos_present ?? 0);
  let demandLevel: DemandLevel =
    body.manual_demand === "high" || body.manual_demand === "medium"
      ? body.manual_demand
      : "low";
  let notes = "Manual operator crowd entry.";
  let photoPath: string | null = null;

  const rawPath =
    typeof body.photo_path === "string" ? body.photo_path.trim() : "";
  if (rawPath) {
    if (!validatePhotoPath(rawPath)) {
      return apiError("Invalid photo_path", "bad_request", 400);
    }
    photoPath = rawPath;
    try {
      const img = await readPhotoFromStorage(photoPath);
      const aiRes = await crowdSnapshotWithGemini({
        imageBase64: img.base64,
        mimeType: img.mimeType,
        stationName: station.name,
      });
      if (!aiRes) {
        return apiError(
          "Could not analyze auto-stand photo via Gemini; set demand manually.",
          "ai_fallback",
          502
        );
      }
      peopleMin = aiRes.people_waiting_min;
      peopleMax = aiRes.people_waiting_max;
      autosPresent = aiRes.autos_present;
      demandLevel = aiRes.demand_level;
      notes = aiRes.notes;
    } catch (err) {
      return apiError(
        err instanceof Error ? err.message : "Failed to read crowd photo",
        "storage_error",
        500
      );
    }
  } else if (!body.manual_demand) {
    return apiError("Provide photo_path or manual_demand", "bad_request", 400);
  }

  const now = Date.now();
  const isSimulated = Boolean(body.is_simulated);
  const db = getAdminDb();

  const docData: Omit<CrowdSnapshot, "id"> = {
    stationId: station.id,
    photoPath,
    peopleMin: Math.max(0, Math.round(peopleMin)),
    peopleMax: Math.max(Math.round(peopleMin), Math.round(peopleMax)),
    autosPresent: Math.max(0, Math.round(autosPresent)),
    demandLevel,
    notes,
    acknowledgedAt: null,
    notifyDrivers: false,
    isSimulated,
    createdAt: now,
  };

  const created = await db.collection("crowdSnapshots").add(docData);

  if (demandLevel === "high") {
    await db.collection("decisions").add({
      stationId: station.id,
      poolId: null,
      kind: "alert",
      requestIds: [],
      riderNames: [],
      reason: `High auto-stand crowd (${docData.peopleMin}–${docData.peopleMax} waiting, ${docData.autosPresent} autos)`,
      numbers: {
        peopleMin: docData.peopleMin,
        peopleMax: docData.peopleMax,
        autosPresent: docData.autosPresent,
      },
      isSimulated,
      createdAt: now,
    });
  }

  return NextResponse.json({
    snapshot: { ...docData, id: created.id },
  });
}
