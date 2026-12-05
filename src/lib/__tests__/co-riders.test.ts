import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCoRiders, CO_RIDER_LEVELS } from "../co-riders";
import { destinationPoint } from "../geo";
import { buildCandidatesForDirection } from "../matching";
import { OPEN_STATIONS } from "../metro-stations";
import { roadDistances, roadRoute } from "../road-route";
import type { TripDirection, TripRequest } from "../types";

// Mirrors addCoRiders' retry ladder without Firestore: for each level, does the matcher
// build a passing candidate that contains the real rider? Every open station × 8 headings
// × both directions × 3 trip lengths.
test("co-riders give every route a pool that passes the matcher's win conditions", () => {
  const now = Date.parse("2026-12-05T09:00:00Z");
  const misses: string[] = [];
  let total = 0;
  let levelHist = new Array<number>(CO_RIDER_LEVELS).fill(0);

  for (const station of OPEN_STATIONS) {
    for (let h = 0; h < 360; h += 45) {
      for (const direction of ["from_station", "to_station"] as TripDirection[]) {
        for (const km of [0.8, 2.2, 4.5]) {
          total++;
          const pt = destinationPoint(station, km * 1000, h + 7);
          const legs = direction === "from_station" ? [station, pt] : [pt, station];
          const primary: TripRequest = {
            id: "primary",
            riderId: "real-rider",
            firstName: "Asha",
            stationId: station.id,
            direction,
            destinationName: "Test place",
            locality: "",
            lat: Number(pt.lat.toFixed(5)),
            lng: Number(pt.lng.toFixed(5)),
            directKm: Math.max(0.4, roadRoute(legs).km),
            readyAt: now,
            flexMinutes: 10,
            luggage: "none",
            preferences: [],
            language: "English",
            confirmationText: "",
            status: "waiting",
            poolId: null,
            rawInput: "",
            isSimulated: false,
            onTrain: false,
            createdAt: now,
          };

          let pooledAt = -1;
          for (let level = 0; level < CO_RIDER_LEVELS && pooledAt < 0; level++) {
            const sims = buildCoRiders(station, primary, level, now).map((r, i) => ({
              ...r,
              id: `sim-${i}`,
            }));
            const riders = [primary, ...sims];
            const { passing } = buildCandidatesForDirection(
              station,
              riders,
              roadDistances([station, ...riders])
            );
            if (passing.some((c) => c.orderedRequests.some((r) => r.id === "primary"))) {
              pooledAt = level;
            }
          }
          if (pooledAt < 0) misses.push(`${station.id}:${direction}:${h}°:${km}km`);
          else levelHist[pooledAt]!++;
        }
      }
    }
  }
  console.log(`co-riders: ${total - misses.length}/${total} routes pooled; by level ${levelHist.join("/")}`);
  if (misses.length) console.log("misses:", misses.slice(0, 20).join(", "));
  assert.ok(misses.length / total < 0.01, `${misses.length}/${total} routes found no pool`);
});
