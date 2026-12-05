import fs from "node:fs";
import path from "node:path";

const DEFAULT_BUS_FEED_URL =
  "https://maps.reclaim.city/pmpml/live/vehicles.json";

export interface RouteStopInfo {
  sn: string;
  to: string;
  s: string[];
}

export interface StationBusInfo {
  stops: Array<{ id: string; name: string; m: number }>;
  routes: string[];
}

export interface LiveBusEta {
  stopIndex: number;
  stopId?: string;
  etaEpoch: number; // epoch seconds
}

export interface LiveBusVehicle {
  reg: string;
  routeId: string;
  routeShortName: string;
  towards: string;
  lat: number;
  lng: number;
  bearing: number;
  fixEpoch: number;
  ac: boolean;
  electric: boolean;
  etas: LiveBusEta[];
}

export interface LiveBusSnapshot {
  fetchedAtMs: number;
  feedEpochSec: number;
  vehicles: LiveBusVehicle[];
}

export interface StationArrival {
  reg: string;
  routeId: string;
  routeShortName: string;
  towards: string;
  stopId: string;
  stopName: string;
  walkM: number;
  etaEpoch: number;
  etaMinutes: number;
  ac: boolean;
  electric: boolean;
}

let cachedRouteStops: Record<string, RouteStopInfo> | null = null;
let cachedStationBus: Record<string, StationBusInfo> | null = null;

export function getRouteStopsMap(): Record<string, RouteStopInfo> {
  if (cachedRouteStops) return cachedRouteStops;
  const p = path.join(
    process.cwd(),
    "public",
    "data",
    "pmpml",
    "route-stops.json"
  );
  try {
    if (fs.existsSync(p)) {
      cachedRouteStops = JSON.parse(fs.readFileSync(p, "utf8"));
      return cachedRouteStops!;
    }
  } catch {
    // ignore
  }
  return {};
}

export function getStationBusMap(): Record<string, StationBusInfo> {
  if (cachedStationBus) return cachedStationBus;
  const p = path.join(
    process.cwd(),
    "public",
    "data",
    "pmpml",
    "station-bus.json"
  );
  try {
    if (fs.existsSync(p)) {
      cachedStationBus = JSON.parse(fs.readFileSync(p, "utf8"));
      return cachedStationBus!;
    }
  } catch {
    // ignore
  }
  return {};
}

let lastSnapshot: LiveBusSnapshot | null = null;
let lastAttemptMs = 0;
let inflightPromise: Promise<LiveBusSnapshot | null> | null = null;

function parseRawVehicles(
  raw: unknown,
  nowEpochSec: number
): { feedEpochSec: number; vehicles: LiveBusVehicle[] } {
  const routeStops = getRouteStopsMap();
  let rows: unknown[] = [];
  let feedEpochSec = nowEpochSec;

  if (Array.isArray(raw)) {
    rows = raw;
  } else if (raw && typeof raw === "object") {
    const obj = raw as {
      t?: number;
      timestamp?: number;
      vehicles?: unknown[];
      v?: unknown[];
    };
    if (typeof obj.t === "number") feedEpochSec = obj.t;
    else if (typeof obj.timestamp === "number") feedEpochSec = obj.timestamp;
    rows = obj.vehicles || obj.v || [];
  }

  const vehicles: LiveBusVehicle[] = [];

  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 6) continue;
    const reg = String(row[0] || "");
    const routeId = String(row[1] || "");
    const lat = Number(row[2]);
    const lng = Number(row[3]);
    const bearing = Number(row[4] || 0);
    const fixEpoch = Number(row[5] || 0);

    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !fixEpoch) continue;
    // Drop fixes older than 5 min (§6.8)
    if (nowEpochSec - fixEpoch > 300) continue;

    let flags = "";
    let rawEtas: unknown = [];
    if (typeof row[6] === "string") {
      flags = row[6];
      rawEtas = row[7];
    } else if (Array.isArray(row[6])) {
      rawEtas = row[6];
    }

    const rInfo = routeStops[routeId];
    const stopSeq = rInfo?.s || [];
    const etas: LiveBusEta[] = [];

    if (Array.isArray(rawEtas) && rawEtas.length > 0) {
      if (typeof rawEtas[0] === "number") {
        // fmt 2: [i, dt, i, dt, ...] where dt is seconds after fixEpoch (§6.8)
        for (let k = 0; k + 1 < rawEtas.length; k += 2) {
          const stopIdx = Number(rawEtas[k]);
          const dtSec = Number(rawEtas[k + 1]);
          if (Number.isFinite(stopIdx) && Number.isFinite(dtSec)) {
            etas.push({
              stopIndex: stopIdx,
              stopId: stopSeq[stopIdx],
              etaEpoch: fixEpoch + dtSec,
            });
          }
        }
      } else if (Array.isArray(rawEtas[0])) {
        // older format: [[i, etaEpoch], ...]
        for (const pair of rawEtas as unknown[][]) {
          if (!Array.isArray(pair) || pair.length < 2) continue;
          const stopIdx = Number(pair[0]);
          const etaEpoch = Number(pair[1]);
          if (Number.isFinite(stopIdx) && Number.isFinite(etaEpoch)) {
            etas.push({
              stopIndex: stopIdx,
              stopId: stopSeq[stopIdx],
              etaEpoch,
            });
          }
        }
      }
    }

    vehicles.push({
      reg,
      routeId,
      routeShortName: rInfo?.sn || routeId,
      towards: rInfo?.to || "",
      lat,
      lng,
      bearing,
      fixEpoch,
      ac: flags.includes("a"),
      electric: flags.includes("e"),
      etas,
    });
  }

  return { feedEpochSec, vehicles };
}

export function isLiveBusFeedDisabled(): boolean {
  return process.env.LIVE_BUS_FEED_URL?.trim().toLowerCase() === "off";
}

/**
 * Fetches live PMPML bus positions at most every 15 s (§6.8).
 * On failure serves the last good snapshot.
 */
export async function getLiveBuses(): Promise<LiveBusSnapshot | null> {
  if (isLiveBusFeedDisabled()) return null;

  const nowMs = Date.now();
  if (lastSnapshot && nowMs - lastSnapshot.fetchedAtMs < 15_000) {
    return lastSnapshot;
  }
  if (inflightPromise) return inflightPromise;
  if (!lastSnapshot && nowMs - lastAttemptMs < 5_000) {
    return null;
  }

  const url = process.env.LIVE_BUS_FEED_URL?.trim() || DEFAULT_BUS_FEED_URL;
  lastAttemptMs = nowMs;

  inflightPromise = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8_000);
    try {
      const res = await fetch(url, {
        headers: {
          "User-Agent": "LastMile.Pune/0.1 (metro last-mile pooling)",
          Accept: "application/json",
        },
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const nowSec = Math.floor(Date.now() / 1000);
      const parsed = parseRawVehicles(json, nowSec);
      lastSnapshot = {
        fetchedAtMs: Date.now(),
        feedEpochSec: parsed.feedEpochSec,
        vehicles: parsed.vehicles,
      };
      return lastSnapshot;
    } catch {
      return lastSnapshot;
    } finally {
      clearTimeout(timer);
      inflightPromise = null;
    }
  })();

  return inflightPromise;
}

/**
 * Station arrivals within `windowMin` (default 30 min) sorted by ETA (§6.8).
 */
export async function stationArrivals(
  stationId: string,
  windowMin = 30
): Promise<{
  stops: Array<{ id: string; name: string; m: number }>;
  routes: string[];
  arrivals: StationArrival[];
  liveAvailable: boolean;
}> {
  const stationMap = getStationBusMap();
  const info = stationMap[stationId] || { stops: [], routes: [] };
  const stopLookup = new Map(info.stops.map((s) => [s.id, s]));

  const snapshot = await getLiveBuses();
  if (!snapshot || stopLookup.size === 0) {
    return {
      stops: info.stops,
      routes: info.routes,
      arrivals: [],
      liveAvailable: Boolean(snapshot),
    };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const maxSec = nowSec + windowMin * 60;
  const arrivals: StationArrival[] = [];

  for (const bus of snapshot.vehicles) {
    for (const eta of bus.etas) {
      if (!eta.stopId) continue;
      const st = stopLookup.get(eta.stopId);
      if (!st) continue;
      if (eta.etaEpoch >= nowSec - 30 && eta.etaEpoch <= maxSec) {
        arrivals.push({
          reg: bus.reg,
          routeId: bus.routeId,
          routeShortName: bus.routeShortName,
          towards: bus.towards,
          stopId: st.id,
          stopName: st.name,
          walkM: st.m,
          etaEpoch: eta.etaEpoch,
          etaMinutes: Math.max(0, Math.round((eta.etaEpoch - nowSec) / 60)),
          ac: bus.ac,
          electric: bus.electric,
        });
        break; // First stop ahead within 500 m for this bus (§6.8)
      }
    }
  }

  arrivals.sort((a, b) => a.etaEpoch - b.etaEpoch);

  return {
    stops: info.stops,
    routes: info.routes,
    arrivals,
    liveAvailable: true,
  };
}
