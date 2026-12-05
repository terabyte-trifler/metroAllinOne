import { istHour, PUNE_KX, PUNE_KY } from "./geo";
import type { LatLng } from "./types";

const DEFAULT_TRAFFIC_BASE_URL = "https://maps.reclaim.city/pmpml/live/";

export interface SpeedsFeed {
  t: number; // epoch seconds
  days?: number;
  city: {
    now: number;
    h: number[]; // length 24
  };
  s: Record<string, number[]>; // "fromStop|toStop": [nowKmh, nowSamples, h0..h23]
}

export interface TrafficIncidentAlert {
  id: string;
  type: string;
  severity: string;
  start: number;
  end: number | null;
  text: string;
  src: string | null;
  place: string;
  direction: string;
  routeIds: string[];
  stopIds: string[];
  point: LatLng | null;
  lineCoords: [number, number][] | null;
}

export { istHour };

/**
 * Segment speed (km/h) per §6.12:
 * Live when plan is within 45 min of feed time, now > 0 and >= 2 samples;
 * else typical speed for the IST hour; clamped 4–60 km/h; null when no data.
 */
export function segmentSpeedFromFeed(
  feed: SpeedsFeed | null,
  fromStop: string,
  toStop: string,
  planEpochSec: number
): { kmh: number; live: boolean } | null {
  return segmentSpeedByKey(feed, `${fromStop}|${toStop}`, planEpochSec);
}

/**
 * Same as segmentSpeedFromFeed with a precomputed "from|to" key, so the planner's
 * Dijkstra inner loop does not build a string per relaxation.
 */
export function segmentSpeedByKey(
  feed: SpeedsFeed | null,
  key: string,
  planEpochSec: number
): { kmh: number; live: boolean } | null {
  if (!feed) return null;
  const row = feed.s?.[key];
  if (!Array.isArray(row) || row.length < 2) return null;

  const nowKmh = Number(row[0] ?? -1);
  const nowSamples = Number(row[1] ?? 0);
  const isFresh = Math.abs(planEpochSec - feed.t) <= 45 * 60;

  if (isFresh && nowKmh > 0 && nowSamples >= 2) {
    return {
      kmh: Math.max(4, Math.min(60, nowKmh)),
      live: true,
    };
  }

  const hr = istHour(planEpochSec * 1000);
  const typ = Number(row[2 + hr] ?? -1);
  if (typ > 0) {
    return {
      kmh: Math.max(4, Math.min(60, typ)),
      live: false,
    };
  }

  return null;
}

/**
 * City speed now (or typical for the IST hour) + day's average (§6.12).
 */
export function citySpeedFromFeed(
  feed: SpeedsFeed | null,
  planEpochSec: number
): { cityKmh: number; typicalKmh: number; source: "live" | "typical" | "assumed" } {
  if (!feed?.city) {
    return { cityKmh: 19, typicalKmh: 19, source: "assumed" };
  }

  const validHours = (feed.city.h || []).filter((v) => typeof v === "number" && v > 0);
  const dayAvg =
    validHours.length > 0
      ? validHours.reduce((a, b) => a + b, 0) / validHours.length
      : 19;

  const isFresh = Math.abs(planEpochSec - feed.t) <= 45 * 60;
  if (isFresh && feed.city.now > 0) {
    return {
      cityKmh: Number(feed.city.now.toFixed(1)),
      typicalKmh: Number(dayAvg.toFixed(1)),
      source: "live",
    };
  }

  const hr = istHour(planEpochSec * 1000);
  const hrVal = Number(feed.city.h?.[hr] ?? -1);
  if (hrVal > 0) {
    return {
      cityKmh: Number(hrVal.toFixed(1)),
      typicalKmh: Number(dayAvg.toFixed(1)),
      source: "typical",
    };
  }

  return {
    cityKmh: Number(dayAvg.toFixed(1)),
    typicalKmh: Number(dayAvg.toFixed(1)),
    source: "assumed",
  };
}

function pointToSegmentMeters(p: LatLng, a: LatLng, b: LatLng): number {
  const dx = (b.lng - a.lng) * PUNE_KX;
  const dy = (b.lat - a.lat) * PUNE_KY;
  const lenSq = dx * dx + dy * dy;
  const px = (p.lng - a.lng) * PUNE_KX;
  const py = (p.lat - a.lat) * PUNE_KY;
  const t = lenSq > 1e-6 ? Math.max(0, Math.min(1, (px * dx + py * dy) / lenSq)) : 0;
  return Math.hypot(px - t * dx, py - t * dy);
}

/**
 * Auto corridor speed (§6.12):
 * Median measured speed of bus segments whose midpoint lies within 500 m of the straight auto path (needs >= 4),
 * divided by city day average, × 22 km/h, clamped 10–32 km/h; else cityNow / dayAvg × 22 km/h.
 */
/** Per-feed cache of segment midpoints (typed arrays), rebuilt when the feed object changes. */
const midpointCache = new WeakMap<
  SpeedsFeed,
  { stops: Map<string, LatLng>; keys: string[]; lat: Float64Array; lng: Float64Array }
>();

function segmentMidpointIndex(feed: SpeedsFeed, stopCoords: Map<string, LatLng>) {
  const cached = midpointCache.get(feed);
  if (cached && cached.stops === stopCoords) return cached;
  const keys: string[] = [];
  const lats: number[] = [];
  const lngs: number[] = [];
  for (const key of Object.keys(feed.s || {})) {
    const sep = key.indexOf("|");
    if (sep === -1) continue;
    const s1 = stopCoords.get(key.slice(0, sep));
    const s2 = stopCoords.get(key.slice(sep + 1));
    if (!s1 || !s2) continue;
    keys.push(key);
    lats.push((s1.lat + s2.lat) / 2);
    lngs.push((s1.lng + s2.lng) / 2);
  }
  const built = { stops: stopCoords, keys, lat: Float64Array.from(lats), lng: Float64Array.from(lngs) };
  midpointCache.set(feed, built);
  return built;
}

export function autoCorridorSpeedFromFeed(
  feed: SpeedsFeed | null,
  stopCoords: Map<string, LatLng>,
  from: LatLng,
  to: LatLng,
  planEpochSec: number
): { kmh: number; source: "live" | "typical" | "estimate" } {
  const city = citySpeedFromFeed(feed, planEpochSec);
  if (!feed) {
    return { kmh: 22, source: "estimate" };
  }

  const speeds: number[] = [];
  let liveCount = 0;

  const idx = segmentMidpointIndex(feed, stopCoords);
  // Bounding-box prefilter (> 500 m margin) before the exact point-to-segment test.
  const padLat = 520 / 110_574;
  const padLng = 520 / (111_320 * Math.cos(18.55 * (Math.PI / 180)));
  const minLat = Math.min(from.lat, to.lat) - padLat;
  const maxLat = Math.max(from.lat, to.lat) + padLat;
  const minLng = Math.min(from.lng, to.lng) - padLng;
  const maxLng = Math.max(from.lng, to.lng) + padLng;
  const mid = { lat: 0, lng: 0 };
  for (let i = 0; i < idx.keys.length; i++) {
    const la = idx.lat[i]!;
    const ln = idx.lng[i]!;
    if (la < minLat || la > maxLat || ln < minLng || ln > maxLng) continue;
    mid.lat = la;
    mid.lng = ln;
    if (pointToSegmentMeters(mid, from, to) <= 500) {
      const seg = segmentSpeedByKey(feed, idx.keys[i]!, planEpochSec);
      if (seg) {
        speeds.push(seg.kmh);
        if (seg.live) liveCount += 1;
      }
    }
  }

  const dayAvg = Math.max(8, city.typicalKmh || 19);

  if (speeds.length >= 4) {
    speeds.sort((a, b) => a - b);
    const midIdx = Math.floor(speeds.length / 2);
    const median =
      speeds.length % 2 === 1
        ? speeds[midIdx]!
        : (speeds[midIdx - 1]! + speeds[midIdx]!) / 2;
    const scaled = (median / dayAvg) * 22;
    const kmh = Number(Math.max(10, Math.min(32, scaled)).toFixed(1));
    return {
      kmh,
      source: liveCount >= speeds.length / 2 ? "live" : "typical",
    };
  }

  const fallbackScaled = (city.cityKmh / dayAvg) * 22;
  return {
    kmh: Number(Math.max(10, Math.min(32, fallbackScaled)).toFixed(1)),
    source: city.source === "live" ? "live" : "estimate",
  };
}

/**
 * Parses and filters active Pune Traffic Police incidents (§6.12):
 * Point and line share an alert prefix (`id` vs `id:line`);
 * active when start <= at + 1 h and (no end or end >= at).
 */
export function activeIncidentsFromGeoJson(
  geojson: { features?: Array<Record<string, unknown>> } | null,
  atEpochSec: number
): TrafficIncidentAlert[] {
  if (!geojson || !Array.isArray(geojson.features)) return [];

  const grouped = new Map<string, TrafficIncidentAlert>();

  for (const rawFeat of geojson.features) {
    const props = (rawFeat.properties || {}) as Record<string, unknown>;
    const geom = (rawFeat.geometry || {}) as {
      type?: string;
      coordinates?: unknown;
    };
    const rawId = String(props.id || rawFeat.id || "");
    if (!rawId) continue;
    const baseId = rawId.replace(/:line$/, "");

    const status = String(props.status || "active").toLowerCase();
    if (status === "ended" || status === "resolved" || status === "closed") {
      continue;
    }

    const start = Number(props.start || 0);
    const endRaw = props.end !== undefined && props.end !== null ? Number(props.end) : null;
    const end = endRaw && Number.isFinite(endRaw) && endRaw > 0 ? endRaw : null;

    if (start > 0 && start > atEpochSec + 3600) continue;
    if (end !== null && end < atEpochSec) continue;

    const rawSrc = typeof props.src === "string" ? props.src.trim() : "";
    const safeSrc = rawSrc.startsWith("https://") ? rawSrc : null;

    let entry = grouped.get(baseId);
    if (!entry) {
      entry = {
        id: baseId,
        type: String(props.type || "diversion"),
        severity: String(props.severity || "moderate"),
        start,
        end,
        text: String(props.text_en || props.text || "Traffic advisory"),
        src: safeSrc,
        place: String(props.place || ""),
        direction: String(props.direction || ""),
        routeIds: Array.isArray(props.route_ids)
          ? props.route_ids.map(String)
          : [],
        stopIds: Array.isArray(props.stop_ids) ? props.stop_ids.map(String) : [],
        point: null,
        lineCoords: null,
      };
      grouped.set(baseId, entry);
    }

    if (geom.type === "Point" && Array.isArray(geom.coordinates)) {
      const [lng, lat] = geom.coordinates as [number, number];
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        entry.point = { lat, lng };
      }
    } else if (geom.type === "LineString" && Array.isArray(geom.coordinates)) {
      entry.lineCoords = geom.coordinates as [number, number][];
    }
  }

  return Array.from(grouped.values());
}

export function alertsNearPolyline(
  alerts: TrafficIncidentAlert[],
  coords: [number, number][],
  maxMeters: number
): TrafficIncidentAlert[] {
  if (alerts.length === 0 || coords.length < 2) return [];
  const matched: TrafficIncidentAlert[] = [];

  for (const alert of alerts) {
    const checkPoints: LatLng[] = [];
    if (alert.point) checkPoints.push(alert.point);
    if (alert.lineCoords && alert.lineCoords.length > 0) {
      for (const [lng, lat] of alert.lineCoords) {
        checkPoints.push({ lat, lng });
      }
    }
    if (checkPoints.length === 0) continue;

    let near = false;
    for (let i = 0; i < coords.length - 1 && !near; i++) {
      const a = { lat: coords[i]![1], lng: coords[i]![0] };
      const b = { lat: coords[i + 1]![1], lng: coords[i + 1]![0] };
      for (const cp of checkPoints) {
        if (pointToSegmentMeters(cp, a, b) <= maxMeters) {
          near = true;
          break;
        }
      }
    }
    if (near) matched.push(alert);
  }

  return matched;
}

// ---------------------------------------------------------------------------
// Cached 5-min server-side fetchers (§6.12)
// ---------------------------------------------------------------------------

let cachedSpeeds: SpeedsFeed | null = null;
let speedsFetchedAtMs = 0;
let speedsRetryAfterMs = 0;

let cachedIncidentsRaw: { features?: Array<Record<string, unknown>> } | null = null;
let incidentsFetchedAtMs = 0;
let incidentsRetryAfterMs = 0;

function isTrafficDisabled(): boolean {
  return process.env.LIVE_TRAFFIC_BASE_URL?.trim().toLowerCase() === "off";
}

function getTrafficBaseUrl(): string {
  const raw =
    process.env.LIVE_TRAFFIC_BASE_URL?.trim() || DEFAULT_TRAFFIC_BASE_URL;
  return raw.endsWith("/") ? raw : `${raw}/`;
}

export async function getSpeedsFeed(): Promise<SpeedsFeed | null> {
  if (isTrafficDisabled()) return null;
  const now = Date.now();
  if (cachedSpeeds && now - speedsFetchedAtMs < 5 * 60_000) {
    return cachedSpeeds;
  }
  if (now < speedsRetryAfterMs) {
    return cachedSpeeds;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(`${getTrafficBaseUrl()}speeds.json`, {
      headers: { "User-Agent": "LastMile.Pune/0.1 (metro last-mile pooling)" },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    cachedSpeeds = (await res.json()) as SpeedsFeed;
    speedsFetchedAtMs = Date.now();
    return cachedSpeeds;
  } catch {
    speedsRetryAfterMs = Date.now() + 60_000; // Retry in 1 min on failure (§6.12)
    return cachedSpeeds;
  } finally {
    clearTimeout(timer);
  }
}

export async function getActiveTrafficIncidents(
  atEpochSec = Math.floor(Date.now() / 1000)
): Promise<TrafficIncidentAlert[]> {
  if (isTrafficDisabled()) return [];
  const now = Date.now();

  if (!cachedIncidentsRaw || now - incidentsFetchedAtMs >= 5 * 60_000) {
    if (now >= incidentsRetryAfterMs) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10_000);
      try {
        const res = await fetch(`${getTrafficBaseUrl()}incidents.json`, {
          headers: {
            "User-Agent": "LastMile.Pune/0.1 (metro last-mile pooling)",
          },
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        cachedIncidentsRaw = (await res.json()) as {
          features?: Array<Record<string, unknown>>;
        };
        incidentsFetchedAtMs = Date.now();
      } catch {
        incidentsRetryAfterMs = Date.now() + 60_000;
      } finally {
        clearTimeout(timer);
      }
    }
  }

  return activeIncidentsFromGeoJson(cachedIncidentsRaw, atEpochSec);
}
