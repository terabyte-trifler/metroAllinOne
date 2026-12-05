import { geohashForLocation } from "geofire-common";
import { CONFIG, MAX_SERVICE_RADIUS_KM, PUNE_BBOX, PUNE_CENTER } from "./config";
import type { LatLng } from "./types";

const EARTH_RADIUS_KM = 6371;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

/** Local flat-earth metres per degree around Pune (18.55° N) per §6.7 */
export const PUNE_KY = 110_574;
export const PUNE_KX = 111_320 * Math.cos(18.55 * DEG_TO_RAD);

export function haversineKm(a: LatLng, b: LatLng): number {
  const dLat = (b.lat - a.lat) * DEG_TO_RAD;
  const dLng = (b.lng - a.lng) * DEG_TO_RAD;
  const lat1 = a.lat * DEG_TO_RAD;
  const lat2 = b.lat * DEG_TO_RAD;
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function haversineM(a: LatLng, b: LatLng): number {
  return haversineKm(a, b) * 1000;
}

export function roadFallbackKm(a: LatLng, b: LatLng): number {
  return haversineKm(a, b) * CONFIG.ROAD_FACTOR;
}

/**
 * Heading of `to` from `from` in degrees [0, 360) per §6.2:
 * θ = atan2(sin Δλ · cos φ₂, cos φ₁ · sin φ₂ − sin φ₁ · cos φ₂ · cos Δλ)
 */
export function bearingDeg(from: LatLng, to: LatLng): number {
  const phi1 = from.lat * DEG_TO_RAD;
  const phi2 = to.lat * DEG_TO_RAD;
  const dLambda = (to.lng - from.lng) * DEG_TO_RAD;
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  const theta = Math.atan2(y, x) * RAD_TO_DEG;
  return ((theta % 360) + 360) % 360;
}

/**
 * Shortest angular gap in [0, 180] per §6.2:
 * Gap = min(|θA − θB| mod 360, 360 − that)
 */
export function headingGapDeg(thetaA: number, thetaB: number): number {
  const diff = Math.abs(thetaA - thetaB) % 360;
  return Math.min(diff, 360 - diff);
}

/**
 * Point at `distanceM` metres and `bearing` degrees from `origin`.
 */
export function destinationPoint(
  origin: LatLng,
  distanceM: number,
  bearing: number
): LatLng {
  const delta = distanceM / 1000 / EARTH_RADIUS_KM;
  const theta = bearing * DEG_TO_RAD;
  const phi1 = origin.lat * DEG_TO_RAD;
  const lambda1 = origin.lng * DEG_TO_RAD;

  const sinPhi2 =
    Math.sin(phi1) * Math.cos(delta) +
    Math.cos(phi1) * Math.sin(delta) * Math.cos(theta);
  const phi2 = Math.asin(Math.max(-1, Math.min(1, sinPhi2)));
  const y = Math.sin(theta) * Math.sin(delta) * Math.cos(phi1);
  const x = Math.cos(delta) - Math.sin(phi1) * Math.sin(phi2);
  const lambda2 = lambda1 + Math.atan2(y, x);

  return {
    lat: phi2 * RAD_TO_DEG,
    lng: ((lambda2 * RAD_TO_DEG + 540) % 360) - 180,
  };
}

export function geohashFor(lat: number, lng: number): string {
  return geohashForLocation([lat, lng]);
}

export function isWithinServiceArea(
  point: LatLng,
  maxKm: number = MAX_SERVICE_RADIUS_KM
): boolean {
  if (!Number.isFinite(point.lat) || !Number.isFinite(point.lng)) return false;
  return haversineKm(PUNE_CENTER, point) <= maxKm;
}

export function isInsidePuneBbox(point: LatLng): boolean {
  if (!Number.isFinite(point.lat) || !Number.isFinite(point.lng)) return false;
  return (
    point.lat >= PUNE_BBOX.south - 0.15 &&
    point.lat <= PUNE_BBOX.north + 0.15 &&
    point.lng >= PUNE_BBOX.west - 0.15 &&
    point.lng <= PUNE_BBOX.east + 0.15
  );
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export function istDateParts(epochMs: number = Date.now()): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const d = new Date(epochMs + IST_OFFSET_MS);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    second: d.getUTCSeconds(),
  };
}

const DAY_MS = 86_400_000;

/** IST hour 0–23. Allocation-free: IST is a fixed UTC+05:30 with no DST. Hot path in the planner. */
let hourCacheStart = 0;
let hourCacheEnd = -1;
let hourCacheValue = 0;

export function istHour(epochMs: number = Date.now()): number {
  // Planner calls this per node pop with clocks that rarely cross an hour boundary.
  if (epochMs >= hourCacheStart && epochMs < hourCacheEnd) return hourCacheValue;
  const msIntoDay = (((epochMs + IST_OFFSET_MS) % DAY_MS) + DAY_MS) % DAY_MS;
  hourCacheValue = Math.floor(msIntoDay / 3_600_000);
  hourCacheStart = epochMs - (msIntoDay % 3_600_000);
  hourCacheEnd = hourCacheStart + 3_600_000;
  return hourCacheValue;
}

/** IST minute of day 0–1439, allocation-free. */
export function istMinuteOfDay(epochMs: number = Date.now()): number {
  return Math.floor((((epochMs + IST_OFFSET_MS) % DAY_MS) + DAY_MS) % DAY_MS / 60_000);
}

export function istHm(epochMs: number = Date.now()): string {
  const { hour, minute } = istDateParts(epochMs);
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export function istHms(epochMs: number = Date.now()): string {
  const { hour, minute, second } = istDateParts(epochMs);
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:${String(second).padStart(2, "0")}`;
}

export function istYyyymmdd(epochMs: number = Date.now()): string {
  const { year, month, day } = istDateParts(epochMs);
  return `${year}${String(month).padStart(2, "0")}${String(day).padStart(2, "0")}`;
}
