import { NextResponse } from "next/server";
import { apiError, isErrorResponse, requireAuth } from "@/lib/auth";
import { computeFairSplit, type StretchSpec } from "@/lib/fare";
import { getAdminDb } from "@/lib/firebase-admin";
import { explainSplitWithGemini, readMeterWithGemini } from "@/lib/gemini";
import { getStationById } from "@/lib/metro-stations";
import { roadDistances } from "@/lib/road-route";
import { readPhotoFromStorage, validatePhotoPath } from "@/lib/storage";
import type { Pool, PoolMember } from "@/lib/types";

export const runtime = "nodejs";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(req);
  if (isErrorResponse(auth)) return auth;

  const { id } = await context.params;
  const db = getAdminDb();
  const poolRef = db.collection("pools").doc(id);
  const poolSnap = await poolRef.get();
  if (!poolSnap.exists) {
    return apiError("Pool not found", "not_found", 404);
  }

  const pool = { ...(poolSnap.data() as Pool), id: poolSnap.id };
  const isMember =
    auth.isOperator ||
    pool.driverId === auth.uid ||
    (Array.isArray(pool.riderIds) && pool.riderIds.includes(auth.uid));

  if (!isMember) {
    return apiError("Only pool members or driver can submit meter fare", "forbidden", 403);
  }

  let body: { photo_path?: unknown; manual_fare?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return apiError("Invalid JSON body", "bad_request", 400);
  }

  let meterFare: number | null = null;
  let meterNotes = "";
  let photoPath: string | null = null;

  if (body.manual_fare !== undefined && body.manual_fare !== null && body.manual_fare !== "") {
    const num = Number(body.manual_fare);
    if (!Number.isFinite(num) || num < 15 || num > 2500) {
      return apiError("manual_fare must be between ₹15 and ₹2500", "bad_request", 400);
    }
    meterFare = Math.round(num);
    meterNotes = "Entered manually";
  } else {
    const rawPath = typeof body.photo_path === "string" ? body.photo_path.trim() : "";
    if (!rawPath || !validatePhotoPath(rawPath)) {
      return apiError("Provide photo_path or manual_fare", "bad_request", 400);
    }
    photoPath = rawPath;

    let img: { base64: string; mimeType: string };
    try {
      img = await readPhotoFromStorage(photoPath);
    } catch (err) {
      return apiError(
        err instanceof Error ? err.message : "Failed to read meter photo",
        "storage_error",
        500
      );
    }

    const reading = await readMeterWithGemini({
      imageBase64: img.base64,
      mimeType: img.mimeType,
    });
    if (!reading || !reading.readable || !(reading.fare_rupees > 0)) {
      return apiError(
        "Meter fare was unreadable in the photo. Please enter the meter amount manually.",
        "ai_fallback",
        502
      );
    }
    meterFare = Math.round(reading.fare_rupees);
    meterNotes = reading.notes;
  }

  const orderedMembers = [...pool.members].sort((a, b) => a.dropOrder - b.dropOrder);
  const station = getStationById(pool.stationId) || {
    lat: orderedMembers[0]?.lat || 18.59239,
    lng: orderedMembers[0]?.lng || 73.73736,
  };
  const distFn = roadDistances([station, ...orderedMembers]);

  const n = orderedMembers.length;
  const stretches: StretchSpec[] = [];
  if (pool.direction === "from_station") {
    for (let s = 0; s < n; s++) {
      const fromPt = s === 0 ? station : orderedMembers[s - 1]!;
      const toPt = orderedMembers[s]!;
      const aboardIndices: number[] = [];
      for (let i = s; i < n; i++) aboardIndices.push(i);
      stretches.push({ km: Math.max(0.05, distFn(fromPt, toPt)), aboardIndices });
    }
  } else {
    for (let s = 0; s < n; s++) {
      const fromPt = orderedMembers[s]!;
      const toPt = s === n - 1 ? station : orderedMembers[s + 1]!;
      const aboardIndices: number[] = [];
      for (let i = 0; i <= s; i++) aboardIndices.push(i);
      stretches.push({ km: Math.max(0.05, distFn(fromPt, toPt)), aboardIndices });
    }
  }

  const split = computeFairSplit({
    directKms: orderedMembers.map((m) => m.directKm),
    stretches,
    meterFare,
  });

  const updatedBase = orderedMembers.map((m, i) => ({
    ...m,
    soloFare: split.riders[i]!.soloFare,
    share: split.riders[i]!.share,
    savingPct: split.riders[i]!.savingPct,
  }));

  const explanations = await explainSplitWithGemini({
    total: split.total,
    members: updatedBase.map((m) => ({
      requestId: m.requestId,
      firstName: m.firstName,
      language: m.language,
      rideKm: m.rideKm,
      soloFare: m.soloFare,
      share: m.share,
      savingPct: m.savingPct,
    })),
  });

  const finalMembers: PoolMember[] = updatedBase.map((m) => ({
    ...m,
    explanation: explanations[m.requestId] || m.explanation,
  }));

  await poolRef.update({
    meterFare: split.total,
    ...(photoPath ? { meterPhotoPath: photoPath } : {}),
    members: finalMembers,
    status: "completed",
    updatedAt: Date.now(),
  });

  return NextResponse.json({
    pool_id: pool.id,
    meter_fare: split.total,
    notes: meterNotes,
    members: finalMembers,
  });
}
