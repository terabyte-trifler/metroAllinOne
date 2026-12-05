import { CONFIG } from "./config";
import { computeFairSplit, type StretchSpec } from "./fare";
import { bearingDeg, headingGapDeg } from "./geo";
import type {
  LatLng,
  Pool,
  PoolMember,
  TripDirection,
  TripRequest,
} from "./types";

export type DistanceFn = (a: LatLng, b: LatLng) => number;

export interface CandidateNumbers {
  routeKm: number;
  estFare: number;
  maxDetour: number;
  minSavingPct: number;
  driverRsPerKm: number;
  soloRsPerKm: number;
  totalSavingRs: number;
  [key: string]: number | string | boolean;
}

export interface EvaluatedCandidate {
  key: string;
  direction: TripDirection;
  orderedRequests: TripRequest[];
  stretches: StretchSpec[];
  members: PoolMember[];
  passed: boolean;
  failReason: string | null;
  numbers: CandidateNumbers;
}

export interface RejectedCandidate {
  key: string;
  requestIds: string[];
  riderNames: string[];
  reason: string;
  numbers: Record<string, number | string | boolean>;
  isSimulated: boolean;
}

function permutations<T>(arr: T[]): T[][] {
  if (arr.length <= 1) return [arr];
  if (arr.length === 2) {
    return [
      [arr[0]!, arr[1]!],
      [arr[1]!, arr[0]!],
    ];
  }
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i++) {
    const head = arr[i]!;
    const rest = [...arr.slice(0, i), ...arr.slice(i + 1)];
    for (const tail of permutations(rest)) {
      out.push([head, ...tail]);
    }
  }
  return out;
}

export function buildStretchesForOrder(
  station: LatLng,
  ordered: TripRequest[],
  direction: TripDirection,
  distFn: DistanceFn
): StretchSpec[] {
  const n = ordered.length;
  const stretches: StretchSpec[] = [];

  if (direction === "from_station") {
    for (let s = 0; s < n; s++) {
      const fromPt = s === 0 ? station : ordered[s - 1]!;
      const toPt = ordered[s]!;
      const km = Math.max(0.05, distFn(fromPt, toPt));
      const aboardIndices: number[] = [];
      for (let i = s; i < n; i++) aboardIndices.push(i);
      stretches.push({ km, aboardIndices });
    }
  } else {
    // to_station: pickups 0 -> 1 -> ... -> n-1 -> station; rider i rides stretches i..n-1 (§6.3)
    for (let s = 0; s < n; s++) {
      const fromPt = ordered[s]!;
      const toPt = s === n - 1 ? station : ordered[s + 1]!;
      const km = Math.max(0.05, distFn(fromPt, toPt));
      const aboardIndices: number[] = [];
      for (let i = 0; i <= s; i++) aboardIndices.push(i);
      stretches.push({ km, aboardIndices });
    }
  }

  return stretches;
}

/**
 * Evaluates a candidate group (2 or 3 riders) in its shortest stop order against §6.3 win conditions.
 */
export function evaluateCandidate(
  station: LatLng,
  requests: TripRequest[],
  distFn: DistanceFn
): EvaluatedCandidate {
  const direction = requests[0]!.direction;
  const key = [...requests]
    .map((r) => r.id)
    .sort()
    .join("+");

  const perms = permutations(requests);
  let bestOrder = perms[0]!;
  let bestStretches = buildStretchesForOrder(station, bestOrder, direction, distFn);
  let bestRouteKm = bestStretches.reduce((sum, s) => sum + s.km, 0);

  for (let p = 1; p < perms.length; p++) {
    const order = perms[p]!;
    const st = buildStretchesForOrder(station, order, direction, distFn);
    const rKm = st.reduce((sum, s) => sum + s.km, 0);
    if (rKm < bestRouteKm) {
      bestRouteKm = rKm;
      bestOrder = order;
      bestStretches = st;
    }
  }

  const directKms = bestOrder.map((r) =>
    Math.max(0.4, r.directKm > 0 ? r.directKm : distFn(station, r))
  );

  const split = computeFairSplit({
    directKms,
    stretches: bestStretches,
  });

  const members: PoolMember[] = bestOrder.map((r, idx) => {
    const sr = split.riders[idx]!;
    return {
      requestId: r.id,
      riderId: r.riderId,
      firstName: r.firstName,
      destinationName: r.destinationName,
      lat: r.lat,
      lng: r.lng,
      dropOrder: idx + 1,
      rideKm: Number(sr.rideKm.toFixed(2)),
      directKm: Number(directKms[idx]!.toFixed(2)),
      detourRatio: Number(sr.detourRatio.toFixed(2)),
      soloFare: sr.soloFare,
      share: sr.share,
      savingPct: sr.savingPct,
      language: r.language,
      explanation: `Estimated share ₹${sr.share} vs ₹${sr.soloFare} solo (saves ${sr.savingPct}%).`,
    };
  });

  const routeKm = Number(Math.max(0.2, bestRouteKm).toFixed(2));
  const estFare = split.total;
  const maxDetour = Number(
    Math.max(...split.riders.map((r) => r.detourRatio)).toFixed(2)
  );
  const minSavingPct = Math.min(...split.riders.map((r) => r.savingPct));
  const totalSavingRs = split.riders.reduce(
    (sum, r) => sum + Math.max(0, r.soloFare - r.share),
    0
  );

  // Longest rider's solo ₹/km (§6.3 #3)
  let longestIdx = 0;
  for (let i = 1; i < directKms.length; i++) {
    if (directKms[i]! > directKms[longestIdx]!) {
      longestIdx = i;
    }
  }
  const longestSoloFare = split.riders[longestIdx]!.soloFare;
  const longestDirectKm = directKms[longestIdx]!;
  const soloRsPerKm = Number((longestSoloFare / longestDirectKm).toFixed(2));
  const driverRsPerKm = Number((estFare / routeKm).toFixed(2));

  let failReason: string | null = null;

  // Check 1: max detour > 1.30
  for (let i = 0; i < split.riders.length; i++) {
    const dRatio = split.riders[i]!.detourRatio;
    if (dRatio > CONFIG.DETOUR_MAX) {
      const pct = Math.round((dRatio - 1) * 100);
      failReason = `${bestOrder[i]!.firstName} detour ${pct}% exceeds 30% limit (${dRatio.toFixed(2)}×)`;
      break;
    }
  }

  // Check 2: min saving ratio < 0.15
  if (!failReason) {
    for (let i = 0; i < split.riders.length; i++) {
      const sr = split.riders[i]!;
      const ratio = sr.soloFare > 0 ? (sr.soloFare - sr.share) / sr.soloFare : 0;
      if (ratio + 1e-9 < CONFIG.MIN_SAVING) {
        failReason = `${bestOrder[i]!.firstName} saves ${sr.savingPct}% (<15% required)`;
        break;
      }
    }
  }

  // Check 3: driver ₹/km < longest rider's solo ₹/km
  if (!failReason) {
    if (estFare / routeKm + 1e-6 < longestSoloFare / longestDirectKm) {
      failReason = `Driver ₹${driverRsPerKm.toFixed(1)}/km < solo ₹${soloRsPerKm.toFixed(1)}/km`;
    }
  }

  // Check 4: to_station pickup wait & train target window
  if (!failReason && direction === "to_station") {
    const lastStretchKm = bestStretches[bestStretches.length - 1]!.km;
    const pickupLegMin =
      ((routeKm - lastStretchKm) / CONFIG.AVG_AUTO_SPEED_KMPH) * 60;
    if (pickupLegMin > CONFIG.MAX_TO_STATION_WAIT_MIN) {
      failReason = `Pickup wait ${pickupLegMin.toFixed(1)} min exceeds ${CONFIG.MAX_TO_STATION_WAIT_MIN} min`;
    } else {
      const latestReady = Math.max(...bestOrder.map((r) => r.readyAt));
      const arrivalMs =
        latestReady + (routeKm / CONFIG.AVG_AUTO_SPEED_KMPH) * 3_600_000;
      // Pooling may delay a rider by at most flexMinutes vs riding alone: a 6 km ride
      // already takes ~16 min at 22 km/h, so readyAt + flex alone would block every
      // to_station trip longer than ~3.7 km from ever pooling.
      for (const r of bestOrder) {
        const soloArrivalMs =
          r.readyAt + (r.directKm / CONFIG.AVG_AUTO_SPEED_KMPH) * 3_600_000;
        if (arrivalMs > soloArrivalMs + r.flexMinutes * 60_000) {
          failReason = `${r.firstName} would miss target train at station`;
          break;
        }
      }
    }
  }

  return {
    key,
    direction,
    orderedRequests: bestOrder,
    stretches: bestStretches,
    members,
    passed: failReason === null,
    failReason,
    numbers: {
      routeKm,
      estFare,
      maxDetour,
      minSavingPct,
      driverRsPerKm,
      soloRsPerKm,
      totalSavingRs,
    },
  };
}

/**
 * Builds passing candidates and pre-filter/win-condition rejections for one direction (§6.2 Step 8).
 */
export function buildCandidatesForDirection(
  station: LatLng,
  riders: TripRequest[],
  distFn: DistanceFn
): {
  passing: EvaluatedCandidate[];
  rejections: RejectedCandidate[];
} {
  const n = riders.length;
  const passing: EvaluatedCandidate[] = [];
  const rejections: RejectedCandidate[] = [];
  if (n < 2) return { passing, rejections };

  const bearings = riders.map((r) => bearingDeg(station, r));
  const compatible = Array.from({ length: n }, () =>
    new Array<boolean>(n).fill(false)
  );

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const rA = riders[i]!;
      const rB = riders[j]!;
      const timeGapMin = Math.abs(rA.readyAt - rB.readyAt) / 60_000;
      const headingGap = headingGapDeg(bearings[i]!, bearings[j]!);
      const key = [rA.id, rB.id].sort().join("+");

      if (timeGapMin > CONFIG.TIME_WINDOW_MIN) {
        rejections.push({
          key,
          requestIds: [rA.id, rB.id],
          riderNames: [rA.firstName, rB.firstName],
          reason: `Ready times ${Math.round(timeGapMin)} min apart (> ${CONFIG.TIME_WINDOW_MIN} min)`,
          numbers: {
            headingGapDeg: Number(headingGap.toFixed(1)),
            timeGapMin: Number(timeGapMin.toFixed(1)),
          },
          isSimulated: Boolean(rA.isSimulated || rB.isSimulated),
        });
      } else if (headingGap > CONFIG.BEARING_MAX_DEG) {
        rejections.push({
          key,
          requestIds: [rA.id, rB.id],
          riderNames: [rA.firstName, rB.firstName],
          reason: `Heading gap ${Math.round(headingGap)}° exceeds ${CONFIG.BEARING_MAX_DEG}°`,
          numbers: {
            headingGapDeg: Number(headingGap.toFixed(1)),
            timeGapMin: Number(timeGapMin.toFixed(1)),
          },
          isSimulated: Boolean(rA.isSimulated || rB.isSimulated),
        });
      } else {
        compatible[i]![j] = true;
        compatible[j]![i] = true;
      }
    }
  }

  const candidateGroups: TripRequest[][] = [];

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (!compatible[i]![j]) continue;
      candidateGroups.push([riders[i]!, riders[j]!]);

      if (CONFIG.POOL_MAX >= 3) {
        for (let k = j + 1; k < n; k++) {
          if (compatible[i]![k] && compatible[j]![k]) {
            candidateGroups.push([riders[i]!, riders[j]!, riders[k]!]);
          }
        }
      }
    }
  }

  for (const group of candidateGroups) {
    const evaluated = evaluateCandidate(station, group, distFn);
    if (evaluated.passed) {
      passing.push(evaluated);
    } else {
      rejections.push({
        key: evaluated.key,
        requestIds: evaluated.orderedRequests.map((r) => r.id),
        riderNames: evaluated.orderedRequests.map((r) => r.firstName),
        reason: evaluated.failReason || "Failed pool win conditions",
        numbers: evaluated.numbers,
        isSimulated: evaluated.orderedRequests.some((r) => r.isSimulated),
      });
    }
  }

  passing.sort(
    (a, b) =>
      b.numbers.totalSavingRs - a.numbers.totalSavingRs ||
      b.orderedRequests.length - a.orderedRequests.length
  );

  return { passing, rejections };
}

export function selectDisjointWave(
  candidates: EvaluatedCandidate[],
  alreadyTakenRequestIds: Set<string>,
  limit: number
): EvaluatedCandidate[] {
  const wave: EvaluatedCandidate[] = [];
  const waveTaken = new Set<string>(alreadyTakenRequestIds);

  for (const cand of candidates) {
    if (wave.length >= limit) break;
    if (cand.orderedRequests.some((r) => waveTaken.has(r.id))) continue;
    wave.push(cand);
    for (const r of cand.orderedRequests) {
      waveTaken.add(r.id);
    }
  }

  return wave;
}

/**
 * Greedy disjoint pool selection by total rupee saving desc, then size desc (§6.2 Step 11).
 */
export function selectDisjointPools<T extends EvaluatedCandidate>(
  approved: T[]
): T[] {
  const sorted = [...approved].sort(
    (a, b) =>
      b.numbers.totalSavingRs - a.numbers.totalSavingRs ||
      b.orderedRequests.length - a.orderedRequests.length
  );
  const selected: T[] = [];
  const used = new Set<string>();

  for (const cand of sorted) {
    if (cand.orderedRequests.some((r) => used.has(r.id))) continue;
    selected.push(cand);
    for (const r of cand.orderedRequests) {
      used.add(r.id);
    }
  }
  return selected;
}

/**
 * Booking triggers (§6.5):
 * 1. 3 riders → "Pool reached 3 riders"
 * 2. 2 riders and waited ≥ 3 min (+3 min while a train surge is active) → "2 riders waited N min"
 * 3. any rider's window (readyAt + flex) closes within 60 s → "Rider flexibility window closing"
 */
export function shouldBookPool(
  pool: Pick<Pool, "members" | "createdAt">,
  memberRequests: Array<Pick<TripRequest, "readyAt" | "flexMinutes">>,
  arrivalSurgeActive: boolean,
  now = Date.now()
): { book: boolean; reason: string } {
  if (pool.members.length >= CONFIG.POOL_MAX) {
    return { book: true, reason: "Pool reached 3 riders" };
  }

  if (pool.members.length === 2) {
    const requiredMin =
      CONFIG.WAIT_AT_TWO_MIN +
      (arrivalSurgeActive ? CONFIG.ARRIVAL_SURGE_EXTRA_MIN : 0);
    const waitedMin = (now - pool.createdAt) / 60_000;
    if (waitedMin >= requiredMin) {
      return {
        book: true,
        reason: `2 riders waited ${Math.floor(waitedMin)} min`,
      };
    }
  }

  for (const req of memberRequests) {
    const closesAt = req.readyAt + req.flexMinutes * 60_000;
    if (closesAt - now <= 60_000) {
      return { book: true, reason: "Rider flexibility window closing" };
    }
  }

  return { book: false, reason: "" };
}
