import { NextResponse } from "next/server";
import { apiError, isErrorResponse, requireAuth } from "@/lib/auth";
import { DEFAULT_STATION_ID } from "@/lib/config";
import { getAdminDb } from "@/lib/firebase-admin";
import { getStationById } from "@/lib/metro-stations";
import { ensureSeedData } from "@/lib/seed";
import type { Pool } from "@/lib/types";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const auth = await requireAuth(req);
  if (isErrorResponse(auth)) return auth;

  await ensureSeedData();

  const { searchParams } = new URL(req.url);
  const stationId = searchParams.get("station_id")?.trim() || DEFAULT_STATION_ID;
  if (!getStationById(stationId)) {
    return apiError(`Unknown station_id: ${stationId}`, "not_found", 404);
  }

  const db = getAdminDb();
  const snap = await db
    .collection("pools")
    .where("stationId", "==", stationId)
    .orderBy("createdAt", "desc")
    .limit(40)
    .get();

  const pools: Pool[] = [];
  for (const doc of snap.docs) {
    const p = { ...(doc.data() as Pool), id: doc.id };
    if (p.status !== "open" && p.status !== "booked" && p.status !== "in_trip") {
      continue;
    }
    if (!p.driverId || p.driverId === auth.uid) {
      pools.push(p);
      if (pools.length >= 20) break;
    }
  }

  return NextResponse.json({ pools });
}
