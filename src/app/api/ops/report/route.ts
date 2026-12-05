import { NextResponse } from "next/server";
import { apiError, isErrorResponse, requireOperator } from "@/lib/auth";
import { DEFAULT_STATION_ID } from "@/lib/config";
import { getAdminDb } from "@/lib/firebase-admin";
import { generateStationReportWithGemini } from "@/lib/gemini";
import { istDateParts, istHms } from "@/lib/geo";
import { getStationById } from "@/lib/metro-stations";
import type { DecisionLog, Pool } from "@/lib/types";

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

  const now = Date.now();
  const parts = istDateParts(now);
  const istMidnightMs =
    Date.UTC(parts.year, parts.month - 1, parts.day, 0, 0, 0) - 5.5 * 3_600_000;

  const db = getAdminDb();
  const [poolsSnap, decSnap, waitingSnap] = await Promise.all([
    db
      .collection("pools")
      .where("stationId", "==", station.id)
      .orderBy("createdAt", "desc")
      .limit(100)
      .get(),
    db
      .collection("decisions")
      .where("stationId", "==", station.id)
      .orderBy("createdAt", "desc")
      .limit(30)
      .get(),
    db
      .collection("tripRequests")
      .where("stationId", "==", station.id)
      .where("status", "==", "waiting")
      .get(),
  ]);

  let poolsToday = 0;
  let rupeesSaved = 0;
  let soloAutosAvoided = 0;

  for (const doc of poolsSnap.docs) {
    const p = doc.data() as Pool;
    if (p.createdAt >= istMidnightMs && p.status !== "cancelled") {
      poolsToday += 1;
      if (
        p.status === "booked" ||
        p.status === "in_trip" ||
        p.status === "completed"
      ) {
        soloAutosAvoided += Math.max(0, (p.members?.length || 1) - 1);
        for (const m of p.members || []) {
          rupeesSaved += Math.max(0, (m.soloFare || 0) - (m.share || 0));
        }
      }
    }
  }

  const stats = {
    station: station.name,
    poolsToday,
    rupeesSaved: Math.round(rupeesSaved),
    soloAutosAvoided,
    waitingCount: waitingSnap.size,
  };

  const decisions = decSnap.docs.map((doc) => {
    const d = doc.data() as DecisionLog;
    return {
      poolId: d.poolId,
      kind: d.kind,
      riders: d.riderNames,
      reason: d.reason,
      numbers: d.numbers,
      timeIst: istHms(d.createdAt),
    };
  });

  const report = await generateStationReportWithGemini({
    stationName: station.name,
    stats,
    decisions,
  });

  return NextResponse.json({ report, stats });
}
