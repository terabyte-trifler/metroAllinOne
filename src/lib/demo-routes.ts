import { CONFIG } from "./config";
import { getAdminDb } from "./firebase-admin";
import { destinationPoint, haversineKm } from "./geo";
import { runMatching } from "./matching-runner";
import { OPEN_STATIONS } from "./metro-stations";
import { landmarksNear } from "./places";
import { roadRoute } from "./road-route";
import { ensureSeedData } from "./seed";
import type { Language, Pool, Station, TripDirection, TripRequest } from "./types";

/**
 * Demo: an auto pool on every route of every open metro station.
 * 8 compass headings × 2 directions (from_station / to_station) per station, 3 riders
 * each, formed by the real matcher (detour ≤ 1.3×, every rider saves ≥ 15 %, driver
 * ₹/km ≥ solo; to_station pickup leg ≤ 5 min). Groups are inserted and matched one at a
 * time so the matcher never sees cross-heading pairs (no O(n²) rejection log).
 * Formed pools are advanced to booked (every 4th in_trip with a driver) so they persist.
 */

const HEADINGS = [
  { deg: 0, name: "North" },
  { deg: 45, name: "North-East" },
  { deg: 90, name: "East" },
  { deg: 135, name: "South-East" },
  { deg: 180, name: "South" },
  { deg: 225, name: "South-West" },
  { deg: 270, name: "West" },
  { deg: 315, name: "North-West" },
] as const;

// from_station: drops at 1.6 / 2.4 / 3.2 km. to_station: pickups at 2.8 / 2.3 / 1.8 km,
// close together so the pickup leg stays under MAX_TO_STATION_WAIT_MIN.
type Spread = Record<TripDirection, Array<{ km: number; dDeg: number }>>;
const SPREAD: Spread = {
  from_station: [
    { km: 1.6, dDeg: 0 },
    { km: 2.4, dDeg: 4 },
    { km: 3.2, dDeg: -3 },
  ],
  to_station: [
    { km: 2.8, dDeg: 0 },
    { km: 2.3, dDeg: 3 },
    { km: 1.8, dDeg: -2 },
  ],
};
// Last resort when road geometry pushes a detour past 1.3×: tight line on the heading.
const TIGHT: Spread = {
  from_station: [
    { km: 1.8, dDeg: 0 },
    { km: 2.2, dDeg: 1 },
    { km: 2.6, dDeg: -1 },
  ],
  to_station: [
    { km: 2.4, dDeg: 0 },
    { km: 2.1, dDeg: 1 },
    { km: 1.8, dDeg: -1 },
  ],
};

const NAMES = [
  "Aarav", "Bhavna", "Chetan", "Deepa", "Omkar", "Sneha", "Pratik", "Tanvi",
  "Nikhil", "Gauri", "Siddharth", "Rutuja", "Kunal", "Meera", "Yash", "Isha",
  "Aditya", "Pooja", "Rohan", "Shruti", "Vivek", "Ananya", "Harsh", "Kavya",
  "Manasi", "Tejas", "Riya", "Saurabh", "Neha", "Amol", "Prachi", "Ketan",
];
const LANGS: Language[] = ["Marathi", "Hindi", "English"];

type Point = { name: string; lat: number; lng: number };

function placeFor(
  station: Station,
  landmarks: Point[],
  headingDeg: number,
  km: number,
  fallbackLabel: string,
  snap: boolean
): Point {
  const target = destinationPoint(station, km * 1000, headingDeg);
  if (snap) {
    let best: Point | null = null;
    let bestKm = 0.6; // only a landmark within 600 m of the target point
    for (const lm of landmarks) {
      const d = haversineKm(target, lm);
      if (d < bestKm) {
        bestKm = d;
        best = lm;
      }
    }
    if (best) return best;
  }
  return { name: fallbackLabel, lat: target.lat, lng: target.lng };
}

function buildGroup(
  station: Station,
  stIdx: number,
  headingIdx: number,
  direction: TripDirection,
  landmarks: Point[],
  snap: boolean,
  now: number,
  spread: Spread = SPREAD
): Array<Omit<TripRequest, "id">> {
  const h = HEADINGS[headingIdx]!;
  const used = new Set<string>();
  return spread[direction].map((sp, i) => {
    const label = `${station.name} ${h.name} ${["Colony", "Chowk", "Nagar"][i]}`;
    let pt = placeFor(station, landmarks, (h.deg + sp.dDeg + 360) % 360, sp.km, label, snap);
    if (used.has(pt.name)) pt = placeFor(station, [], (h.deg + sp.dDeg + 360) % 360, sp.km, label, false);
    used.add(pt.name);
    const legs = direction === "from_station" ? [station, pt] : [pt, station];
    const directKm = Number(
      Math.max(0.6, roadRoute(legs).km || haversineKm(station, pt) * CONFIG.ROAD_FACTOR).toFixed(2)
    );
    // Stride 7 is coprime with NAMES.length (32): names don't repeat in lockstep across stations.
    const n = (stIdx * 13 + headingIdx * 3 + (direction === "to_station" ? 1 : 0)) * 7 + i * 11;
    return {
      riderId: `sim-route-${station.id}-${direction}-${h.deg}-${i}`,
      firstName: NAMES[n % NAMES.length]!,
      stationId: station.id,
      direction,
      destinationName: pt.name,
      locality: station.name,
      lat: Number(pt.lat.toFixed(5)),
      lng: Number(pt.lng.toFixed(5)),
      directKm,
      readyAt: now,
      flexMinutes: 15,
      luggage: "none",
      preferences: [],
      language: LANGS[n % LANGS.length]!,
      confirmationText:
        direction === "from_station" ? `Simulated ride to ${pt.name}` : `Simulated pickup at ${pt.name}`,
      status: "waiting",
      poolId: null,
      rawInput: `Sample ${direction === "from_station" ? "drop" : "pickup"}: ${pt.name}`,
      isSimulated: true,
      onTrain: false,
      createdAt: now,
    };
  });
}

/** Inserts one group, runs the matcher, returns the formed pool id (or null). */
async function formGroup(
  station: Station,
  riders: Array<Omit<TripRequest, "id">>
): Promise<string | null> {
  const db = getAdminDb();
  const batch = db.batch();
  const ids: string[] = [];
  for (const r of riders) {
    const ref = db.collection("tripRequests").doc();
    ids.push(ref.id);
    batch.set(ref, r);
  }
  await batch.commit();

  await runMatching(station.id, { aiReview: false });

  const open = await db
    .collection("pools")
    .where("stationId", "==", station.id)
    .where("status", "==", "open")
    .get();
  const mine = open.docs.find((d) => {
    const p = d.data() as Pool;
    return p.members.some((m) => ids.includes(m.requestId));
  });
  // Remove this group's riders that didn't end up in the pool (all of them if none
  // formed) so they don't linger as waiting riders or get matched against the next group.
  const pooled = new Set(mine ? (mine.data() as Pool).members.map((m) => m.requestId) : []);
  const leftovers = ids.filter((id) => !pooled.has(id));
  if (leftovers.length > 0) {
    const cleanup = db.batch();
    for (const id of leftovers) cleanup.delete(db.collection("tripRequests").doc(id));
    await cleanup.commit();
  }
  return mine ? mine.id : null;
}

export async function loadRoutePools(options: { stationIds?: string[] } = {}): Promise<{
  stations: number;
  routes: number;
  poolsFormed: number;
  missing: string[];
}> {
  await ensureSeedData();
  const db = getAdminDb();
  const now = Date.now();
  const stations = options.stationIds
    ? OPEN_STATIONS.filter((s) => options.stationIds!.includes(s.id))
    : OPEN_STATIONS;

  let poolsFormed = 0;
  const missing: string[] = [];
  const queue = stations.map((s) => ({ s, idx: OPEN_STATIONS.indexOf(s) }));

  const worker = async () => {
    while (queue.length > 0) {
      const item = queue.shift();
      if (!item) break;
      const { s: station, idx: stIdx } = item;
      const landmarks: Point[] = landmarksNear(station, 1.2, 4, 1.3).map((l) => ({
        name: l.name,
        lat: l.lat,
        lng: l.lng,
      }));

      let k = 0;
      for (const direction of ["from_station", "to_station"] as TripDirection[]) {
        for (let hi = 0; hi < HEADINGS.length; hi++) {
          // Real place names first; exact on-heading points if the matcher rejects them.
          let poolId = await formGroup(station, buildGroup(station, stIdx, hi, direction, landmarks, true, now));
          if (!poolId) {
            poolId = await formGroup(station, buildGroup(station, stIdx, hi, direction, landmarks, false, now));
          }
          if (!poolId) {
            poolId = await formGroup(station, buildGroup(station, stIdx, hi, direction, landmarks, false, now, TIGHT));
          }
          if (!poolId) {
            missing.push(`${station.id}:${direction}:${HEADINGS[hi]!.name}`);
            continue;
          }

          // Advance so it persists: booked (awaiting driver); every 4th in_trip with a driver.
          const ref = db.collection("pools").doc(poolId);
          const pool = (await ref.get()).data() as Pool;
          const inTrip = k++ % 4 === 3;
          const batch = db.batch();
          batch.update(ref, {
            status: inTrip ? "in_trip" : "booked",
            confirmations: 2,
            bookedAt: now,
            updatedAt: now,
            ...(inTrip
              ? {
                  driverId: `sim-drv-${station.id}-${poolId.slice(0, 4)}`,
                  driverName: ["Santosh Jadhav", "Vikas More", "Rahul Pawar", "Anil Shinde"][hi % 4],
                  driverPlate: `MH12${String.fromCharCode(65 + (hi % 26))}${String.fromCharCode(66 + (stIdx % 24))}${String(1000 + ((stIdx * 37 + hi * 11) % 9000))}`,
                  plateVerified: true,
                }
              : {}),
          });
          for (const m of pool.members) {
            batch.update(db.collection("tripRequests").doc(m.requestId), {
              status: "pooled",
              poolId,
            });
          }
          await batch.commit();
          poolsFormed += 1;
        }
      }
    }
  };

  await Promise.all(Array.from({ length: 6 }, worker));
  return {
    stations: stations.length,
    routes: stations.length * HEADINGS.length * 2,
    poolsFormed,
    missing,
  };
}
