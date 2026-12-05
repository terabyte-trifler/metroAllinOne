import fs from "node:fs";
import path from "node:path";
import { haversineKm, haversineM } from "./geo";
import { ALL_STATIONS, PRESET_DESTINATIONS } from "./metro-stations";
import type { LatLng } from "./types";

export type GazetteerKind = "metro" | "preset" | "stop" | "place";

export interface PlaceHit {
  name: string;
  sub: string;
  kind: GazetteerKind;
  lat: number;
  lng: number;
}

interface GazetteerEntry extends PlaceHit {
  weight: number;
  keys: string[];
  wordsPerKey: string[][];
}

const SPELLING_REPLACEMENTS: Array<[RegExp, string]> = [
  [/\bhinjewadi\b|\bhinjwadi\b/g, "hinjawadi"],
  [/\bsinhgad\b|\bsinghad\b/g, "sinhagad"],
  [/\bpimpari\b/g, "pimpri"],
  [/\bchinchvad\b/g, "chinchwad"],
  [/\bvimannagar\b/g, "viman nagar"],
  [/\bkalyaninagar\b/g, "kalyani nagar"],
  [/\bhadpsar\b/g, "hadapsar"],
  [/\bkotharud\b/g, "kothrud"],
  [/\bdutt\b|\bdutta\b|\bdatt\b|\bdattatray\b|\bdattatraya\b/g, "datta"],
  [/\bmandir\b/g, "temple"],
  [/\bchauk\b/g, "chowk"],
];

const ROAD_WORD_RE = /\b(road|rd|marg|path|rasta|street|st)\b/g;

/**
 * Normalises Pune place strings per §6.13:
 * lower-case, strip Latin accents (keep Devanagari marks), non-letters → space,
 * road words → "road", Pune spelling variants normalised.
 */
export function norm(input: string): string {
  if (!input) return "";
  let s = input
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // strip Latin combining accents only; Devanagari is \u0900-\u097F
    .replace(/[^a-z0-9\u0900-\u097f]+/g, " ")
    .trim();

  for (const [pattern, replacement] of SPELLING_REPLACEMENTS) {
    s = s.replace(pattern, replacement);
  }
  s = s.replace(ROAD_WORD_RE, "road").replace(/\s+/g, " ").trim();
  return s;
}

/** Nickname pairs (Appendix D) */
const NICKNAME_ALIASES: Array<[string, string[]]> = [
  ["Jangli Maharaj Path", ["JM Road", "Jangli Maharaj Road"]],
  ["Narsimha Chintaman Kelkar Marg", ["Kelkar Road", "NC Kelkar Road"]],
  ["Senapati Bapat Marg", ["SB Road", "Senapati Bapat Road"]],
  ["Mahatma Gandhi Marg", ["MG Road", "Mahatma Gandhi Road"]],
  ["Lokmanya Tilak Marg", ["Tilak Road"]],
  ["Pune Junction", ["Pune Station", "Pune Railway Station"]],
  ["Savitribai Phule Pune University", ["Pune University", "SPPU"]],
  ["Pune International Airport", ["Lohegaon Airport", "Pune Airport"]],
  [
    "Shreemant Dagdusheth Halwai Ganpati Mandir",
    ["Dagdusheth Ganpati", "Dagdusheth Temple"],
  ],
  ["Shaniwar Wada", ["Shaniwarwada"]],
];

/** Built-in Pune landmarks so gazetteer works even before `npm run data:places` */
const BUILTIN_PUNE_PLACES: Array<[string, string, number, number, number, ...string[]]> = [
  ["Jangli Maharaj Path", "Road · Shivajinagar", 18.5236, 73.8478, 2.0, "JM Road", "Jangli Maharaj Road"],
  ["Kothrud", "Suburb · Pune", 18.5074, 73.8077, 2.7, "Kothrud Gaon"],
  ["Wakad", "Suburb · PCMC", 18.5987, 73.7644, 2.7],
  ["Kaspate Vasti", "Area · Wakad", 18.59302, 73.77287, 2.4, "Kaspate Wasti"],
  ["Jagtap Dairy", "Chowk · Pimple Saudagar", 18.59448, 73.78374, 2.2, "Jagtap Dairy Chowk"],
  ["Pimple Saudagar", "Suburb · PCMC", 18.5957, 73.7922, 2.7],
  ["Baner", "Suburb · Pune", 18.559, 73.7868, 2.7],
  ["Aundh", "Suburb · Pune", 18.558, 73.8075, 2.7],
  ["Pashan", "Suburb · Pune", 18.5415, 73.7925, 2.7],
  ["Bavdhan", "Suburb · Pune", 18.5158, 73.7779, 2.7],
  ["Deccan Gymkhana", "Suburb · Pune", 18.5165, 73.8419, 2.7, "Deccan"],
  ["Shivajinagar", "Suburb · Pune", 18.5308, 73.8475, 2.7],
  ["Viman Nagar", "Suburb · Pune", 18.5679, 73.9143, 2.7],
  ["Koregaon Park", "Suburb · Pune", 18.5362, 73.894, 2.7, "KP"],
  ["Kharadi", "Suburb · Pune", 18.5515, 73.9417, 2.7, "EON IT Park"],
  ["Hadapsar", "Suburb · Pune", 18.5089, 73.9259, 2.7, "Magarpatta"],
  ["Magarpatta City", "Area · Hadapsar", 18.5158, 73.9272, 2.4],
  ["Sinhagad Road", "Road · Pune", 18.4816, 73.8229, 1.9],
  ["Karve Nagar", "Suburb · Pune", 18.4896, 73.8199, 2.7],
  ["Warje", "Suburb · Pune", 18.4865, 73.7968, 2.7],
  ["Katraj", "Suburb · Pune", 18.4529, 73.8652, 2.7],
  ["Camp", "Suburb · Pune Cantonment", 18.5138, 73.8789, 2.7, "MG Road", "Mahatma Gandhi Marg"],
  ["Senapati Bapat Marg", "Road · Shivajinagar", 18.5315, 73.8298, 2.0, "SB Road", "Senapati Bapat Road"],
  ["Narsimha Chintaman Kelkar Marg", "Road · Narayan Peth", 18.5152, 73.8505, 1.9, "Kelkar Road", "NC Kelkar Road"],
  ["Lokmanya Tilak Marg", "Road · Sadashiv Peth", 18.5078, 73.8511, 1.9, "Tilak Road"],
  ["Shaniwar Wada", "Heritage · Kasba Peth", 18.5195, 73.8553, 2.2, "Shaniwarwada"],
  ["Shreemant Dagdusheth Halwai Ganpati Mandir", "Place of worship · Budhwar Peth", 18.5164, 73.8561, 2.2, "Dagdusheth Ganpati"],
  ["Pune International Airport", "Airport · Lohegaon", 18.5822, 73.9197, 2.8, "Lohegaon Airport"],
  ["Pimpri", "Suburb · PCMC", 18.6279, 73.8009, 2.7],
  ["Chinchwad", "Suburb · PCMC", 18.6298, 73.7997, 2.7],
  ["Hinjawadi Phase 3", "Suburb · Hinjawadi", 18.5808, 73.6852, 2.5, "Megapolis"],
  ["Marunji", "Village · Hinjawadi", 18.6065, 73.7298, 2.2],
  ["Sus Gaon", "Village · Sus", 18.5562, 73.7518, 2.2, "Sus Road"],
  ["Pimple Nilakh", "Area · PCMC", 18.5762, 73.7798, 2.4, "Vishal Nagar"],
  ["Pimple Gurav", "Suburb · PCMC", 18.5872, 73.8152, 2.6],
  ["Bhosari", "Suburb · PCMC", 18.6229, 73.8485, 2.7],
  ["Nigdi Pradhikaran", "Suburb · PCMC", 18.6518, 73.7705, 2.6],
  ["Fergusson College", "College · Shivajinagar", 18.5226, 73.8391, 2.1, "FC Road"],
  ["Symbiosis Vishwabhavan", "University · SB Road", 18.5284, 73.8303, 2.0],
  ["Phoenix Marketcity", "Mall · Viman Nagar", 18.5621, 73.9167, 2.1],
  ["Westend Mall", "Mall · Aundh", 18.5624, 73.8072, 2.0],
  ["Xion Mall", "Mall · Hinjawadi", 18.5917, 73.7445, 2.0],
  ["Elpro City Square", "Mall · Chinchwad", 18.6348, 73.7868, 2.0],
  ["seasons Mall", "Mall · Magarpatta", 18.5194, 73.9314, 2.0],
];

let cachedEntries: GazetteerEntry[] | null = null;

function buildEntry(params: {
  name: string;
  sub: string;
  kind: GazetteerKind;
  lat: number;
  lng: number;
  weight: number;
  alts?: string[];
}): GazetteerEntry {
  const rawNames = [params.name, ...(params.alts || [])];

  // Expand nickname aliases (Appendix D)
  const normMain = norm(params.name);
  for (const [canonical, nicks] of NICKNAME_ALIASES) {
    const allForms = [canonical, ...nicks];
    if (allForms.some((f) => norm(f) === normMain)) {
      rawNames.push(...allForms);
    }
  }

  const keySet = new Set<string>();
  for (const r of rawNames) {
    const k = norm(r);
    if (k) keySet.add(k);
  }
  const keys = Array.from(keySet);
  const wordsPerKey = keys.map((k) => k.split(" ").filter(Boolean));

  return {
    name: params.name,
    sub: params.sub,
    kind: params.kind,
    lat: params.lat,
    lng: params.lng,
    weight: params.weight,
    keys,
    wordsPerKey,
  };
}

function loadGazetteer(): GazetteerEntry[] {
  if (cachedEntries) return cachedEntries;
  const entries: GazetteerEntry[] = [];

  // 1. Metro stations (open: 3, under_construction: 1.5) per §6.13
  for (const st of ALL_STATIONS) {
    const isOpen = st.status === "open";
    const lineList = (st.lines || [st.line]).join(" / ");
    entries.push(
      buildEntry({
        name: `${st.name} Metro`,
        sub: `${lineList} Line${isOpen ? "" : " (Under construction)"}`,
        kind: "metro",
        lat: st.lat,
        lng: st.lng,
        weight: isOpen ? 3.0 : 1.5,
        alts: [st.name, ...(st.aliases || [])],
      })
    );
  }

  // 2. Presets (weight 2) per §6.13
  for (const pr of PRESET_DESTINATIONS) {
    entries.push(
      buildEntry({
        name: pr.name,
        sub: `Popular · ${pr.locality}`,
        kind: "preset",
        lat: pr.lat,
        lng: pr.lng,
        weight: 2.0,
        alts: [pr.locality],
      })
    );
  }

  // 3. PMPML stops merged by name within 400 m: weight 1 + min(1, routes/40) per §6.13
  const stopsPath = path.join(
    process.cwd(),
    "public",
    "data",
    "pmpml",
    "stops.geojson"
  );
  if (fs.existsSync(stopsPath)) {
    try {
      const gj = JSON.parse(fs.readFileSync(stopsPath, "utf8")) as {
        features?: Array<{
          geometry?: { coordinates?: [number, number] };
          properties?: { name?: string; routes?: string; n?: number };
        }>;
      };
      const mergedStops = new Map<
        string,
        Array<{ name: string; lat: number; lng: number; routesCount: number; count: number }>
      >();

      for (const f of gj.features || []) {
        const coords = f.geometry?.coordinates;
        const name = f.properties?.name?.trim();
        if (!coords || !name) continue;
        const [lng, lat] = coords;
        const rCount =
          typeof f.properties?.n === "number"
            ? f.properties.n
            : f.properties?.routes
              ? f.properties.routes.split(",").filter(Boolean).length
              : 1;
        const nk = norm(name);
        if (!nk) continue;
        const list = mergedStops.get(nk) || [];
        let found = false;
        for (const item of list) {
          if (haversineM(item, { lat, lng }) <= 400) {
            item.lat = (item.lat * item.count + lat) / (item.count + 1);
            item.lng = (item.lng * item.count + lng) / (item.count + 1);
            item.count += 1;
            item.routesCount = Math.max(item.routesCount, rCount);
            found = true;
            break;
          }
        }
        if (!found) {
          list.push({ name, lat, lng, routesCount: rCount, count: 1 });
          mergedStops.set(nk, list);
        }
      }

      for (const list of mergedStops.values()) {
        for (const st of list) {
          const weight = 1 + Math.min(1, st.routesCount / 40);
          entries.push(
            buildEntry({
              name: st.name,
              sub: `Bus stop · ${st.routesCount} route${st.routesCount === 1 ? "" : "s"}`,
              kind: "stop",
              lat: Number(st.lat.toFixed(5)),
              lng: Number(st.lng.toFixed(5)),
              weight,
            })
          );
        }
      }
    } catch {
      // Ignore malformed stops file
    }
  }

  // 4. OSM places from public/data/osm/places.json (+ built-ins)
  const placesPath = path.join(
    process.cwd(),
    "public",
    "data",
    "osm",
    "places.json"
  );
  let osmRows: Array<[string, string, number, number, number, ...string[]]> =
    BUILTIN_PUNE_PLACES;

  if (fs.existsSync(placesPath)) {
    try {
      const loaded = JSON.parse(fs.readFileSync(placesPath, "utf8"));
      if (Array.isArray(loaded) && loaded.length > 0) {
        osmRows = [...loaded, ...BUILTIN_PUNE_PLACES];
      }
    } catch {
      // Use built-in places
    }
  }

  for (const row of osmRows) {
    const [name, sub, lat, lng, weight, ...alts] = row;
    if (!name || typeof lat !== "number" || typeof lng !== "number") continue;
    entries.push(
      buildEntry({
        name,
        sub: sub || "Place · Pune",
        kind: "place",
        lat,
        lng,
        weight: typeof weight === "number" ? weight : 1.5,
        alts,
      })
    );
  }

  cachedEntries = entries;
  return entries;
}

export function resetGazetteerCache(): void {
  cachedEntries = null;
}

function scoreEntry(
  entry: GazetteerEntry,
  qNorm: string,
  qWords: string[],
  longQWords: string[]
): number {
  let best = 0;

  for (let i = 0; i < entry.keys.length; i++) {
    const key = entry.keys[i]!;
    const keyWords = entry.wordsPerKey[i]!;
    let score = 0;

    if (key === qNorm) {
      score = 100;
    } else if (key.startsWith(qNorm)) {
      score = 70;
    } else if (key.includes(qNorm)) {
      score = 45;
    } else if (
      qWords.length > 0 &&
      qWords.every((qw) => keyWords.some((kw) => kw.startsWith(qw)))
    ) {
      score = 40;
    } else if (
      longQWords.length > 0 &&
      longQWords.every((qw) => key.includes(qw))
    ) {
      score = 20;
    }

    if (score > best) {
      best = score;
      if (best === 100) break;
    }
  }

  if (best === 0) return -Infinity;
  return best * entry.weight - 0.05 * entry.name.length;
}

/**
 * Local gazetteer search (§6.13).
 */
export function searchPlaces(
  query: string,
  limit = 8,
  options?: { excludeMetro?: boolean }
): PlaceHit[] {
  const qNorm = norm(query);
  if (!qNorm) return [];

  const qWords = qNorm.split(" ").filter(Boolean);
  const longQWords = qWords.filter((w) => w.length >= 3);
  const entries = loadGazetteer();

  const scored: Array<{ entry: GazetteerEntry; rank: number }> = [];
  for (const entry of entries) {
    if (options?.excludeMetro && entry.kind === "metro") continue;
    const rank = scoreEntry(entry, qNorm, qWords, longQWords);
    if (rank > 0) {
      scored.push({ entry, rank });
    }
  }

  scored.sort((a, b) => b.rank - a.rank);

  const seen = new Set<string>();
  const hits: PlaceHit[] = [];

  for (const { entry } of scored) {
    const dedupeKey = `${entry.kind}|${norm(entry.name)}|${entry.lat.toFixed(3)}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    hits.push({
      name: entry.name,
      sub: entry.sub,
      kind: entry.kind,
      lat: entry.lat,
      lng: entry.lng,
    });
    if (hits.length >= limit) break;
  }

  return hits;
}

/**
 * Pins Gemini's destination to the local gazetteer (§6.13):
 * For each candidate name, search (excluding metro stations unless the name says "metro");
 * pick the hit nearest Gemini's guess within 5 km, else the first hit within 20 km of the station;
 * null keeps Gemini's coordinates.
 */
export function resolveDestination(
  names: string[],
  guess: LatLng | null,
  station: LatLng
): PlaceHit | null {
  for (const rawName of names) {
    const clean = rawName?.trim();
    if (!clean) continue;
    const mentionsMetro = /\bmetro\b/i.test(clean);
    const hits = searchPlaces(clean, 12, { excludeMetro: !mentionsMetro });
    if (hits.length === 0) continue;

    if (
      guess &&
      Number.isFinite(guess.lat) &&
      Number.isFinite(guess.lng) &&
      !(guess.lat === 0 && guess.lng === 0)
    ) {
      let bestNearGuess: PlaceHit | null = null;
      let bestDistKm = Infinity;
      for (const h of hits) {
        const dKm = haversineKm(guess, h);
        if (dKm <= 5 && dKm < bestDistKm) {
          bestDistKm = dKm;
          bestNearGuess = h;
        }
      }
      if (bestNearGuess) return bestNearGuess;
    }

    for (const h of hits) {
      if (haversineKm(station, h) <= 20) {
        return h;
      }
    }
  }

  return null;
}

/**
 * Well-known places (not roads or housing) in a distance band, best first (§6.13).
 */
export function landmarksNear(
  at: LatLng,
  minKm: number,
  maxKm: number,
  minWeight = 1.8
): PlaceHit[] {
  const entries = loadGazetteer();
  const candidates: Array<{ entry: GazetteerEntry; weight: number }> = [];

  for (const entry of entries) {
    if (entry.kind === "metro" || entry.kind === "stop") continue;
    if (entry.weight < minWeight) continue;
    const subLower = entry.sub.toLowerCase();
    if (subLower.startsWith("road") || subLower.startsWith("housing")) continue;
    const dKm = haversineKm(at, entry);
    if (dKm >= minKm && dKm <= maxKm) {
      candidates.push({ entry, weight: entry.weight });
    }
  }

  candidates.sort((a, b) => b.weight - a.weight || a.entry.name.localeCompare(b.entry.name));

  const seen = new Set<string>();
  const out: PlaceHit[] = [];
  for (const { entry } of candidates) {
    const key = `${norm(entry.name)}|${entry.lat.toFixed(3)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      name: entry.name,
      sub: entry.sub,
      kind: entry.kind,
      lat: entry.lat,
      lng: entry.lng,
    });
  }
  return out;
}
