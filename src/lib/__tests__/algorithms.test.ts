import test from "node:test";
import assert from "node:assert/strict";
import { CONFIG } from "../config";
import { bearingDeg, destinationPoint, haversineM, headingGapDeg, roadFallbackKm } from "../geo";
import { computeFairSplit, soloFare } from "../fare";
import { evaluateCandidate, shouldBookPool } from "../matching";
import type { TripRequest } from "../types";

const STATION = { lat: 18.59239, lng: 73.73736 };

test("bearingDeg and headingGapDeg wrap cleanly around 360°", () => {
  const northWest = destinationPoint(STATION, 1500, 350);
  const northEast = destinationPoint(STATION, 1500, 10);
  const b1 = bearingDeg(STATION, northWest);
  const b2 = bearingDeg(STATION, northEast);
  assert.ok(b1 > 345 && b1 < 355);
  assert.ok(b2 > 5 && b2 < 15);
  const gap = headingGapDeg(b1, b2);
  assert.ok(Math.abs(gap - 20) < 0.5);
  assert.equal(headingGapDeg(359, 1), 2);
  assert.equal(headingGapDeg(1, 359), 2);
});

test("SRS §6.4 worked example: A (2.0 km at 40°) + B (3.0 km at 50°) fair split", () => {
  const pA = destinationPoint(STATION, (2.0 / CONFIG.ROAD_FACTOR) * 1000, 40);
  const pB = destinationPoint(STATION, (3.0 / CONFIG.ROAD_FACTOR) * 1000, 50);

  const leg1 = Number(roadFallbackKm(STATION, pA).toFixed(2)); // 2.00 km (2-dp legKm per §6.7)
  const leg2 = Number(roadFallbackKm(pA, pB).toFixed(2)); // 1.09 km
  assert.equal(leg1, 2.0);
  assert.equal(leg2, 1.09);

  const split = computeFairSplit({
    directKms: [2.0, 3.0],
    stretches: [
      { km: leg1, aboardIndices: [0, 1] },
      { km: leg2, aboardIndices: [1] },
    ],
  });

  assert.equal(split.total, 91);
  assert.equal(soloFare(2.0), 60);
  assert.equal(soloFare(3.0), 75);
  assert.equal(split.riders[0].share, 38);
  assert.equal(split.riders[1].share, 53);
  assert.equal(split.riders[0].savingPct, 37);
  assert.equal(split.riders[1].savingPct, 29);
  assert.equal(split.riders[0].share + split.riders[1].share, split.total);
});

test("computeFairSplit gives leftover rupee to last rider and respects meter reading", () => {
  const split = computeFairSplit({
    directKms: [2.0, 2.0, 2.0],
    stretches: [{ km: 2.0, aboardIndices: [0, 1, 2] }],
    meterFare: 100,
  });

  assert.equal(split.total, 100);
  assert.deepEqual(
    split.riders.map((r) => r.share),
    [33, 33, 34]
  );
  const sum = split.riders.reduce((acc, r) => acc + r.share, 0);
  assert.equal(sum, 100);
});

test("parking radius constant is 500 m", () => {
  const inside = destinationPoint(STATION, 480, 90);
  const outside = destinationPoint(STATION, 540, 90);
  assert.ok(haversineM(STATION, inside) <= CONFIG.PARK_RADIUS_M);
  assert.ok(haversineM(STATION, outside) > CONFIG.PARK_RADIUS_M);
});

test("evaluateCandidate passes A+B and rejects A+B+C at 1.39× detour (§6.4)", () => {
  const pA = destinationPoint(STATION, (2.0 / CONFIG.ROAD_FACTOR) * 1000, 40);
  const pB = destinationPoint(STATION, (3.0 / CONFIG.ROAD_FACTOR) * 1000, 50);
  const pC = destinationPoint(STATION, (3.2 / CONFIG.ROAD_FACTOR) * 1000, 75);
  const now = Date.now();

  const mkReq = (
    id: string,
    name: string,
    pt: { lat: number; lng: number },
    directKm: number
  ): TripRequest => ({
    id,
    riderId: `u-${id}`,
    firstName: name,
    stationId: "wipro-circle",
    direction: "from_station",
    destinationName: name,
    lat: pt.lat,
    lng: pt.lng,
    directKm,
    readyAt: now,
    flexMinutes: 10,
    luggage: "none",
    preferences: [],
    language: "English",
    confirmationText: "ok",
    status: "waiting",
    rawInput: name,
    isSimulated: false,
    createdAt: now,
  });

  const reqA = mkReq("a", "RiderA", pA, 2.0);
  const reqB = mkReq("b", "RiderB", pB, 3.0);
  const reqC = mkReq("c", "RiderC", pC, 3.2);

  const ab = evaluateCandidate(STATION, [reqA, reqB], roadFallbackKm);
  assert.equal(ab.passed, true);
  assert.ok(ab.numbers.driverRsPerKm >= ab.numbers.soloRsPerKm);

  const abc = evaluateCandidate(STATION, [reqA, reqB, reqC], roadFallbackKm);
  assert.equal(abc.passed, false);
  assert.match(abc.failReason || "", /exceeds 30% limit \(1\.39×\)/);
});

test("shouldBookPool triggers on 3 riders, 2-rider wait (+surge), and closing window", () => {
  const now = Date.now();
  const baseReq = { readyAt: now + 600_000, flexMinutes: 10 };

  assert.equal(
    shouldBookPool(
      { members: [{} as never, {} as never, {} as never], createdAt: now },
      [baseReq, baseReq, baseReq],
      false,
      now
    ).book,
    true
  );

  // 2 riders after 4 min: books normally, waits during surge (needs 6 min)
  const fourMinAgo = now - 4 * 60_000;
  assert.equal(
    shouldBookPool(
      { members: [{} as never, {} as never], createdAt: fourMinAgo },
      [baseReq, baseReq],
      false,
      now
    ).book,
    true
  );
  assert.equal(
    shouldBookPool(
      { members: [{} as never, {} as never], createdAt: fourMinAgo },
      [baseReq, baseReq],
      true,
      now
    ).book,
    false
  );
});
