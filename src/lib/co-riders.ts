import { CONFIG } from "./config";
import { getAdminDb } from "./firebase-admin";
import { bearingDeg, destinationPoint, haversineKm } from "./geo";
import { runMatching } from "./matching-runner";
import { roadRoute } from "./road-route";
import type { Station, TripRequest } from "./types";

// Demo co-riders: every new request gets 2 simulated riders heading the same way, placed
// around the rider's own destination. Spreads go from loose to tight; after each one the
// matcher runs, and if the rider's request still has no pool the co-riders are deleted and
// the next spread is tried. The last levels sit on the rider's own bearing (±1°) or block,
// so the detour stays ≈ 1.0× and the shared fare saves well over 15 %.
const CO_RIDER_SPREADS: Array<Array<{ kmScale: number; dDeg: number }>> = [
  [
    { kmScale: 0.8, dDeg: -6 },
    { kmScale: 1.2, dDeg: 5 },
  ],
  [
    { kmScale: 0.88, dDeg: -2 },
    { kmScale: 1.1, dDeg: 2 },
  ],
  [
    { kmScale: 0.93, dDeg: 0 },
    { kmScale: 0.97, dDeg: 1 },
  ],
  // Same block as the rider: for spots where river/rail barriers bend the roads.
  [
    { kmScale: 0.99, dDeg: 0 },
    { kmScale: 1.0, dDeg: 0.3 },
  ],
];
const CO_RIDER_NAMES = ["Rohan", "Priya", "Omkar", "Sneha", "Kunal", "Tanvi", "Aditya", "Meera"];
const CO_RIDER_WOMEN = ["Priya", "Sneha", "Tanvi", "Meera", "Gauri", "Isha"];

export async function runMatchingRetryingLock(
  stationId: string,
  aiReview: boolean
): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await runMatching(stationId, { aiReview });
    if (!res.skippedDueToLock) return;
    await new Promise((r) => setTimeout(r, 1200));
  }
}

export const CO_RIDER_LEVELS = CO_RIDER_SPREADS.length;

/** Simulated co-riders for one spread level, placed around the primary rider's point. */
export function buildCoRiders(
  station: Station,
  primary: TripRequest,
  level: number,
  now: number
): Array<Omit<TripRequest, "id">> {
  const bearing = bearingDeg(station, primary);
  const straightKm = Math.max(0.5, haversineKm(station, primary));
  const womenOnly = primary.preferences.includes("women-only");
  const names = (womenOnly ? CO_RIDER_WOMEN : CO_RIDER_NAMES).filter(
    (n) => n.toLowerCase() !== primary.firstName.toLowerCase()
  );
  const seed = Math.floor(now / 1000) % names.length;

  return CO_RIDER_SPREADS[level]!.map((off, i) => {
    const pt = destinationPoint(
      station,
      Math.max(0.4, straightKm * off.kmScale) * 1000,
      (bearing + off.dDeg + 360) % 360
    );
    const legs = primary.direction === "from_station" ? [station, pt] : [pt, station];
    const directKm = Number(
      Math.max(0.4, roadRoute(legs).km || haversineKm(station, pt) * CONFIG.ROAD_FACTOR).toFixed(2)
    );
    return {
      riderId: `sim-corider-${primary.id}-${level}-${i}`,
      firstName: names[(seed + i * 3) % names.length]!,
      stationId: station.id,
      direction: primary.direction,
      destinationName: `Near ${primary.destinationName}`,
      locality: primary.locality || "",
      lat: Number(pt.lat.toFixed(5)),
      lng: Number(pt.lng.toFixed(5)),
      directKm,
      readyAt: primary.readyAt,
      flexMinutes: Math.max(primary.flexMinutes, 10),
      luggage: "none",
      preferences: womenOnly ? ["women-only"] : [],
      language: primary.language,
      confirmationText: "Simulated co-rider request",
      status: "waiting",
      poolId: null,
      rawInput: `[Simulated co-rider toward ${primary.destinationName}]`,
      isSimulated: true,
      onTrain: primary.onTrain,
      createdAt: now,
    };
  });
}

export async function addCoRiders(
  station: Station,
  primary: TripRequest,
  now: number
): Promise<void> {
  const db = getAdminDb();
  for (let level = 0; level < CO_RIDER_LEVELS; level++) {
    const ids: string[] = [];
    const batch = db.batch();
    for (const simReq of buildCoRiders(station, primary, level, now)) {
      const ref = db.collection("tripRequests").doc();
      ids.push(ref.id);
      batch.set(ref, simReq);
    }
    await batch.commit();

    // First attempt keeps Gemini's pool review; retries skip it to stay fast.
    await runMatchingRetryingLock(station.id, level === 0);

    const snaps = await db.getAll(
      db.collection("tripRequests").doc(primary.id),
      ...ids.map((id) => db.collection("tripRequests").doc(id))
    );
    const primaryPoolId = (snaps[0]!.data() as TripRequest | undefined)?.poolId ?? null;
    // Co-riders not in the rider's pool are removed so they never linger as waiting riders.
    const cleanup = db.batch();
    let stale = 0;
    for (const snap of snaps.slice(1)) {
      const d = snap.data() as TripRequest | undefined;
      if (d && (!primaryPoolId || d.poolId !== primaryPoolId)) {
        cleanup.delete(snap.ref);
        stale++;
      }
    }
    if (stale > 0) await cleanup.commit();
    if (primaryPoolId) return;
  }
}
