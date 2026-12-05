import { geohashFor } from "./geo";
import type { MetroLine, Station, StationStatus } from "./types";

export const STATIONS_VERSION = "2026-12-03";

type StationRow = [
  id: string,
  name: string,
  lines: MetroLine[],
  lat: number,
  lng: number,
  status: StationStatus,
  opened?: string,
  aliases?: string[]
];

const RAW_STATIONS: StationRow[] = [
  // Purple (Line 1) — 23 stations (13 open, 10 under construction)
  ["bhakti-shakti", "Bhakti Shakti", ["Purple"], 18.66256, 73.77457, "under_construction"],
  ["nigdi", "Nigdi", ["Purple"], 18.6584, 73.7784, "under_construction"],
  ["akurdi", "Akurdi", ["Purple"], 18.65116, 73.78475, "under_construction"],
  ["chinchwad", "Chinchwad", ["Purple"], 18.63917, 73.79493, "under_construction"],
  ["pcmc", "PCMC", ["Purple"], 18.62932, 73.80329, "open", "2022-03-06", ["Pimpri"]],
  ["sant-tukaram-nagar", "Sant Tukaram Nagar", ["Purple"], 18.61452, 73.81575, "open", "2022-03-06"],
  ["nashik-phata", "Nashik Phata", ["Purple"], 18.6093, 73.8201, "open", "2022-03-06", ["Bhosari"]],
  ["kasarwadi", "Kasarwadi", ["Purple"], 18.59962, 73.82726, "open", "2022-03-06"],
  ["phugewadi", "Phugewadi", ["Purple"], 18.59111, 73.83115, "open", "2022-03-06"],
  ["dapodi", "Dapodi", ["Purple"], 18.58376, 73.83377, "open", "2023-08-01"],
  ["bopodi", "Bopodi", ["Purple"], 18.56966, 73.8381, "open", "2023-08-01"],
  ["khadki", "Khadki", ["Purple"], 18.56226, 73.84208, "open", "2025-06-21"],
  ["range-hills", "Range Hills", ["Purple"], 18.55029, 73.84581, "under_construction"],
  ["shivajinagar", "Shivaji Nagar", ["Purple"], 18.53217, 73.84966, "open", "2023-08-01", ["Shivajinagar"]],
  [
    "district-court",
    "District Court",
    ["Purple", "Aqua", "Pink"],
    18.52679,
    73.8569,
    "open",
    "2023-08-01",
    ["Civil Court"],
  ],
  ["kasba-peth", "Kasba Peth", ["Purple"], 18.52137, 73.85962, "open", "2024-09-29"],
  ["mandai", "Mahatma Phule Mandai", ["Purple"], 18.5129, 73.85701, "open", "2024-09-29", ["Mandai"]],
  ["swargate", "Swargate", ["Purple"], 18.49975, 73.85746, "open", "2024-09-29"],
  ["market-yard", "Market Yard", ["Purple"], 18.48779, 73.85752, "under_construction"],
  ["bibwewadi", "Bibwewadi", ["Purple"], 18.47523, 73.85625, "under_construction"],
  ["padmavati", "Padmavati", ["Purple"], 18.46101, 73.8581, "under_construction"],
  ["balaji-nagar", "Balaji Nagar", ["Purple"], 18.45323, 73.85838, "under_construction"],
  ["katraj", "Katraj", ["Purple"], 18.44657, 73.85901, "under_construction"],

  // Aqua (Line 2) — 17 unique stations (+ District Court interchange = 18 on line; 16 open)
  ["chandani-chowk", "Chandani Chowk", ["Aqua"], 18.50764, 73.7867, "under_construction"],
  ["kothrud-bus-depot", "Kothrud Bus Depot", ["Aqua"], 18.50813, 73.79295, "under_construction"],
  ["vanaz", "Vanaz", ["Aqua"], 18.50719, 73.80519, "open", "2022-03-06"],
  ["anand-nagar", "Anand Nagar", ["Aqua"], 18.50957, 73.81407, "open", "2022-03-06"],
  ["paud-phata", "Paud Phata", ["Aqua"], 18.50888, 73.82214, "open", "2022-03-06", ["Ideal Colony"]],
  ["sndt-college", "SNDT College", ["Aqua"], 18.50736, 73.82878, "open", "2022-03-06", ["Nal Stop"]],
  ["garware-college", "Garware College", ["Aqua"], 18.51199, 73.83805, "open", "2022-03-06"],
  ["deccan-gymkhana", "Deccan Gymkhana", ["Aqua"], 18.51645, 73.84445, "open", "2023-08-01", ["Deccan"]],
  [
    "sambhaji-udyan",
    "Chhatrapati Sambhaji Udyan",
    ["Aqua"],
    18.52008,
    73.84738,
    "open",
    "2023-08-01",
    ["Sambhaji Udyan"],
  ],
  ["pmc", "PMC", ["Aqua"], 18.52274, 73.85335, "open", "2023-08-01"],
  ["rto-pune", "RTO Pune", ["Aqua"], 18.53007, 73.8651, "open", "2023-08-01", ["Mangalwar Peth"]],
  [
    "pune-railway-station",
    "Pune Railway Station",
    ["Aqua"],
    18.52976,
    73.87241,
    "open",
    "2023-08-01",
    ["Pune Junction", "Pune Station"],
  ],
  ["ruby-hall-clinic", "Ruby Hall Clinic", ["Aqua"], 18.53272, 73.87775, "open", "2023-08-01"],
  ["bund-garden", "Bund Garden", ["Aqua"], 18.54059, 73.88344, "open", "2024-03-06"],
  ["yerwada", "Yerwada", ["Aqua"], 18.5453, 73.88662, "open", "2024-08-21", ["Yerawada"]],
  ["kalyani-nagar", "Kalyani Nagar", ["Aqua"], 18.54448, 73.9057, "open", "2024-03-06"],
  ["ramwadi", "Ramwadi", ["Aqua"], 18.55703, 73.90856, "open", "2024-03-06"],

  // Pink (Line 3) — 21 unique stations (+ District Court interchange = 22 on line; 19 open)
  ["maan", "Maan", ["Pink"], 18.57921, 73.68802, "open", "2026-11-04", ["Megapolis Circle"]],
  ["maan-midc-circle", "Maan MIDC Circle Phase-II", ["Pink"], 18.58402, 73.69482, "open", "2026-11-04"],
  [
    "hinjewadi-phase-2",
    "Maan Bus Depot",
    ["Pink"],
    18.5881,
    73.7029,
    "open",
    "2026-11-04",
    ["Hinjewadi Phase 2", "Hinjawadi Phase 2"],
  ],
  ["hinjawadi-ph2-circle-2", "Hinjawadi Phase-II Circle-II", ["Pink"], 18.5942, 73.70922, "open", "2026-11-04"],
  ["hinjawadi-ph2-circle-1", "Hinjawadi Phase-II Circle-I", ["Pink"], 18.59659, 73.71716, "open", "2026-11-04"],
  ["padmabhushan-chowk", "Padmabhushan Chowk", ["Pink"], 18.59449, 73.72783, "open", "2026-11-04"],
  [
    "wipro-circle",
    "Shivaji Chowk Hinjawadi",
    ["Pink"],
    18.59239,
    73.73736,
    "open",
    "2026-11-04",
    ["Wipro Circle", "Shivaji Chowk"],
  ],
  [
    "hinjawadi-phase-1",
    "Hinjawadi Phase-1",
    ["Pink"],
    18.59097,
    73.7463,
    "open",
    "2026-11-04",
    ["Hinjewadi Phase 1"],
  ],
  ["wakad-chowk", "Wakad Chowk", ["Pink"], 18.5903, 73.75756, "open", "2026-11-04"],
  [
    "balewadi-stadium",
    "Sports Complex Mahalunge",
    ["Pink"],
    18.57971,
    73.76154,
    "open",
    "2026-11-04",
    ["Balewadi Stadium"],
  ],
  ["mitcon-balewadi", "MITCON Balewadi", ["Pink"], 18.57503, 73.76606, "open", "2026-11-04"],
  ["rk-laxman-museum", "R K Laxman Museum Balewadi", ["Pink"], 18.57434, 73.77185, "open", "2026-11-04"],
  ["balewadi-high-street", "Balewadi High Street", ["Pink"], 18.57051, 73.77484, "open", "2026-11-25"],
  ["balewadi-phata", "Balewadi Phata", ["Pink"], 18.56419, 73.77977, "under_construction"],
  ["baner-gaon", "Baner Gaon", ["Pink"], 18.5592, 73.7906, "under_construction", "2027"],
  ["baner-pashan-link-road", "Baner-Pashan Link Road", ["Pink"], 18.55496, 73.79767, "open", "2026-11-04"],
  ["aundh", "Aundh", ["Pink"], 18.55031, 73.80826, "open", "2026-11-04"],
  ["sakal-nagar", "Sakal Nagar", ["Pink"], 18.54633, 73.81967, "open", "2026-11-04"],
  [
    "sppu",
    "Savitribai Phule Pune University",
    ["Pink"],
    18.54235,
    73.82717,
    "open",
    "2026-11-04",
    ["SPPU", "Pune University"],
  ],
  ["bhosale-nagar-rbi", "Bhosale Nagar RBI", ["Pink"], 18.53637, 73.83669, "under_construction", "2027"],
  ["agriculture-college", "Agriculture College", ["Pink"], 18.53301, 73.84149, "open", "2026-11-04"],
];

export const ALL_STATIONS: Station[] = RAW_STATIONS.map(
  ([id, name, lines, lat, lng, status, opened, aliases]) => ({
    id,
    name,
    line: lines[0],
    lines,
    lat,
    lng,
    status,
    ...(opened ? { opened } : {}),
    ...(aliases && aliases.length > 0 ? { aliases } : {}),
    geohash: geohashFor(lat, lng),
  })
);

export const OPEN_STATIONS: Station[] = ALL_STATIONS.filter(
  (s) => s.status === "open"
);

export const STATION_BY_ID: Map<string, Station> = new Map(
  ALL_STATIONS.map((s) => [s.id, s])
);

export function getStationById(id?: string | null): Station | undefined {
  if (!id) return STATION_BY_ID.get("wipro-circle");
  return STATION_BY_ID.get(id);
}

/**
 * Running order per line (§6.9 & §8.4):
 * Interchange District Court inserted after PMC on Aqua and after Agriculture College on Pink.
 */
export const LINE_SEQUENCE: Record<MetroLine, string[]> = {
  Purple: [
    "bhakti-shakti",
    "nigdi",
    "akurdi",
    "chinchwad",
    "pcmc",
    "sant-tukaram-nagar",
    "nashik-phata",
    "kasarwadi",
    "phugewadi",
    "dapodi",
    "bopodi",
    "khadki",
    "range-hills",
    "shivajinagar",
    "district-court",
    "kasba-peth",
    "mandai",
    "swargate",
    "market-yard",
    "bibwewadi",
    "padmavati",
    "balaji-nagar",
    "katraj",
  ],
  Aqua: [
    "chandani-chowk",
    "kothrud-bus-depot",
    "vanaz",
    "anand-nagar",
    "paud-phata",
    "sndt-college",
    "garware-college",
    "deccan-gymkhana",
    "sambhaji-udyan",
    "pmc",
    "district-court",
    "rto-pune",
    "pune-railway-station",
    "ruby-hall-clinic",
    "bund-garden",
    "yerwada",
    "kalyani-nagar",
    "ramwadi",
  ],
  Pink: [
    "maan",
    "maan-midc-circle",
    "hinjewadi-phase-2",
    "hinjawadi-ph2-circle-2",
    "hinjawadi-ph2-circle-1",
    "padmabhushan-chowk",
    "wipro-circle",
    "hinjawadi-phase-1",
    "wakad-chowk",
    "balewadi-stadium",
    "mitcon-balewadi",
    "rk-laxman-museum",
    "balewadi-high-street",
    "balewadi-phata",
    "baner-gaon",
    "baner-pashan-link-road",
    "aundh",
    "sakal-nagar",
    "sppu",
    "bhosale-nagar-rbi",
    "agriculture-college",
    "district-court",
  ],
};

export const LINE_COLORS: Record<MetroLine, string> = {
  Purple: "#7b2d8e",
  Aqua: "#00a3b4",
  Pink: "#e4007c",
};

export interface PresetDestination {
  name: string;
  locality: string;
  lat: number;
  lng: number;
}

/** 8 preset destinations (§8.5), used as parse fallback and in search */
export const PRESET_DESTINATIONS: PresetDestination[] = [
  { name: "Blue Ridge Township", locality: "Hinjawadi Phase 1", lat: 18.57825, lng: 73.73746 },
  { name: "Datta Mandir, Wakad", locality: "Wakad", lat: 18.5962, lng: 73.7637 },
  { name: "Balewadi High Street", locality: "Balewadi", lat: 18.57051, lng: 73.77484 },
  { name: "Infosys Circle, Phase 2", locality: "Hinjawadi Phase 2", lat: 18.59659, lng: 73.71716 },
  { name: "FC Road (Fergusson College Gate)", locality: "Shivajinagar", lat: 18.5223, lng: 73.8415 },
  { name: "Model Colony, Deep Bungalow Chowk", locality: "Model Colony", lat: 18.5318, lng: 73.8358 },
  { name: "Prabhat Road Lane 5", locality: "Deccan", lat: 18.5142, lng: 73.8367 },
  { name: "Kothrud Depot / Paud Road", locality: "Kothrud", lat: 18.50813, lng: 73.79295 },
];
