import { roadFallbackKm } from "./geo";
import type { LatLng } from "./types";
import {
  distances,
  getDriveGraph,
  graphPointRoute,
  type StreetGraph,
} from "./walk";

const MAX_STRETCH_M = 40_000;
const MAX_CACHE_ENTRIES = 50_000;

const pairKmCache = new Map<string, number>();

function coordKey(p: LatLng): string {
  return `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`;
}

function pairKey(a: LatLng, b: LatLng): string {
  const ka = coordKey(a);
  const kb = coordKey(b);
  return ka <= kb ? `${ka}|${kb}` : `${kb}|${ka}`;
}

function setCachedKm(a: LatLng, b: LatLng, km: number): void {
  if (pairKmCache.size >= MAX_CACHE_ENTRIES) {
    pairKmCache.clear();
  }
  pairKmCache.set(pairKey(a, b), km);
}

export interface RoadRouteResult {
  km: number;
  legKm: number[];
  legs: [number, number][][];
  onRoads: boolean;
}

/**
 * Routes an auto through `points` (2..6) in order on the drive graph (§6.7).
 */
export function roadRoute(
  points: LatLng[],
  graphOverride?: StreetGraph | null
): RoadRouteResult {
  if (points.length < 2) {
    return { km: 0, legKm: [], legs: [], onRoads: false };
  }

  const g = graphOverride !== undefined ? graphOverride : getDriveGraph();
  const legKm: number[] = [];
  const legs: [number, number][][] = [];
  let allOnRoads = Boolean(g);

  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    let routed: { m: number; coords: [number, number][] } | null = null;
    if (g) {
      routed = graphPointRoute(g, a, b, MAX_STRETCH_M);
    }
    if (routed) {
      const kmVal = Number((routed.m / 1000).toFixed(2));
      legKm.push(kmVal);
      legs.push(routed.coords);
      setCachedKm(a, b, kmVal);
    } else {
      allOnRoads = false;
      const fbKm = Number(roadFallbackKm(a, b).toFixed(2));
      legKm.push(fbKm);
      legs.push([
        [a.lng, a.lat],
        [b.lng, b.lat],
      ]);
    }
  }

  const totalKm = Number(
    legKm.reduce((sum, v) => sum + v, 0).toFixed(2)
  );
  return {
    km: totalKm,
    legKm,
    legs,
    onRoads: allOnRoads,
  };
}

/**
 * Precomputes and caches all pairwise road-km on the drive graph and returns a sync DistanceFn (§6.2 & §6.7).
 */
export function roadDistances(
  points: LatLng[],
  graphOverride?: StreetGraph | null
): (a: LatLng, b: LatLng) => number {
  const g = graphOverride !== undefined ? graphOverride : getDriveGraph();

  if (g && points.length >= 2) {
    for (let i = 0; i < points.length; i++) {
      const origin = points[i]!;
      const missingTargets: LatLng[] = [];
      for (let j = i + 1; j < points.length; j++) {
        const target = points[j]!;
        if (!pairKmCache.has(pairKey(origin, target))) {
          missingTargets.push(target);
        }
      }
      if (missingTargets.length > 0) {
        const resM = distances(g, origin, missingTargets, MAX_STRETCH_M);
        for (let k = 0; k < missingTargets.length; k++) {
          const target = missingTargets[k]!;
          const m = resM[k];
          if (m !== null) {
            setCachedKm(origin, target, Number((m / 1000).toFixed(3)));
          }
        }
      }
    }
  }

  return (a: LatLng, b: LatLng): number => {
    if (Math.abs(a.lat - b.lat) < 1e-7 && Math.abs(a.lng - b.lng) < 1e-7) {
      return 0;
    }
    const cached = pairKmCache.get(pairKey(a, b));
    if (cached !== undefined) return cached;
    return roadFallbackKm(a, b);
  };
}
