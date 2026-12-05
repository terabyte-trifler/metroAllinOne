"use client";

import { authedFetch } from "./firebase-client";
import { OPEN_STATIONS, PRESET_DESTINATIONS, type PresetDestination } from "./metro-stations";
import type { Station } from "./types";

export interface StationsPayload {
  stations: Station[];
  presets: PresetDestination[];
  totals: { poolsCount: number; rupeesSaved: number };
}

let cachedPayload: StationsPayload | null = null;

export async function fetchStationsClient(force = false): Promise<StationsPayload> {
  if (cachedPayload && !force) return cachedPayload;
  try {
    const res = await authedFetch("/api/stations");
    if (res.ok) {
      const data = (await res.json()) as StationsPayload;
      cachedPayload = data;
      return data;
    }
  } catch {
    // Fallback to static stations list when offline or unconfigured
  }
  return {
    stations: OPEN_STATIONS,
    presets: PRESET_DESTINATIONS,
    totals: { poolsCount: 0, rupeesSaved: 0 },
  };
}
