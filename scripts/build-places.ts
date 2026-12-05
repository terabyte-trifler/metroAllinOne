import fs from "node:fs";
import path from "node:path";

const BBOX = "18.40,73.68,18.74,74.05";
const OVERPASS_URL = "https://overpass-api.de/api/interpreter";

interface OsmElement {
  type: "node" | "way" | "relation";
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

const QUERIES: Record<string, string> = {
  places: `[out:json][timeout:180];(
    nwr["place"](${BBOX});
    nwr["railway"~"^(station|halt)$"](${BBOX});
    nwr["aeroway"~"^(aerodrome|terminal)$"](${BBOX});
  );out center tags qt;`,
  roads: `[out:json][timeout:180];(
    way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|pedestrian)$"]["name"](${BBOX});
  );out center tags qt;`,
  pois: `[out:json][timeout:180];(
    nwr["amenity"]["name"](${BBOX});
    nwr["tourism"]["name"](${BBOX});
    nwr["historic"]["name"](${BBOX});
    nwr["leisure"]["name"](${BBOX});
    nwr["healthcare"]["name"](${BBOX});
    nwr["shop"~"^(mall|supermarket|department_store)$"]["name"](${BBOX});
  );out center tags qt;`,
  areas: `[out:json][timeout:180];(
    nwr["building"]["name"](${BBOX});
    nwr["landuse"~"^(residential|commercial|industrial|retail)$"]["name"](${BBOX});
    nwr["office"]["name"](${BBOX});
  );out center tags qt;`,
};

const SKIP_AMENITIES = new Set([
  "bench",
  "waste_basket",
  "waste_disposal",
  "drinking_water",
  "toilets",
  "parking_entrance",
  "parking_space",
  "bicycle_parking",
  "motorcycle_parking",
  "atm",
  "post_box",
  "vending_machine",
  "telephone",
  "recycling",
]);

const BIG_AMENITIES = new Set([
  "hospital",
  "college",
  "university",
  "bus_station",
  "townhall",
  "courthouse",
  "marketplace",
  "cinema",
  "theatre",
  "place_of_worship",
]);

async function fetchOverpass(
  label: string,
  query: string
): Promise<OsmElement[]> {
  for (let attempt = 1; attempt <= 15; attempt++) {
    try {
      console.log(`[data:places] Fetching ${label} (attempt ${attempt}/15)…`);
      const res = await fetch(OVERPASS_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": "LastMile.Pune/2.0 (OSM gazetteer builder)",
        },
        body: `data=${encodeURIComponent(query)}`,
      });
      if (res.status === 429 || res.status === 502 || res.status === 504) {
        console.warn(`[data:places] ${label}: HTTP ${res.status}, waiting 20s…`);
        await new Promise((r) => setTimeout(r, 20_000));
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as { elements?: OsmElement[] };
      return json.elements || [];
    } catch (err) {
      if (attempt === 15) throw err;
      console.warn(
        `[data:places] ${label} failed (${
          err instanceof Error ? err.message : String(err)
        }), retrying in 20s…`
      );
      await new Promise((r) => setTimeout(r, 20_000));
    }
  }
  return [];
}

function hasDevanagari(s: string): boolean {
  return /[\u0900-\u097F]/.test(s);
}

function distMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dy = (lat2 - lat1) * 110_574;
  const dx = (lng2 - lng1) * 105_530;
  return Math.hypot(dx, dy);
}

function normKey(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\u0900-\u097f]+/g, " ")
    .trim();
}

interface RawCandidate {
  name: string;
  alts: Set<string>;
  kindLabel: string;
  isRoad: boolean;
  lat: number;
  lng: number;
  weight: number;
  count: number;
  addrLocality?: string;
}

function classifyElement(
  el: OsmElement
): { weight: number; kindLabel: string; isRoad: boolean } | null {
  const t = el.tags || {};

  // Skip metro stations — they come from metro-stations.ts
  if (
    t.station === "subway" ||
    t.station === "light_rail" ||
    t.subway === "yes" ||
    /metro/i.test(t.operator || "") ||
    /metro/i.test(t.network || "")
  ) {
    return null;
  }

  if (t.aeroway === "aerodrome" || t.aeroway === "terminal") {
    return { weight: 2.8, kindLabel: "Airport", isRoad: false };
  }

  if (t.railway === "station" || t.railway === "halt") {
    return { weight: 2.6, kindLabel: "Railway station", isRoad: false };
  }

  if (t.place) {
    const p = t.place;
    const isChowk = /chowk|chauk/i.test(t.name || t["name:en"] || "");
    if (p === "city") return { weight: 3.0, kindLabel: "City", isRoad: false };
    if (p === "town") return { weight: 2.8, kindLabel: "Town", isRoad: false };
    if (p === "suburb") return { weight: 2.7, kindLabel: "Suburb", isRoad: false };
    if (p === "neighbourhood" || p === "quarter")
      return { weight: 2.4, kindLabel: "Area", isRoad: false };
    if (p === "village") return { weight: 2.2, kindLabel: "Village", isRoad: false };
    if (p === "locality") return { weight: 2.1, kindLabel: "Locality", isRoad: false };
    if (p === "square" || isChowk)
      return { weight: 2.0, kindLabel: "Chowk", isRoad: false };
    if (p === "hamlet") return { weight: 1.6, kindLabel: "Area", isRoad: false };
    return { weight: 1.5, kindLabel: "Place", isRoad: false };
  }

  if (t.highway) {
    return { weight: 1.5, kindLabel: "Road", isRoad: true };
  }

  if (t.shop) {
    if (t.shop === "mall") return { weight: 2.0, kindLabel: "Mall", isRoad: false };
    return { weight: 1.3, kindLabel: "Shop", isRoad: false };
  }

  if (t.amenity) {
    if (SKIP_AMENITIES.has(t.amenity)) return null;
    if (BIG_AMENITIES.has(t.amenity)) {
      const label = t.amenity
        .replace(/_/g, " ")
        .replace(/^\w/, (c) => c.toUpperCase());
      return { weight: 1.9, kindLabel: label, isRoad: false };
    }
    return { weight: 1.15, kindLabel: "Amenity", isRoad: false };
  }

  if (t.tourism) {
    if (["attraction", "museum", "hotel"].includes(t.tourism)) {
      return { weight: 1.8, kindLabel: "Landmark", isRoad: false };
    }
    return { weight: 1.2, kindLabel: "Tourism", isRoad: false };
  }

  if (t.historic) {
    return { weight: 1.8, kindLabel: "Heritage", isRoad: false };
  }

  if (t.leisure) {
    if (["park", "stadium", "garden"].includes(t.leisure)) {
      const label = t.leisure.replace(/^\w/, (c) => c.toUpperCase());
      return { weight: 1.6, kindLabel: label, isRoad: false };
    }
    return { weight: 1.1, kindLabel: "Leisure", isRoad: false };
  }

  if (t.healthcare) {
    return { weight: 1.3, kindLabel: "Healthcare", isRoad: false };
  }

  if (t.office) {
    return { weight: 1.3, kindLabel: "IT office", isRoad: false };
  }

  if (t.landuse) {
    const kindLabel =
      t.landuse === "residential"
        ? "Housing"
        : t.landuse === "commercial"
          ? "Commercial"
          : t.landuse === "industrial"
            ? "Industrial"
            : "Area";
    return { weight: 1.3, kindLabel, isRoad: false };
  }

  if (t.building) {
    return { weight: 1.15, kindLabel: "Building", isRoad: false };
  }

  return null;
}

async function main() {
  const cacheDir = process.argv[2];
  const allElements: OsmElement[] = [];

  for (const [key, q] of Object.entries(QUERIES)) {
    const cacheFile = cacheDir ? path.join(cacheDir, `${key}.json`) : null;
    if (cacheFile && fs.existsSync(cacheFile)) {
      console.log(`[data:places] Loading cached ${cacheFile}`);
      const parsed = JSON.parse(fs.readFileSync(cacheFile, "utf8")) as {
        elements?: OsmElement[];
      };
      allElements.push(...(parsed.elements || []));
    } else {
      const els = await fetchOverpass(key, q);
      if (cacheFile) {
        fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
        fs.writeFileSync(cacheFile, JSON.stringify({ elements: els }));
      }
      allElements.push(...els);
      await new Promise((r) => setTimeout(r, 1500));
    }
  }

  const localities: Array<{ name: string; lat: number; lng: number }> = [];
  const addrBuckets = new Map<string, Array<[number, number]>>();
  const byNormName = new Map<string, RawCandidate[]>();

  for (const el of allElements) {
    const lat = el.lat ?? el.center?.lat;
    const lng = el.lon ?? el.center?.lon;
    if (typeof lat !== "number" || typeof lng !== "number") continue;

    const tags = el.tags || {};
    const addrSub = tags["addr:suburb"] || tags["addr:neighbourhood"] || tags["addr:Place"];
    if (addrSub) {
      const list = addrBuckets.get(addrSub) || [];
      list.push([lat, lng]);
      addrBuckets.set(addrSub, list);
    }

    const rawMain = tags.name?.trim();
    const rawEn = tags["name:en"]?.trim();
    const primaryName =
      rawMain && !hasDevanagari(rawMain)
        ? rawMain
        : rawEn || rawMain;
    if (!primaryName || primaryName.length < 2) continue;

    const cls = classifyElement(el);
    if (!cls) continue;

    if (
      tags.place &&
      ["suburb", "neighbourhood", "quarter", "village", "locality", "town"].includes(
        tags.place
      )
    ) {
      localities.push({ name: primaryName, lat, lng });
    }

    const alts = new Set<string>();
    for (const k of [
      "name",
      "name:en",
      "name:mr",
      "official_name",
      "short_name",
      "loc_name",
      "old_name",
      "alt_name",
    ]) {
      const v = tags[k]?.trim();
      if (v) {
        for (const piece of v.split(";")) {
          const clean = piece.trim();
          if (clean && clean !== primaryName) alts.add(clean);
        }
      }
    }

    const nk = normKey(primaryName);
    if (!nk) continue;

    const bucket = byNormName.get(nk) || [];
    const mergeDist = cls.isRoad ? 1500 : 300;
    let merged = false;
    for (const item of bucket) {
      if (item.isRoad === cls.isRoad && distMeters(item.lat, item.lng, lat, lng) <= mergeDist) {
        item.lat = (item.lat * item.count + lat) / (item.count + 1);
        item.lng = (item.lng * item.count + lng) / (item.count + 1);
        item.count += 1;
        if (cls.weight > item.weight) {
          item.weight = cls.weight;
          item.kindLabel = cls.kindLabel;
        }
        for (const a of alts) item.alts.add(a);
        merged = true;
        break;
      }
    }

    if (!merged) {
      bucket.push({
        name: primaryName,
        alts,
        kindLabel: cls.kindLabel,
        isRoad: cls.isRoad,
        lat,
        lng,
        weight: cls.weight,
        count: 1,
        addrLocality: addrSub,
      });
      byNormName.set(nk, bucket);
    }
  }

  // Add localities inferred from addresses if missing a place node (Appendix D)
  const existingLocNorms = new Set(localities.map((l) => normKey(l.name)));
  for (const [locName, pts] of addrBuckets.entries()) {
    const nk = normKey(locName);
    if (!nk || existingLocNorms.has(nk) || pts.length < 3) continue;
    const lats = pts.map((p) => p[0]).sort((a, b) => a - b);
    const lngs = pts.map((p) => p[1]).sort((a, b) => a - b);
    const mid = Math.floor(pts.length / 2);
    const lat = lats[mid]!;
    const lng = lngs[mid]!;
    localities.push({ name: locName, lat, lng });
    existingLocNorms.add(nk);
    if (!byNormName.has(nk)) {
      byNormName.set(nk, [
        {
          name: locName,
          alts: new Set(),
          kindLabel: "Locality",
          isRoad: false,
          lat,
          lng,
          weight: 2.1,
          count: pts.length,
        },
      ]);
    }
  }

  function nearestLocality(lat: number, lng: number, selfName: string): string {
    let best = "";
    let bestD = 3500;
    const selfNorm = normKey(selfName);
    for (const loc of localities) {
      if (normKey(loc.name) === selfNorm) continue;
      const d = distMeters(lat, lng, loc.lat, loc.lng);
      if (d < bestD) {
        bestD = d;
        best = loc.name;
      }
    }
    return best || "Pune";
  }

  type PlaceRow = [string, string, number, number, number, ...string[]];
  const rows: PlaceRow[] = [];

  for (const bucket of byNormName.values()) {
    for (const item of bucket) {
      let weight = item.weight;
      if (item.isRoad && item.count > 1) {
        weight = Math.min(2.0, Number((1.5 + Math.min(0.4, (item.count - 1) * 0.05)).toFixed(2)));
      }
      const loc = item.addrLocality || nearestLocality(item.lat, item.lng, item.name);
      const sub = `${item.kindLabel} · ${loc}`;
      const altList = Array.from(item.alts).slice(0, 5);
      rows.push([
        item.name,
        sub,
        Number(item.lat.toFixed(5)),
        Number(item.lng.toFixed(5)),
        Number(weight.toFixed(2)),
        ...altList,
      ]);
    }
  }

  rows.sort((a, b) => b[4] - a[4] || a[0].localeCompare(b[0]));

  const osmDir = path.join(process.cwd(), "public", "data", "osm");
  fs.mkdirSync(osmDir, { recursive: true });
  fs.writeFileSync(path.join(osmDir, "places.json"), JSON.stringify(rows));

  const metaPath = path.join(osmDir, "meta.json");
  let existingMeta: Record<string, unknown> = {};
  if (fs.existsSync(metaPath)) {
    try {
      existingMeta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    } catch {
      existingMeta = {};
    }
  }
  fs.writeFileSync(
    metaPath,
    JSON.stringify(
      {
        ...existingMeta,
        placesBuiltAt: new Date().toISOString(),
        bbox: BBOX,
        placesCount: rows.length,
        source: "OpenStreetMap via Overpass API",
        licence: "Map data © OpenStreetMap contributors (ODbL)",
      },
      null,
      2
    )
  );

  console.log(`[data:places] Wrote ${rows.length} gazetteer places to public/data/osm/places.json`);
}

main().catch((err) => {
  console.error("[data:places] Fatal:", err);
  process.exit(1);
});
