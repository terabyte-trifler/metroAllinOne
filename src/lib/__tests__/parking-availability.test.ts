import test from "node:test";
import assert from "node:assert/strict";
import {
  computeStationDemand,
  estimateParkingAvailability,
} from "../parking-availability";
import type { ParkingReport, ParkingSpace } from "../types";

const NOW = 1_765_000_000_000;

function makeSpace(overrides: Partial<ParkingSpace> = {}): ParkingSpace {
  return {
    id: "sp-1",
    ownerId: "owner-1",
    stationId: "wipro-circle",
    lat: 18.5924,
    lng: 73.7399,
    geohash: "tek9",
    address: "Near Metro",
    twoWheelerSlots: 10,
    carSlots: 2,
    covered: true,
    gated: true,
    securityNotes: "",
    concerns: [],
    listingTitle: "Test Space",
    listingText: "Test",
    price2wHr: 8,
    priceCarHr: 25,
    photoPath: null,
    usualOccupancy: new Array<number>(24).fill(0.4),
    permissionConfirmed: true,
    published: true,
    isSimulated: false,
    createdAt: NOW - 86_400_000,
    ...overrides,
  };
}

function makeReport(overrides: Partial<ParkingReport>): ParkingReport {
  return {
    id: "rep-1",
    spaceId: "sp-1",
    stationId: "wipro-circle",
    vehicleType: "two_wheeler",
    level: "free",
    freeSlots: null,
    userId: "u-1",
    byOwner: false,
    isSimulated: false,
    createdAt: NOW - 2 * 60_000,
    ...overrides,
  };
}

test("no recent reports falls back to usualOccupancy pattern with Low confidence", () => {
  const est = estimateParkingAvailability({
    space: makeSpace(),
    vehicle: "two_wheeler",
    bookings: [],
    reports: [],
    now: NOW,
  });
  assert.equal(est.confidence, 35);
  assert.equal(est.confidenceLabel, "Low");
  assert.equal(est.likelyFree, 6);
});

test("fresh agreeing reports produce High confidence", () => {
  const est = estimateParkingAvailability({
    space: makeSpace(),
    vehicle: "two_wheeler",
    bookings: [],
    reports: [
      makeReport({ id: "r1", level: "free", byOwner: true, createdAt: NOW - 2 * 60_000 }),
      makeReport({ id: "r2", level: "free", byOwner: false, createdAt: NOW - 5 * 60_000 }),
    ],
    now: NOW,
  });
  assert.ok(est.confidence >= 70);
  assert.equal(est.confidenceLabel, "High");
  assert.equal(est.status, "available");
});

test("stale (>60 min) and conflicting (free + full within 30 min) reports are flagged", () => {
  const staleEst = estimateParkingAvailability({
    space: makeSpace(),
    vehicle: "two_wheeler",
    bookings: [],
    reports: [makeReport({ createdAt: NOW - 75 * 60_000 })],
    now: NOW,
  });
  assert.equal(staleEst.stale, true);
  assert.equal(staleEst.confidenceLabel, "Low");

  const conflictEst = estimateParkingAvailability({
    space: makeSpace(),
    vehicle: "two_wheeler",
    bookings: [],
    reports: [
      makeReport({ id: "c1", level: "free", createdAt: NOW - 4 * 60_000 }),
      makeReport({ id: "c2", level: "full", createdAt: NOW - 12 * 60_000 }),
    ],
    now: NOW,
  });
  assert.equal(conflictEst.conflict, true);
  assert.equal(conflictEst.status, "unknown");
});

test("computeStationDemand weights hourly occupancy by total slot capacity", () => {
  const bigLot = makeSpace({
    id: "big",
    twoWheelerSlots: 90,
    carSlots: 0,
    usualOccupancy: new Array<number>(24).fill(0.8),
  });
  const smallSpot = makeSpace({
    id: "small",
    twoWheelerSlots: 10,
    carSlots: 0,
    usualOccupancy: new Array<number>(24).fill(0.2),
  });
  const demand = computeStationDemand([bigLot, smallSpot], NOW);
  assert.ok(demand !== null);
  // (90*0.8 + 10*0.2) / 100 = 0.74 -> 74%
  assert.equal(demand.hourlyPct[10], 74);
});
