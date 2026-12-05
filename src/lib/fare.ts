import { CONFIG } from "./config";

export interface StretchSpec {
  /** Length of this stretch in km */
  km: number;
  /** Indices (0..n-1) of riders aboard on this stretch */
  aboardIndices: number[];
}

export interface RiderSplitResult {
  soloFare: number;
  share: number;
  savingPct: number;
  rideKm: number;
  detourRatio: number;
}

export interface FairSplitResult {
  total: number;
  fixedTotal: number;
  routeKm: number;
  riders: RiderSplitResult[];
}

export function soloFare(directKm: number): number {
  return Math.round(CONFIG.TARIFF_BASE + CONFIG.TARIFF_PER_KM * directKm);
}

export function pooledEstimateRaw(routeKm: number, riderCount: number): number {
  const extraRiders = Math.max(0, riderCount - 1);
  return (
    CONFIG.TARIFF_BASE +
    CONFIG.POOL_SURCHARGE * extraRiders +
    CONFIG.TARIFF_PER_KM * routeKm
  );
}

export function pooledEstimate(routeKm: number, riderCount: number): number {
  return Math.round(pooledEstimateRaw(routeKm, riderCount));
}

/**
 * Fair fare split per §6.4:
 * - Pooled estimate = TARIFF_BASE + POOL_SURCHARGE × (n − 1) + TARIFF_PER_KM × routeKm.
 *   With a meter reading, total = round(meterFare).
 * - Fixed part (base + surcharge) is split equally.
 * - Each stretch's km is split equally among riders aboard for that stretch, giving each rider a distance weight.
 * - Distance pot = 15 × routeKm (estimate) or total − fixed (meter), shared by weight. If total ≤ fixed, split equally.
 * - Round riders 0..n−2 to ₹1; the last rider gets the remainder, so shares always add up to the total.
 * - savingPct = round((solo − share) / solo × 100).
 */
export function computeFairSplit(params: {
  directKms: number[];
  stretches: StretchSpec[];
  meterFare?: number | null;
}): FairSplitResult {
  const { directKms, stretches, meterFare } = params;
  const n = directKms.length;
  const routeKm = stretches.reduce((sum, s) => sum + s.km, 0);

  if (n === 0) {
    return { total: 0, fixedTotal: 0, routeKm: 0, riders: [] };
  }

  const fixedTotal =
    CONFIG.TARIFF_BASE + CONFIG.POOL_SURCHARGE * Math.max(0, n - 1);
  const hasMeter = typeof meterFare === "number" && Number.isFinite(meterFare);
  const total = hasMeter
    ? Math.round(meterFare)
    : pooledEstimate(routeKm, n);

  const weights = new Array<number>(n).fill(0);
  const rideKms = new Array<number>(n).fill(0);

  for (const stretch of stretches) {
    const k = stretch.aboardIndices.length;
    if (k <= 0 || stretch.km <= 0) continue;
    const perRiderWeight = stretch.km / k;
    for (const idx of stretch.aboardIndices) {
      if (idx >= 0 && idx < n) {
        weights[idx] += perRiderWeight;
        rideKms[idx] += stretch.km;
      }
    }
  }

  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const rawShares = new Array<number>(n).fill(0);

  if (total <= fixedTotal || totalWeight <= 0) {
    const eq = total / n;
    for (let i = 0; i < n; i++) {
      rawShares[i] = eq;
    }
  } else {
    const fixedEach = fixedTotal / n;
    const distancePot = hasMeter
      ? total - fixedTotal
      : CONFIG.TARIFF_PER_KM * routeKm;
    for (let i = 0; i < n; i++) {
      rawShares[i] = fixedEach + distancePot * (weights[i] / totalWeight);
    }
  }

  const shares = new Array<number>(n).fill(0);
  let sumBeforeLast = 0;
  for (let i = 0; i < n - 1; i++) {
    shares[i] = Math.round(rawShares[i]);
    sumBeforeLast += shares[i];
  }
  shares[n - 1] = total - sumBeforeLast;

  const riders: RiderSplitResult[] = directKms.map((directKm, i) => {
    const safeDirect = Math.max(0.01, directKm);
    const solo = soloFare(directKm);
    const share = shares[i];
    const savingPct =
      solo > 0 ? Math.round(((solo - share) / solo) * 100) : 0;
    return {
      soloFare: solo,
      share,
      savingPct,
      rideKm: Number(rideKms[i].toFixed(3)),
      detourRatio: Number((rideKms[i] / safeDirect).toFixed(4)),
    };
  });

  return {
    total,
    fixedTotal,
    routeKm: Number(routeKm.toFixed(3)),
    riders,
  };
}
