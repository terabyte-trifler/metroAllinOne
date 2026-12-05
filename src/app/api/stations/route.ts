import { NextResponse } from "next/server";
import { jsonResponse } from "@/lib/http";
import { isErrorResponse, requireAuth } from "@/lib/auth";
import { getAdminDb } from "@/lib/firebase-admin";
import { OPEN_STATIONS, PRESET_DESTINATIONS } from "@/lib/metro-stations";
import { ensureSeedData } from "@/lib/seed";
import type { Pool } from "@/lib/types";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const auth = await requireAuth(req);
  if (isErrorResponse(auth)) return auth;

  await ensureSeedData();

  const db = getAdminDb();
  const snap = await db
    .collection("pools")
    .where("status", "in", ["booked", "in_trip", "completed"])
    .limit(200)
    .get();

  let rupeesSaved = 0;
  for (const doc of snap.docs) {
    const pool = doc.data() as Partial<Pool>;
    if (Array.isArray(pool.members)) {
      for (const m of pool.members) {
        const diff = (m.soloFare || 0) - (m.share || 0);
        if (diff > 0) rupeesSaved += diff;
      }
    }
  }

  return jsonResponse(req, {
    stations: OPEN_STATIONS,
    presets: PRESET_DESTINATIONS,
    totals: {
      poolsCount: snap.size,
      rupeesSaved: Math.round(rupeesSaved),
    },
  });
}
