import type { LatLng } from "./types";

function validLatLng(lat: number, lng: number): LatLng | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  if (Math.abs(lat) < 1e-5 && Math.abs(lng) < 1e-5) return null; // reject (0, 0) per §6.17
  return { lat, lng };
}

/**
 * Extracts coordinates from a Google Maps URL or raw text per §6.17 in exact priority order:
 * 1) !3d<lat>!4d<lng>
 * 2) ?q|query|ll|destination|center=lat,lng
 * 3) @lat,lng
 * 4) plain lat, lng
 */
export function coordsFromText(input: string): LatLng | null {
  if (!input || typeof input !== "string") return null;
  let decoded = input.trim();
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // keep raw string if malformed URI escape
  }

  // 1. Dropped pin !3d<lat>!4d<lng>
  const pinMatch = /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/.exec(decoded);
  if (pinMatch) {
    const pt = validLatLng(Number(pinMatch[1]), Number(pinMatch[2]));
    if (pt) return pt;
  }

  // 2. Query parameters ?q|query|ll|destination|center=lat,lng
  const qpMatch =
    /[?&](?:q|query|ll|destination|center)=\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/i.exec(
      decoded
    );
  if (qpMatch) {
    const pt = validLatLng(Number(qpMatch[1]), Number(qpMatch[2]));
    if (pt) return pt;
  }

  // 3. @lat,lng
  const atMatch = /@(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/.exec(decoded);
  if (atMatch) {
    const pt = validLatLng(Number(atMatch[1]), Number(atMatch[2]));
    if (pt) return pt;
  }

  // 4. Plain lat, lng
  const plainMatch = /(?:^|[\s(])(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)(?:$|[\s)])/.exec(
    decoded
  );
  if (plainMatch) {
    const pt = validLatLng(Number(plainMatch[1]), Number(plainMatch[2]));
    if (pt) return pt;
  }

  return null;
}

/**
 * Validates allowed Google Maps URLs per §6.17:
 * https and host maps.app.goo.gl | goo.gl | g.co, or google.* with a /maps path, or maps.google.com.
 */
export function isGoogleMapsLink(urlStr: string): boolean {
  try {
    const u = new URL(urlStr.trim());
    if (u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    if (
      host === "maps.app.goo.gl" ||
      host === "goo.gl" ||
      host === "g.co" ||
      host === "maps.google.com"
    ) {
      return true;
    }
    if (/^(?:www\.)?google\.[a-z.]+$/.test(host) && u.pathname.startsWith("/maps")) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function googleMapsPlaceUrl(point: LatLng): string {
  return `https://www.google.com/maps/search/?api=1&query=${point.lat.toFixed(6)},${point.lng.toFixed(6)}`;
}

export function googleMapsWalkingUrl(dest: LatLng, origin?: LatLng): string {
  const base = `https://www.google.com/maps/dir/?api=1&destination=${dest.lat.toFixed(
    6
  )},${dest.lng.toFixed(6)}&travelmode=walking`;
  if (!origin) return base;
  return `${base}&origin=${origin.lat.toFixed(6)},${origin.lng.toFixed(6)}`;
}
