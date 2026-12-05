import fs from "node:fs";
import path from "node:path";
import { unzipSync } from "fflate";
import { ALL_STATIONS } from "../src/lib/metro-stations";
import { haversineM, PUNE_KX, PUNE_KY } from "../src/lib/geo";

const GTFS_ZIP_URL =
  "https://raw.githubusercontent.com/croyla/pmpml-gtfs/main/pmpml_gtfs.zip";

function parseCsv(text: string): Array<Record<string, string>> {
  const lines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  if (lines.length === 0) return [];

  const splitRow = (line: string): string[] => {
    const out: string[] = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]!;
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === "," && !inQuotes) {
        out.push(cur);
        cur = "";
      } else {
        cur += ch;
      }
    }
    out.push(cur);
    return out;
  };

  const headers = splitRow(lines[0]!.replace(/^\uFEFF/, "")).map((h) => h.trim());
  const rows: Array<Record<string, string>> = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]?.trim();
    if (!line) continue;
    const cols = splitRow(line);
    const rec: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      rec[headers[c]!] = (cols[c] || "").trim();
    }
    rows.push(rec);
  }
  return rows;
}

/** Douglas-Peucker polyline simplification in metres (tolerance = 6 m per §8.8) */
function simplifyCoords(
  pts: Array<[number, number]>,
  tolM = 6
): Array<[number, number]> {
  if (pts.length <= 2) return pts;

  const sqTol = tolM * tolM;
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;

  const stack: Array<[number, number]> = [[0, pts.length - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop()!;
    let maxSqDist = 0;
    let index = -1;

    const [x1, y1] = pts[first]!;
    const [x2, y2] = pts[last]!;
    const dx = (x2 - x1) * PUNE_KX;
    const dy = (y2 - y1) * PUNE_KY;
    const lenSq = dx * dx + dy * dy;

    for (let i = first + 1; i < last; i++) {
      const [px, py] = pts[i]!;
      const vx = (px - x1) * PUNE_KX;
      const vy = (py - y1) * PUNE_KY;
      const t =
        lenSq > 1e-6 ? Math.max(0, Math.min(1, (vx * dx + vy * dy) / lenSq)) : 0;
      const ex = vx - t * dx;
      const ey = vy - t * dy;
      const sq = ex * ex + ey * ey;
      if (sq > maxSqDist) {
        maxSqDist = sq;
        index = i;
      }
    }

    if (maxSqDist > sqTol && index !== -1) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }

  const out: Array<[number, number]> = [];
  for (let i = 0; i < pts.length; i++) {
    if (keep[i]) {
      out.push([Number(pts[i]![0].toFixed(5)), Number(pts[i]![1].toFixed(5))]);
    }
  }
  return out;
}

function parseGtfsTimeToMinutes(hms: string): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(hms);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function fmtMinToHm(mins: number): string {
  const h = Math.floor(mins / 60) % 24;
  const m = mins % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

async function main() {
  const zipArg = process.argv[2];
  let zipBytes: Uint8Array;

  if (zipArg && fs.existsSync(zipArg)) {
    console.log(`[data:bus] Reading local GTFS zip ${zipArg}`);
    zipBytes = new Uint8Array(fs.readFileSync(zipArg));
  } else {
    console.log(`[data:bus] Downloading ${GTFS_ZIP_URL}…`);
    const res = await fetch(GTFS_ZIP_URL);
    if (!res.ok) {
      throw new Error(`Failed to download GTFS zip: HTTP ${res.status}`);
    }
    zipBytes = new Uint8Array(await res.arrayBuffer());
  }

  const files = unzipSync(zipBytes);
  const readTxt = (name: string): string => {
    const entry =
      files[name] ||
      Object.entries(files).find(([k]) => k.endsWith(`/${name}`) || k === name)?.[1];
    return entry ? new TextDecoder("utf-8").decode(entry) : "";
  };

  const feedInfo = parseCsv(readTxt("feed_info.txt"));
  const routesRows = parseCsv(readTxt("routes.txt"));
  const stopsRows = parseCsv(readTxt("stops.txt"));
  const tripsRows = parseCsv(readTxt("trips.txt"));
  const stopTimesRows = parseCsv(readTxt("stop_times.txt"));
  const shapesRows = parseCsv(readTxt("shapes.txt"));

  const stopsById = new Map<
    string,
    { id: string; name: string; lat: number; lng: number }
  >();
  for (const r of stopsRows) {
    const id = r.stop_id;
    const lat = Number(r.stop_lat);
    const lng = Number(r.stop_lon);
    if (!id || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    stopsById.set(id, {
      id,
      name: r.stop_name || id,
      lat,
      lng,
    });
  }

  const routesById = new Map<
    string,
    { id: string; sn: string; longName: string }
  >();
  for (const r of routesRows) {
    if (!r.route_id) continue;
    routesById.set(r.route_id, {
      id: r.route_id,
      sn: r.route_short_name || r.route_id,
      longName: r.route_long_name || "",
    });
  }

  // Group shapes
  const shapesById = new Map<
    string,
    Array<{ seq: number; lng: number; lat: number }>
  >();
  for (const s of shapesRows) {
    const sid = s.shape_id;
    const lat = Number(s.shape_pt_lat);
    const lng = Number(s.shape_pt_lon);
    const seq = Number(s.shape_pt_sequence || 0);
    if (!sid || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    let arr = shapesById.get(sid);
    if (!arr) {
      arr = [];
      shapesById.set(sid, arr);
    }
    arr.push({ seq, lng, lat });
  }
  for (const arr of shapesById.values()) {
    arr.sort((a, b) => a.seq - b.seq);
  }

  // Group stop_times by trip_id
  const tripStops = new Map<
    string,
    Array<{ seq: number; stopId: string; depMin: number | null }>
  >();
  for (const st of stopTimesRows) {
    const tid = st.trip_id;
    const stopId = st.stop_id;
    if (!tid || !stopId) continue;
    let arr = tripStops.get(tid);
    if (!arr) {
      arr = [];
      tripStops.set(tid, arr);
    }
    arr.push({
      seq: Number(st.stop_sequence || 0),
      stopId,
      depMin: parseGtfsTimeToMinutes(st.departure_time || st.arrival_time || ""),
    });
  }
  for (const arr of tripStops.values()) {
    arr.sort((a, b) => a.seq - b.seq);
  }

  // Check whether routes.txt is already directional (~689) or needs direction_id suffix
  const uniqueRouteIds = new Set(tripsRows.map((t) => t.route_id).filter(Boolean));
  const splitByDirection = uniqueRouteIds.size < 450;

  interface RouteDirAcc {
    id: string;
    sn: string;
    headsign: string;
    tripsCount: number;
    longestStops: string[];
    bestShapeId: string;
    firstDepMin: number;
    lastDepMin: number;
    hours: number[];
  }

  const routeDirs = new Map<string, RouteDirAcc>();

  for (const tr of tripsRows) {
    const baseRoute = routesById.get(tr.route_id);
    if (!baseRoute) continue;
    const dirKey = splitByDirection
      ? `${tr.route_id}_${tr.direction_id || "0"}`
      : tr.route_id;

    const stList = tripStops.get(tr.trip_id) || [];
    if (stList.length < 2) continue;

    let acc = routeDirs.get(dirKey);
    if (!acc) {
      acc = {
        id: dirKey,
        sn: baseRoute.sn,
        headsign: tr.trip_headsign || baseRoute.longName || "",
        tripsCount: 0,
        longestStops: [],
        bestShapeId: tr.shape_id || "",
        firstDepMin: Infinity,
        lastDepMin: -Infinity,
        hours: new Array<number>(24).fill(0),
      };
      routeDirs.set(dirKey, acc);
    }

    acc.tripsCount += 1;
    const firstDep = stList[0]?.depMin;
    if (firstDep !== null && firstDep !== undefined) {
      if (firstDep < acc.firstDepMin) acc.firstDepMin = firstDep;
      if (firstDep > acc.lastDepMin) acc.lastDepMin = firstDep;
      const h = Math.floor(firstDep / 60) % 24;
      if (h >= 0 && h < 24) acc.hours[h]! += 1;
    }

    // Collapse back-to-back duplicate stops (§8.8)
    const collapsed: string[] = [];
    for (const item of stList) {
      if (
        stopsById.has(item.stopId) &&
        collapsed[collapsed.length - 1] !== item.stopId
      ) {
        collapsed.push(item.stopId);
      }
    }

    if (collapsed.length > acc.longestStops.length) {
      acc.longestStops = collapsed;
      if (tr.shape_id) acc.bestShapeId = tr.shape_id;
      if (tr.trip_headsign) acc.headsign = tr.trip_headsign;
    }
  }

  const routeStopsJson: Record<string, { sn: string; to: string; s: string[] }> = {};
  const timetableJson: Record<
    string,
    { sn: string; first: string; last: string; trips: number; hours: number[] }
  > = {};
  const routeFeatures: GeoJSON.Feature[] = [];
  const servedStopRoutes = new Map<string, Set<string>>();

  for (const acc of routeDirs.values()) {
    if (acc.longestStops.length < 2) continue;

    const firstStop = stopsById.get(acc.longestStops[0]!)!;
    const lastStop = stopsById.get(
      acc.longestStops[acc.longestStops.length - 1]!
    )!;
    const fromName = firstStop.name;
    const toName = acc.headsign || lastStop.name;

    routeStopsJson[acc.id] = {
      sn: acc.sn,
      to: toName,
      s: acc.longestStops,
    };

    timetableJson[acc.id] = {
      sn: acc.sn,
      first: Number.isFinite(acc.firstDepMin)
        ? fmtMinToHm(acc.firstDepMin)
        : "06:00",
      last: Number.isFinite(acc.lastDepMin)
        ? fmtMinToHm(acc.lastDepMin)
        : "22:30",
      trips: acc.tripsCount,
      hours: acc.hours,
    };

    for (const sid of acc.longestStops) {
      let rs = servedStopRoutes.get(sid);
      if (!rs) {
        rs = new Set();
        servedStopRoutes.set(sid, rs);
      }
      rs.add(acc.sn);
    }

    const shapePts = acc.bestShapeId ? shapesById.get(acc.bestShapeId) : undefined;
    const rawCoords: Array<[number, number]> =
      shapePts && shapePts.length >= 2
        ? shapePts.map((p) => [p.lng, p.lat])
        : acc.longestStops.map((sid) => {
            const st = stopsById.get(sid)!;
            return [st.lng, st.lat];
          });

    const simplified = simplifyCoords(rawCoords, 6);
    routeFeatures.push({
      type: "Feature",
      properties: {
        id: acc.id,
        sn: acc.sn,
        from: fromName,
        to: toName,
        trips: acc.tripsCount,
      },
      geometry: {
        type: "LineString",
        coordinates: simplified,
      },
    });
  }

  // Served stops GeoJSON
  const stopFeatures: GeoJSON.Feature[] = [];
  const servedStopsList: Array<{
    id: string;
    name: string;
    lat: number;
    lng: number;
    routes: string[];
  }> = [];

  for (const [sid, routeSet] of servedStopRoutes.entries()) {
    const st = stopsById.get(sid);
    if (!st) continue;
    const routeArr = Array.from(routeSet).sort();
    servedStopsList.push({
      id: st.id,
      name: st.name,
      lat: st.lat,
      lng: st.lng,
      routes: routeArr,
    });
    stopFeatures.push({
      type: "Feature",
      properties: {
        id: st.id,
        name: st.name,
        routes: routeArr.join(","),
        n: routeArr.length,
      },
      geometry: {
        type: "Point",
        coordinates: [Number(st.lng.toFixed(5)), Number(st.lat.toFixed(5))],
      },
    });
  }

  // station-bus.json: stops & routes within 500 m of all 61 stations (§8.8)
  const stationBusJson: Record<
    string,
    { stops: Array<{ id: string; name: string; m: number }>; routes: string[] }
  > = {};

  for (const station of ALL_STATIONS) {
    const nearStops: Array<{ id: string; name: string; m: number }> = [];
    const routeSet = new Set<string>();

    for (const st of servedStopsList) {
      const m = Math.round(haversineM(station, st));
      if (m <= 500) {
        nearStops.push({ id: st.id, name: st.name, m });
        for (const r of st.routes) routeSet.add(r);
      }
    }
    nearStops.sort((a, b) => a.m - b.m);
    stationBusJson[station.id] = {
      stops: nearStops,
      routes: Array.from(routeSet).sort(),
    };
  }

  const outDir = path.join(process.cwd(), "public", "data", "pmpml");
  fs.mkdirSync(outDir, { recursive: true });

  fs.writeFileSync(
    path.join(outDir, "routes.geojson"),
    JSON.stringify({ type: "FeatureCollection", features: routeFeatures })
  );
  fs.writeFileSync(
    path.join(outDir, "stops.geojson"),
    JSON.stringify({ type: "FeatureCollection", features: stopFeatures })
  );
  fs.writeFileSync(
    path.join(outDir, "route-stops.json"),
    JSON.stringify(routeStopsJson)
  );
  fs.writeFileSync(
    path.join(outDir, "timetable.json"),
    JSON.stringify(timetableJson)
  );
  fs.writeFileSync(
    path.join(outDir, "station-bus.json"),
    JSON.stringify(stationBusJson)
  );

  const fInfo = feedInfo[0] || {};
  fs.writeFileSync(
    path.join(outDir, "meta.json"),
    JSON.stringify(
      {
        builtAt: new Date().toISOString(),
        feedStartDate: fInfo.feed_start_date || "20261114",
        feedEndDate: fInfo.feed_end_date || "20270513",
        publisher: fInfo.feed_publisher_name || "BLRTransit / croyla/pmpml-gtfs",
        source: GTFS_ZIP_URL,
        licence: "Bus data: PMPML GTFS via croyla/pmpml-gtfs (MIT-0), published by BLRTransit.",
        counts: {
          routes: routeFeatures.length,
          stops: stopFeatures.length,
          stations: ALL_STATIONS.length,
        },
      },
      null,
      2
    )
  );

  console.log(
    `[data:bus] Done! ${routeFeatures.length} route directions, ${stopFeatures.length} stops, ${ALL_STATIONS.length} stations.`
  );
}

main().catch((err) => {
  console.error("[data:bus] Fatal:", err);
  process.exit(1);
});
