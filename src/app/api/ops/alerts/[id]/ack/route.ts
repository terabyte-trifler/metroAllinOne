import { NextResponse } from "next/server";
import { apiError, isErrorResponse, requireOperator } from "@/lib/auth";
import { CONFIG } from "@/lib/config";
import { getAdminDb } from "@/lib/firebase-admin";
import { getStationById } from "@/lib/metro-stations";
import type { CrowdSnapshot } from "@/lib/types";

export const runtime = "nodejs";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireOperator(req);
  if (isErrorResponse(auth)) return auth;

  const { id } = await context.params;
  let body: { notify_drivers?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  const notifyDrivers = Boolean(body.notify_drivers);

  const db = getAdminDb();
  const snapRef = db.collection("crowdSnapshots").doc(id);
  const snapDoc = await snapRef.get();
  if (!snapDoc.exists) {
    return apiError("Crowd snapshot not found", "not_found", 404);
  }

  const crowd = { ...(snapDoc.data() as CrowdSnapshot), id: snapDoc.id };
  const now = Date.now();

  if (notifyDrivers) {
    // 5-min cooldown per station (§5.5 FR-S7 & CONFIG.CROWD_ALERT_COOLDOWN_MS)
    const recentSnaps = await db
      .collection("crowdSnapshots")
      .where("stationId", "==", crowd.stationId)
      .orderBy("createdAt", "desc")
      .limit(10)
      .get();

    for (const doc of recentSnaps.docs) {
      if (doc.id === id) continue;
      const d = doc.data() as CrowdSnapshot;
      if (
        d.notifyDrivers &&
        d.acknowledgedAt &&
        now - d.acknowledgedAt < CONFIG.CROWD_ALERT_COOLDOWN_MS
      ) {
        return apiError(
          "Drivers were already notified within the last 5 minutes.",
          "too_soon",
          429
        );
      }
    }
  }

  await snapRef.update({
    acknowledgedAt: now,
    ...(notifyDrivers ? { notifyDrivers: true } : {}),
  });

  if (notifyDrivers) {
    const station = getStationById(crowd.stationId);
    const n = Math.max(6, crowd.peopleMax || crowd.peopleMin || 8);
    const a = crowd.autosPresent || 0;
    const stName = station?.name || crowd.stationId;

    await db.collection("driverAlerts").add({
      stationId: crowd.stationId,
      stationName: stName,
      lat: station?.lat ?? 18.59239,
      lng: station?.lng ?? 73.73736,
      demand: "high",
      expectedRiders10: n,
      exitsPerMin: Math.round(n / 1.5),
      autosWaiting: a,
      standQueue: crowd.peopleMin || n,
      message: {
        English: `Rush at ${stName} metro: about ${n} people will want an auto in the next 10 minutes, ${a} auto(s) waiting. Head to the exit-gate stand.`,
        Hindi: `${stName} मेट्रो पर भीड़: अगले 10 मिनट में लगभग ${n} लोगों को ऑटो चाहिए, अभी ${a} ऑटो खड़े हैं। एग्ज़िट गेट स्टैंड पर पहुँचें।`,
        Marathi: `${stName} मेट्रो वर गर्दी: पुढच्या 10 मिनिटांत सुमारे ${n} प्रवाशांना रिक्षा हवी आहे, सध्या ${a} रिक्षा उभ्या आहेत. एक्झिट गेट स्टँडवर या.`,
      },
      source: "manual",
      createdAt: now,
      updatedAt: now,
      expiresAt: now + 12 * 60_000,
      isSimulated: Boolean(crowd.isSimulated),
    });
  }

  return NextResponse.json({
    ok: true,
    id,
    acknowledgedAt: now,
    notifyDrivers,
  });
}
