import { NextResponse } from "next/server";
import { apiError, isErrorResponse, requireAuth } from "@/lib/auth";
import { DEFAULT_STATION_ID } from "@/lib/config";
import { getAdminDb } from "@/lib/firebase-admin";
import { haversineM } from "@/lib/geo";
import { getStationById } from "@/lib/metro-stations";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const auth = await requireAuth(req);
  if (isErrorResponse(auth)) return auth;

  const { searchParams } = new URL(req.url);
  const stationId = searchParams.get("station_id")?.trim() || DEFAULT_STATION_ID;
  const driverStation = getStationById(stationId);
  if (!driverStation) {
    return apiError(`Unknown station_id: ${stationId}`, "not_found", 404);
  }

  const now = Date.now();
  const db = getAdminDb();
  const snap = await db
    .collection("driverAlerts")
    .where("expiresAt", ">", now)
    .get();

  const newestByStation = new Map<
    string,
    Record<string, unknown> & { createdAt: number; distanceM: number }
  >();

  for (const doc of snap.docs) {
    const data = doc.data();
    const stId = String(data.stationId || "");
    const lat = Number(data.lat);
    const lng = Number(data.lng);
    if (!stId || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const distanceM = Math.round(haversineM(driverStation, { lat, lng }));
    if (distanceM > 3000) continue; // within 3 km per §6.15 & FR-DR3

    const createdAt = Number(data.createdAt || 0);
    const prev = newestByStation.get(stId);
    if (!prev || createdAt > prev.createdAt) {
      newestByStation.set(stId, {
        ...data,
        id: doc.id,
        createdAt,
        distanceM,
      });
    }
  }

  const alerts = Array.from(newestByStation.values()).sort(
    (a, b) => a.distanceM - b.distanceM || b.createdAt - a.createdAt
  );

  return NextResponse.json({ alerts });
}
