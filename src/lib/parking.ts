import { CONFIG, PRICE_BANDS } from "./config";
import { haversineM } from "./geo";
import {
  estimateParkingAvailability,
  type ParkingAvailabilityEstimate,
} from "./parking-availability";
import type {
  LatLng,
  ParkingBooking,
  ParkingReport,
  ParkingSpace,
  Station,
  VehicleType,
} from "./types";
import { getWalkGraph, walkRoute } from "./walk";

export function clampHourlyPrice(
  vehicle: VehicleType,
  rawPrice?: number | null
): number {
  if (vehicle === "car") {
    const def = 25;
    const val =
      typeof rawPrice === "number" && Number.isFinite(rawPrice)
        ? Math.round(rawPrice)
        : def;
    return Math.max(
      PRICE_BANDS.CAR_MIN_HR,
      Math.min(PRICE_BANDS.CAR_MAX_HR, val)
    );
  }
  const def = 8;
  const val =
    typeof rawPrice === "number" && Number.isFinite(rawPrice)
      ? Math.round(rawPrice)
      : def;
  return Math.max(
    PRICE_BANDS.TWO_WHEELER_MIN_HR,
    Math.min(PRICE_BANDS.TWO_WHEELER_MAX_HR, val)
  );
}

export function computeParkingTotal(
  ratePerHr: number,
  startsAt: number,
  endsAt: number
): number {
  const hours = (endsAt - startsAt) / 3_600_000;
  return Math.round(ratePerHr * Math.max(1, Math.ceil(hours)));
}

export function checkSpaceLocation(
  station: LatLng,
  lat?: number | null,
  lng?: number | null
): { ok: boolean; distanceM: number; error?: string } {
  if (
    typeof lat !== "number" ||
    typeof lng !== "number" ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    (Math.abs(lat) < 1e-5 && Math.abs(lng) < 1e-5)
  ) {
    return {
      ok: false,
      distanceM: Number.POSITIVE_INFINITY,
      error:
        "Drop a pin on the map (or paste a Google Maps link) to mark your parking space.",
    };
  }

  const distanceM = Math.round(haversineM(station, { lat, lng }));
  if (distanceM > CONFIG.PARK_RADIUS_M) {
    return {
      ok: false,
      distanceM,
      error: `That spot is ${distanceM} m from metro. Parking must be within ${CONFIG.PARK_RADIUS_M} m of the station.`,
    };
  }

  return { ok: true, distanceM };
}

export function countWindowClashes(
  bookings: ParkingBooking[],
  spaceId: string,
  vehicle: VehicleType,
  startsAt: number,
  endsAt: number
): number {
  let clashes = 0;
  for (const b of bookings) {
    if (b.spaceId !== spaceId) continue;
    if (b.vehicleType !== vehicle) continue;
    if (b.status === "cancelled") continue;
    if (startsAt < b.endsAt && b.startsAt < endsAt) {
      clashes += 1;
    }
  }
  return clashes;
}

export interface RankedParkingResult {
  space: ParkingSpace;
  ratePerHr: number;
  totalPrice: number;
  straightM: number;
  walkM: number;
  freeForWindow: number;
  score: number;
  availability: ParkingAvailabilityEstimate;
}

/**
 * Filters and ranks parking spaces within 500 m per §6.10.
 */
export function rankParkingSpaces(params: {
  station: Station;
  spaces: ParkingSpace[];
  bookings: ParkingBooking[];
  reports: ParkingReport[];
  vehicle: VehicleType;
  startsAt: number;
  endsAt: number;
  needsCovered?: boolean;
  limit?: number;
  now?: number;
}): RankedParkingResult[] {
  const {
    station,
    spaces,
    bookings,
    reports,
    vehicle,
    startsAt,
    endsAt,
    needsCovered = false,
    limit = 5,
    now = Date.now(),
  } = params;

  const walkGraph = getWalkGraph();

  const eligible: Array<{
    space: ParkingSpace;
    ratePerHr: number;
    totalPrice: number;
    straightM: number;
    walkM: number;
    freeForWindow: number;
    availability: ParkingAvailabilityEstimate;
  }> = [];

  for (const space of spaces) {
    if (!space.published) continue;
    if (space.stationId !== station.id) continue;
    if (needsCovered && !space.covered) continue;

    const slots =
      vehicle === "car" ? space.carSlots || 0 : space.twoWheelerSlots || 0;
    if (slots <= 0) continue;

    const straightM = Math.round(haversineM(station, space));
    if (straightM > CONFIG.PARK_RADIUS_M) continue;

    const clashes = countWindowClashes(
      bookings,
      space.id,
      vehicle,
      startsAt,
      endsAt
    );
    const freeForWindow = slots - clashes;
    if (freeForWindow <= 0) continue;

    const walked = walkRoute(walkGraph, space, station, 1500);
    const walkM = walked ? walked.m : Math.round(straightM * 1.3);

    const ratePerHr =
      vehicle === "car" ? space.priceCarHr : space.price2wHr;
    const totalPrice = computeParkingTotal(ratePerHr, startsAt, endsAt);

    const availability = estimateParkingAvailability({
      space,
      vehicle,
      bookings,
      reports,
      now,
    });

    eligible.push({
      space,
      ratePerHr,
      totalPrice,
      straightM,
      walkM,
      freeForWindow,
      availability,
    });
  }

  if (eligible.length === 0) return [];

  const minPrice = Math.min(...eligible.map((e) => e.ratePerHr));
  const maxPrice = Math.max(...eligible.map((e) => e.ratePerHr));
  const minWalk = Math.min(...eligible.map((e) => e.walkM));
  const maxWalk = Math.max(...eligible.map((e) => e.walkM));

  const norm = (val: number, lo: number, hi: number) =>
    hi > lo ? (val - lo) / (hi - lo) : 0;

  const ranked: RankedParkingResult[] = eligible.map((item) => {
    const normPrice = norm(item.ratePerHr, minPrice, maxPrice);
    const normWalk = norm(item.walkM, minWalk, maxWalk);
    const shelterBonus = item.space.covered || item.space.gated ? 1 : 0;
    const fullness =
      item.availability.status === "full"
        ? 0.8
        : item.availability.status === "filling"
          ? 0.3
          : item.availability.status === "unknown"
            ? 0.2
            : 0;
    const score =
      0.5 * normPrice +
      0.4 * normWalk -
      0.1 * shelterBonus +
      fullness * (item.availability.confidence / 100);

    return {
      ...item,
      score: Number(score.toFixed(4)),
    };
  });

  ranked.sort((a, b) => a.score - b.score || a.walkM - b.walkM);
  return ranked.slice(0, limit);
}
