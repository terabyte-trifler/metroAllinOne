import { istHour } from "./geo";
import type {
  ParkingBooking,
  ParkingReport,
  ParkingSpace,
  VehicleType,
} from "./types";

export type AvailabilityStatus = "available" | "filling" | "full" | "unknown";
export type ConfidenceLabel = "High" | "Medium" | "Low";

export interface ParkingAvailabilityEstimate {
  totalSlots: number;
  bookedNow: number;
  likelyFree: number;
  status: AvailabilityStatus;
  confidence: number;
  confidenceLabel: ConfidenceLabel;
  basis: string;
  lastCheckedAt: number | null;
  stale: boolean;
  conflict: boolean;
  recentReports: ParkingReport[];
}

export interface StationParkingDemand {
  hourlyPct: number[]; // 24 hours (0..100)
  peakHour: number;
  peakPct: number;
  quietHour: number;
  quietPct: number;
  next3Hours: Array<{ hour: number; pct: number }>;
}

/**
 * Computes parking space availability & confidence score 0–100 per §6.11.
 */
export function estimateParkingAvailability(params: {
  space: ParkingSpace;
  vehicle: VehicleType;
  bookings: ParkingBooking[];
  reports: ParkingReport[];
  now?: number;
}): ParkingAvailabilityEstimate {
  const now = params.now ?? Date.now();
  const { space, vehicle } = params;
  const total =
    vehicle === "car" ? space.carSlots || 0 : space.twoWheelerSlots || 0;

  const booked = params.bookings.filter(
    (b) =>
      b.spaceId === space.id &&
      b.vehicleType === vehicle &&
      b.status !== "cancelled" &&
      b.startsAt <= now &&
      b.endsAt > now
  ).length;

  const hasHistory =
    Array.isArray(space.usualOccupancy) && space.usualOccupancy.length === 24;
  const hourNow = istHour(now);
  const usual = hasHistory ? space.usualOccupancy![hourNow] ?? 0.5 : 0.5;

  const recentReports = params.reports
    .filter(
      (r) =>
        r.spaceId === space.id &&
        r.vehicleType === vehicle &&
        now - r.createdAt <= 180 * 60_000 &&
        r.createdAt <= now + 60_000
    )
    .sort((a, b) => b.createdAt - a.createdAt);

  if (total <= 0) {
    return {
      totalSlots: 0,
      bookedNow: 0,
      likelyFree: 0,
      status: "unknown",
      confidence: 10,
      confidenceLabel: "Low",
      basis: "No slots listed for this vehicle type",
      lastCheckedAt: null,
      stale: false,
      conflict: false,
      recentReports: [],
    };
  }

  // Case 1: No reports in last 180 min
  if (recentReports.length === 0) {
    const taken = Math.min(
      total,
      Math.max(booked, Math.round(total * usual))
    );
    const likelyFree = Math.max(0, total - taken);
    const shareTaken = taken / total;
    const status: AvailabilityStatus =
      shareTaken >= 0.95
        ? "full"
        : shareTaken >= 0.7
          ? "filling"
          : "available";
    const confidence = hasHistory ? 35 : 20;
    const basis = hasHistory
      ? `No recent reports: estimated from how full it usually is at this hour (and ${booked} app bookings)`
      : "No reports or history yet";

    return {
      totalSlots: total,
      bookedNow: booked,
      likelyFree,
      status,
      confidence,
      confidenceLabel: "Low",
      basis,
      lastCheckedAt: null,
      stale: false,
      conflict: false,
      recentReports: [],
    };
  }

  // Case 2: With crowd/owner reports
  const latest = recentReports[0]!;
  const latestAgeMin = Math.max(0, (now - latest.createdAt) / 60_000);
  const stale = latestAgeMin > 60;

  const window30 = recentReports.filter(
    (r) => latest.createdAt - r.createdAt <= 30 * 60_000
  );
  const hasFree = window30.some((r) => r.level === "free");
  const hasFull = window30.some((r) => r.level === "full");
  const conflict = hasFree && hasFull;

  const agreeing = window30.filter((r) => r.level === latest.level).length;
  const hasOwner = window30.some((r) => r.byOwner);

  let weightedShareSum = 0;
  let weightTotal = 0;
  for (const r of recentReports) {
    const ageMin = Math.max(0, (now - r.createdAt) / 60_000);
    const w = Math.pow(0.5, ageMin / 25) * (r.byOwner ? 1.5 : 1);
    const repShare =
      typeof r.freeSlots === "number" && r.freeSlots !== null
        ? Math.max(0, Math.min(1, 1 - r.freeSlots / total))
        : r.level === "free"
          ? 0.25
          : r.level === "filling"
            ? 0.75
            : 1.0;
    weightedShareSum += w * repShare;
    weightTotal += w;
  }

  const reportedShare =
    weightTotal > 0 ? weightedShareSum / weightTotal : usual;
  const freshness = Math.pow(0.5, latestAgeMin / 25);
  const shareTaken = Math.max(
    reportedShare * freshness + usual * (1 - freshness),
    booked / total
  );

  const taken = Math.min(total, Math.round(shareTaken * total));
  const likelyFree = Math.max(0, total - taken);

  const status: AvailabilityStatus = conflict
    ? "unknown"
    : shareTaken >= 0.95
      ? "full"
      : shareTaken >= 0.7
        ? "filling"
        : "available";

  const rawConf =
    35 +
    55 * freshness +
    (agreeing >= 2 ? 10 : 0) +
    (hasOwner ? 5 : 0) -
    (conflict ? 30 : 0);
  const confidence = Math.max(10, Math.min(98, Math.round(rawConf)));
  const confidenceLabel: ConfidenceLabel =
    confidence >= 70 ? "High" : confidence >= 45 ? "Medium" : "Low";

  const ageRounded = Math.max(1, Math.round(latestAgeMin));
  let basis: string;
  if (conflict) {
    basis = "Conflicting reports in the last 30 min: check before you go";
  } else if (stale) {
    basis = `Last report ${ageRounded} min ago: may have changed since`;
  } else {
    const who =
      recentReports.length === 1 && latest.byOwner
        ? "the owner"
        : recentReports.length === 1
          ? "1 person"
          : `${recentReports.length} people`;
    basis = `Reported by ${who} ${ageRounded} min ago`;
  }

  return {
    totalSlots: total,
    bookedNow: booked,
    likelyFree,
    status,
    confidence,
    confidenceLabel,
    basis,
    lastCheckedAt: latest.createdAt,
    stale,
    conflict,
    recentReports: recentReports.slice(0, 4),
  };
}

/**
 * Capacity-weighted station-wide hourly demand analytics (§6.11).
 */
export function computeStationDemand(
  spaces: ParkingSpace[],
  now = Date.now()
): StationParkingDemand | null {
  const withHistory = spaces.filter(
    (s) =>
      s.published &&
      Array.isArray(s.usualOccupancy) &&
      s.usualOccupancy.length === 24 &&
      (s.twoWheelerSlots || 0) + (s.carSlots || 0) > 0
  );

  if (withHistory.length === 0) return null;

  const hourlyPct = new Array<number>(24).fill(0);
  let totalCap = 0;

  for (const s of withHistory) {
    const cap = (s.twoWheelerSlots || 0) + (s.carSlots || 0);
    totalCap += cap;
    for (let h = 0; h < 24; h++) {
      hourlyPct[h]! += cap * (s.usualOccupancy![h] ?? 0.5);
    }
  }

  for (let h = 0; h < 24; h++) {
    hourlyPct[h] = Math.round((hourlyPct[h]! / totalCap) * 100);
  }

  // Peak and quiet hour within 06–23 h (§6.11)
  let peakHour = 9;
  let quietHour = 6;
  for (let h = 6; h <= 23; h++) {
    if (hourlyPct[h]! > hourlyPct[peakHour]!) peakHour = h;
    if (hourlyPct[h]! < hourlyPct[quietHour]!) quietHour = h;
  }

  const curHour = istHour(now);
  const next3Hours = [0, 1, 2].map((off) => {
    const h = (curHour + off) % 24;
    return { hour: h, pct: hourlyPct[h]! };
  });

  return {
    hourlyPct,
    peakHour,
    peakPct: hourlyPct[peakHour]!,
    quietHour,
    quietPct: hourlyPct[quietHour]!,
    next3Hours,
  };
}
