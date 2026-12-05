import fs from "node:fs";
import path from "node:path";
import {
  getLiveBuses,
  getRouteStopsMap,
  type LiveBusSnapshot,
} from "./buses";
import { haversineKm, haversineM, istHour, istMinuteOfDay, PUNE_KX, PUNE_KY } from "./geo";
import {
  LINE_COLORS,
  LINE_SEQUENCE,
  OPEN_STATIONS,
  STATION_BY_ID,
} from "./metro-stations";
import { roadRoute } from "./road-route";
import {
  alertsNearPolyline,
  autoCorridorSpeedFromFeed,
  citySpeedFromFeed,
  getActiveTrafficIncidents,
  getSpeedsFeed,
  segmentSpeedByKey,
  type SpeedsFeed,
  type TrafficIncidentAlert,
} from "./traffic";
import type { LatLng, MetroLine } from "./types";
import {
  buildWalkField,
  distances,
  getWalkGraph,
  walkRoute,
} from "./walk";

// Constants (§6.9 verbatim)
const WALK_KMH = 4.8;
const WALK_MPS = (WALK_KMH * 1000) / 3600;
const WALK_WEIGHT = 1.3;
const ACCESS_WALK_MAX_M = 1560;
const TRANSFER_WALK_MAX_M = 520;
const DIRECT_WALK_MAX_M = 2000;
const AUTO_MIN_KM = 0.8;
const AUTO_MAX_KM = 7.0;
const AUTO_POOL_WAIT_S = 240; // 4 min
const AUTO_PENALTY_S = 240;
const TRANSFER_PENALTY_S = 180;
const METRO_KMH = 33;
const METRO_DWELL_S = 30;
const BUS_DWELL_S = 15;
const LIVE_LOOKAHEAD_S = 45 * 60;

export type LegTimingSource = "live" | "timetable" | "estimate";

export interface PlanLeg {
  mode: "walk" | "bus" | "metro" | "auto";
  fromName: string;
  toName: string;
  startTime: number; // epoch s
  endTime: number; // epoch s
  waitSec: number;
  distanceM: number;
  geometry: [number, number][]; // [lng, lat][]
  timingSource: LegTimingSource;
  // Bus metadata
  routeId?: string;
  routeShortName?: string;
  towards?: string;
  stopsCount?: number;
  headwayMin?: number;
  busReg?: string;
  ac?: boolean;
  // Metro metadata
  metroLine?: MetroLine;
  lineColor?: string;
  stationsCount?: number;
  // Auto metadata
  stationId?: string;
  km?: number;
  soloFare?: number;
  poolShare?: number;
  poolUrl?: string;
  alerts?: TrafficIncidentAlert[];
}

export interface PlanItinerary {
  label: string;
  departureTime: number; // epoch s
  arrivalTime: number; // epoch s
  durationSec: number;
  legs: PlanLeg[];
}

export interface JourneyPlanOutput {
  from: LatLng & { name: string };
  to: LatLng & { name: string };
  at: number; // epoch s
  itineraries: PlanItinerary[];
  liveBuses: number;
  traffic: {
    cityKmh: number;
    typicalKmh: number;
    source: string;
  };
  notes: string[];
}

interface PlannerNode {
  idx: number;
  key: string; // "stop:<id>" or "metro:<id>"
  kind: "stop" | "metro";
  rawId: string;
  name: string;
  lat: number;
  lng: number;
}

interface TransitLine {
  id: string;
  kind: "bus" | "metro";
  shortName: string;
  towards: string;
  metroLine?: MetroLine;
  nodeIndices: number[];
  segMeters: number[];
  /** Precomputed speeds-feed keys "fromStop|toStop" per segment (bus lines only). */
  segKeys?: string[];
  baseHeadwayMin: number;
  firstDepMinOfDay: number;
  lastDepMinOfDay: number;
  hasTimetable: boolean;
}

interface TransferEdge {
  toNode: number;
  walkM: number;
}

interface PlannerGraph {
  nodes: PlannerNode[];
  stopCoords: Map<string, LatLng>;
  metroNodeIndices: number[];
  lines: TransitLine[];
  linesAtNode: Array<Array<{ lineIdx: number; posInLine: number }>>;
  transfers: TransferEdge[][];
  routeShapes: Map<string, [number, number][]>;
}

let cachedGraph: PlannerGraph | null = null;

function parseHmMin(hm: string | undefined, fallback: number): number {
  if (!hm) return fallback;
  const m = /^(\d{1,2}):(\d{2})$/.exec(hm);
  if (!m) return fallback;
  return Number(m[1]) * 60 + Number(m[2]);
}

function getPlannerGraph(): PlannerGraph {
  if (cachedGraph) return cachedGraph;

  const nodes: PlannerNode[] = [];
  const nodeByKey = new Map<string, number>();
  const stopCoords = new Map<string, LatLng>();
  const metroNodeIndices: number[] = [];

  // 1. Add all open Metro stations
  for (const st of OPEN_STATIONS) {
    const idx = nodes.length;
    const key = `metro:${st.id}`;
    nodes.push({
      idx,
      key,
      kind: "metro",
      rawId: st.id,
      name: `${st.name} Metro`,
      lat: st.lat,
      lng: st.lng,
    });
    nodeByKey.set(key, idx);
    metroNodeIndices.push(idx);
  }

  // 2. Load PMPML stops if present
  const pmpmlDir = path.join(process.cwd(), "public", "data", "pmpml");
  const stopsPath = path.join(pmpmlDir, "stops.geojson");
  if (fs.existsSync(stopsPath)) {
    try {
      const gj = JSON.parse(fs.readFileSync(stopsPath, "utf8")) as {
        features?: Array<{
          properties?: { id?: string; name?: string };
          geometry?: { coordinates?: [number, number] };
        }>;
      };
      for (const f of gj.features || []) {
        const id = f.properties?.id;
        const coords = f.geometry?.coordinates;
        if (!id || !coords) continue;
        const [lng, lat] = coords;
        const key = `stop:${id}`;
        if (nodeByKey.has(key)) continue;
        const idx = nodes.length;
        nodes.push({
          idx,
          key,
          kind: "stop",
          rawId: id,
          name: f.properties?.name || id,
          lat,
          lng,
        });
        nodeByKey.set(key, idx);
        stopCoords.set(id, { lat, lng });
      }
    } catch {
      // ignore
    }
  }

  const lines: TransitLine[] = [];

  // 3. Metro lines in both directions along LINE_SEQUENCE (§6.9)
  const metroLines: MetroLine[] = ["Purple", "Aqua", "Pink"];
  for (const mLine of metroLines) {
    const openSeq = LINE_SEQUENCE[mLine]
      .filter((sid) => STATION_BY_ID.get(sid)?.status === "open")
      .map((sid) => nodeByKey.get(`metro:${sid}`))
      .filter((idx): idx is number => idx !== undefined);

    if (openSeq.length < 2) continue;

    for (const dir of [0, 1]) {
      const seq = dir === 0 ? openSeq : [...openSeq].reverse();
      const segMeters: number[] = [];
      for (let i = 0; i < seq.length - 1; i++) {
        const a = nodes[seq[i]!]!;
        const b = nodes[seq[i + 1]!]!;
        segMeters.push(Math.max(250, Math.round(haversineM(a, b))));
      }
      const lastNode = nodes[seq[seq.length - 1]!]!;
      lines.push({
        id: `metro:${mLine}:${dir}`,
        kind: "metro",
        shortName: `${mLine} Line`,
        towards: lastNode.name.replace(/ Metro$/, ""),
        metroLine: mLine,
        nodeIndices: seq,
        segMeters,
        baseHeadwayMin: 10,
        firstDepMinOfDay: 6 * 60, // 06:00
        lastDepMinOfDay: 23 * 60, // 23:00
        hasTimetable: false,
      });
    }
  }

  // 4. PMPML bus lines from route-stops.json + timetable.json (§6.9)
  const routeStops = getRouteStopsMap();
  let timetable: Record<
    string,
    { sn: string; first: string; last: string; trips: number; hours: number[] }
  > = {};
  const ttPath = path.join(pmpmlDir, "timetable.json");
  if (fs.existsSync(ttPath)) {
    try {
      timetable = JSON.parse(fs.readFileSync(ttPath, "utf8"));
    } catch {
      timetable = {};
    }
  }

  for (const [routeId, rInfo] of Object.entries(routeStops)) {
    const seq: number[] = [];
    for (const sid of rInfo.s || []) {
      const idx = nodeByKey.get(`stop:${sid}`);
      if (idx !== undefined && seq[seq.length - 1] !== idx) {
        seq.push(idx);
      }
    }
    if (seq.length < 2) continue;

    const segMeters: number[] = [];
    for (let i = 0; i < seq.length - 1; i++) {
      const a = nodes[seq[i]!]!;
      const b = nodes[seq[i + 1]!]!;
      segMeters.push(Math.max(80, Math.round(haversineM(a, b) * 1.25)));
    }

    const tt = timetable[routeId];
    let baseHeadwayMin = 25;
    let firstDep = 5 * 60 + 30;
    const lastDep = 22 * 60 + 30; // Bus last departure 22:30 (§6.9)

    if (tt) {
      firstDep = parseHmMin(tt.first, 330);
      const morningTrips = (tt.hours || [])
        .slice(7, 13)
        .reduce((a, b) => a + (b || 0), 0);
      if (morningTrips > 0) {
        const meanPerHr = morningTrips / 6;
        baseHeadwayMin = Math.max(5, Math.min(90, Math.round(60 / meanPerHr)));
      } else {
        baseHeadwayMin = Math.max(
          10,
          Math.min(90, Math.round(600 / Math.max(1, tt.trips || 1)))
        );
      }
    }

    lines.push({
      id: routeId,
      kind: "bus",
      shortName: rInfo.sn || routeId,
      towards: rInfo.to || nodes[seq[seq.length - 1]!]!.name,
      nodeIndices: seq,
      segMeters,
      segKeys: seq.slice(1).map((n, i) => `${nodes[seq[i]!]!.rawId}|${nodes[n]!.rawId}`),
      baseHeadwayMin,
      firstDepMinOfDay: firstDep,
      lastDepMinOfDay: lastDep,
      hasTimetable: Boolean(tt),
    });
  }

  const linesAtNode: Array<Array<{ lineIdx: number; posInLine: number }>> =
    Array.from({ length: nodes.length }, () => []);
  lines.forEach((line, lineIdx) => {
    line.nodeIndices.forEach((nIdx, posInLine) => {
      linesAtNode[nIdx]!.push({ lineIdx, posInLine });
    });
  });

  // 5. Walking transfers <= 520 m between nodes in a 0.004° grid neighbourhood (§6.9)
  const GRID = 0.004;
  const spatial = new Map<string, number[]>();
  for (const n of nodes) {
    const gk = `${Math.floor(n.lat / GRID)},${Math.floor(n.lng / GRID)}`;
    let list = spatial.get(gk);
    if (!list) {
      list = [];
      spatial.set(gk, list);
    }
    list.push(n.idx);
  }

  const walkGraph = getWalkGraph();
  const transfers: TransferEdge[][] = Array.from(
    { length: nodes.length },
    () => []
  );

  for (const n of nodes) {
    const glat = Math.floor(n.lat / GRID);
    const glng = Math.floor(n.lng / GRID);
    const nearby: PlannerNode[] = [];

    for (let dl = -1; dl <= 1; dl++) {
      for (let dg = -1; dg <= 1; dg++) {
        const cell = spatial.get(`${glat + dl},${glng + dg}`);
        if (!cell) continue;
        for (const otherIdx of cell) {
          if (otherIdx <= n.idx) continue;
          const other = nodes[otherIdx]!;
          if (haversineM(n, other) <= TRANSFER_WALK_MAX_M) {
            nearby.push(other);
          }
        }
      }
    }

    if (nearby.length === 0) continue;

    if (walkGraph) {
      const dists = distances(
        walkGraph,
        n,
        nearby,
        TRANSFER_WALK_MAX_M
      );
      for (let k = 0; k < nearby.length; k++) {
        const m = dists[k];
        if (m !== null && m <= TRANSFER_WALK_MAX_M) {
          const oIdx = nearby[k]!.idx;
          transfers[n.idx]!.push({ toNode: oIdx, walkM: m });
          transfers[oIdx]!.push({ toNode: n.idx, walkM: m });
        }
      }
    } else {
      for (const other of nearby) {
        const m = Math.round(haversineM(n, other) * 1.3);
        if (m <= TRANSFER_WALK_MAX_M) {
          transfers[n.idx]!.push({ toNode: other.idx, walkM: m });
          transfers[other.idx]!.push({ toNode: n.idx, walkM: m });
        }
      }
    }
  }

  // 6. Load bus route shapes for leg geometry slicing
  const routeShapes = new Map<string, [number, number][]>();
  const routesGeoPath = path.join(pmpmlDir, "routes.geojson");
  if (fs.existsSync(routesGeoPath)) {
    try {
      const gj = JSON.parse(fs.readFileSync(routesGeoPath, "utf8")) as {
        features?: Array<{
          properties?: { id?: string };
          geometry?: { coordinates?: [number, number][] };
        }>;
      };
      for (const f of gj.features || []) {
        const rid = f.properties?.id;
        const coords = f.geometry?.coordinates;
        if (rid && Array.isArray(coords) && coords.length >= 2) {
          routeShapes.set(rid, coords);
        }
      }
    } catch {
      // ignore
    }
  }

  cachedGraph = {
    nodes,
    stopCoords,
    metroNodeIndices,
    lines,
    linesAtNode,
    transfers,
    routeShapes,
  };
  return cachedGraph;
}

export function resetPlannerCache(): void {
  cachedGraph = null;
}

function minOfDayIst(epochSec: number): number {
  return istMinuteOfDay(epochSec * 1000);
}

function assumedBusKmh(epochSec: number): number {
  const hr = istHour(epochSec * 1000);
  if (hr >= 22 || hr < 6) return 24;
  if ((hr >= 8 && hr < 11) || (hr >= 17 && hr < 21)) return 15;
  return 19;
}

function sliceRouteShape(
  shape: [number, number][] | undefined,
  from: LatLng,
  to: LatLng,
  fallbackNodes: PlannerNode[]
): [number, number][] {
  if (!shape || shape.length < 2) {
    return fallbackNodes.map((n) => [n.lng, n.lat]);
  }
  let bestI = 0;
  let bestDI = Infinity;
  let bestJ = shape.length - 1;
  let bestDJ = Infinity;

  for (let i = 0; i < shape.length; i++) {
    const [lng, lat] = shape[i]!;
    const d1 = Math.hypot((lat - from.lat) * PUNE_KY, (lng - from.lng) * PUNE_KX);
    if (d1 < bestDI) {
      bestDI = d1;
      bestI = i;
    }
    const d2 = Math.hypot((lat - to.lat) * PUNE_KY, (lng - to.lng) * PUNE_KX);
    if (d2 < bestDJ) {
      bestDJ = d2;
      bestJ = i;
    }
  }

  if (bestI < bestJ) {
    return shape.slice(bestI, bestJ + 1);
  }
  return fallbackNodes.map((n) => [n.lng, n.lat]);
}

interface SearchStep {
  prevNode: number; // -1 if seeded from origin
  mode: "walk" | "bus" | "metro" | "auto";
  lineIdx?: number;
  boardPos?: number;
  alightPos?: number;
  startSec: number;
  endSec: number;
  waitSec: number;
  distM: number;
  timingSource: LegTimingSource;
  busReg?: string;
  ac?: boolean;
}

class NodeMinHeap {
  private nodes: Int32Array = new Int32Array(2048);
  private costs: Float64Array = new Float64Array(2048);
  public size = 0;

  push(node: number, cost: number) {
    if (this.size >= this.nodes.length) {
      const n2 = new Int32Array(this.nodes.length * 2);
      const c2 = new Float64Array(this.costs.length * 2);
      n2.set(this.nodes);
      c2.set(this.costs);
      this.nodes = n2;
      this.costs = c2;
    }
    let i = this.size++;
    this.nodes[i] = node;
    this.costs[i] = cost;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.costs[p]! <= cost) break;
      this.nodes[i] = this.nodes[p]!;
      this.costs[i] = this.costs[p]!;
      this.nodes[p] = node;
      this.costs[p] = cost;
      i = p;
    }
  }

  pop(): { node: number; cost: number } {
    const topNode = this.nodes[0]!;
    const topCost = this.costs[0]!;
    this.size--;
    if (this.size > 0) {
      const ln = this.nodes[this.size]!;
      const lc = this.costs[this.size]!;
      let i = 0;
      const half = this.size >> 1;
      while (i < half) {
        let l = (i << 1) + 1;
        const r = l + 1;
        if (r < this.size && this.costs[r]! < this.costs[l]!) l = r;
        if (lc <= this.costs[l]!) break;
        this.nodes[i] = this.nodes[l]!;
        this.costs[i] = this.costs[l]!;
        i = l;
      }
      this.nodes[i] = ln;
      this.costs[i] = lc;
    }
    return { node: topNode, cost: topCost };
  }
}

function runVariantDijkstra(params: {
  label: string;
  allowBus: boolean;
  allowMetro: boolean;
  allowAuto: boolean;
  graph: PlannerGraph;
  from: LatLng & { name: string };
  to: LatLng & { name: string };
  atSec: number;
  originWalkDists: Map<number, number>;
  destWalkDists: Map<number, number>;
  liveSnapshot: LiveBusSnapshot | null;
  speedsFeed: SpeedsFeed | null;
  incidents: TrafficIncidentAlert[];
}): PlanItinerary | null {
  const {
    label,
    allowBus,
    allowMetro,
    allowAuto,
    graph,
    from,
    to,
    atSec,
    originWalkDists,
    destWalkDists,
    liveSnapshot,
    speedsFeed,
    incidents,
  } = params;

  const nNodes = graph.nodes.length;
  const bestCost = new Float64Array(nNodes).fill(Infinity);
  const arrivalAt = new Float64Array(nNodes).fill(Infinity);
  const stepTo: Array<SearchStep | null> = new Array(nNodes).fill(null);
  const heap = new NodeMinHeap();

  // Index live buses by routeId for fast lookup
  const liveByRoute = new Map<string, LiveBusSnapshot["vehicles"]>();
  if (liveSnapshot && Math.abs(atSec - liveSnapshot.feedEpochSec) <= LIVE_LOOKAHEAD_S) {
    for (const v of liveSnapshot.vehicles) {
      let arr = liveByRoute.get(v.routeId);
      if (!arr) {
        arr = [];
        liveByRoute.set(v.routeId, arr);
      }
      arr.push(v);
    }
  }

  // 1. Seed walk from origin
  for (const [nIdx, walkM] of originWalkDists.entries()) {
    const durSec = Math.round(walkM / WALK_MPS);
    const cost = durSec * WALK_WEIGHT;
    if (cost < bestCost[nIdx]!) {
      bestCost[nIdx] = cost;
      arrivalAt[nIdx] = atSec + durSec;
      stepTo[nIdx] = {
        prevNode: -1,
        mode: "walk",
        startSec: atSec,
        endSec: atSec + durSec,
        waitSec: 0,
        distM: walkM,
        timingSource: "estimate",
      };
      heap.push(nIdx, cost);
    }
  }

  // 2. Seed pooled auto from origin to open metro stations 0.8–7 km away (§6.9)
  if (allowAuto && allowMetro) {
    for (const mIdx of graph.metroNodeIndices) {
      const mNode = graph.nodes[mIdx]!;
      const approxKm = haversineKm(from, mNode) * 1.35;
      if (approxKm < AUTO_MIN_KM || approxKm > AUTO_MAX_KM) continue;
      const cor = autoCorridorSpeedFromFeed(
        speedsFeed,
        graph.stopCoords,
        from,
        mNode,
        atSec
      );
      const rideSec = Math.round((approxKm / cor.kmh) * 3600);
      const totalSec = AUTO_POOL_WAIT_S + rideSec;
      const cost = totalSec + AUTO_PENALTY_S;
      if (cost < bestCost[mIdx]!) {
        bestCost[mIdx] = cost;
        arrivalAt[mIdx] = atSec + totalSec;
        stepTo[mIdx] = {
          prevNode: -1,
          mode: "auto",
          startSec: atSec,
          endSec: atSec + totalSec,
          waitSec: AUTO_POOL_WAIT_S,
          distM: Math.round(approxKm * 1000),
          timingSource: cor.source === "live" ? "live" : "estimate",
        };
        heap.push(mIdx, cost);
      }
    }
  }

  while (heap.size > 0) {
    const { node: u, cost: uCost } = heap.pop();
    if (uCost > bestCost[u]!) continue;

    const uTime = arrivalAt[u]!;
    const prevStep = stepTo[u];
    const justWalked = prevStep?.mode === "walk";

    // A. Walking transfers (never twice in a row per §6.9)
    if (!justWalked) {
      for (const tr of graph.transfers[u]!) {
        const durSec = Math.round(tr.walkM / WALK_MPS);
        const nextCost = uCost + durSec * WALK_WEIGHT + TRANSFER_PENALTY_S;
        if (nextCost < bestCost[tr.toNode]!) {
          bestCost[tr.toNode] = nextCost;
          arrivalAt[tr.toNode] = uTime + durSec;
          stepTo[tr.toNode] = {
            prevNode: u,
            mode: "walk",
            startSec: uTime,
            endSec: uTime + durSec,
            waitSec: 0,
            distM: tr.walkM,
            timingSource: "estimate",
          };
          heap.push(tr.toNode, nextCost);
        }
      }
    }

    // B. Board transit lines passing through `u`
    const minDay = minOfDayIst(uTime);
    const hr = istHour(uTime * 1000);

    for (const { lineIdx, posInLine } of graph.linesAtNode[u]!) {
      const line = graph.lines[lineIdx]!;
      if (line.kind === "bus" && !allowBus) continue;
      if (line.kind === "metro" && !allowMetro) continue;
      if (posInLine >= line.nodeIndices.length - 1) continue;

      // Operating hours check (§6.9)
      if (line.kind === "metro") {
        if (minDay < 360 || minDay > 23 * 60) continue;
      } else {
        if (minDay < 300 || minDay > 22 * 60 + 30) continue;
      }

      // Compute wait time & live vehicle match
      let waitSec = 0;
      let timingSource: LegTimingSource = "estimate";
      let matchedLiveBus: LiveBusSnapshot["vehicles"][number] | null = null;
      let liveEtaByPos: Map<number, number> | null = null;

      if (line.kind === "metro") {
        const isPeak = (hr >= 8 && hr < 11) || (hr >= 17 && hr < 21);
        const hwMin = isPeak ? 7 : 10;
        waitSec = hwMin * 30; // half headway in seconds
        timingSource = "estimate";
      } else {
        // Check live bus due within 45 min
        const routeVehicles = liveByRoute.get(line.id);
        if (routeVehicles) {
          let bestBusEta = Infinity;
          for (const veh of routeVehicles) {
            const etaEntry = veh.etas.find((e) => e.stopIndex === posInLine);
            if (
              etaEntry &&
              etaEntry.etaEpoch >= uTime &&
              etaEntry.etaEpoch - uTime <= LIVE_LOOKAHEAD_S &&
              etaEntry.etaEpoch < bestBusEta
            ) {
              bestBusEta = etaEntry.etaEpoch;
              matchedLiveBus = veh;
            }
          }
          if (matchedLiveBus) {
            waitSec = Math.max(30, bestBusEta - uTime);
            timingSource = "live";
            liveEtaByPos = new Map(
              matchedLiveBus.etas.map((e) => [e.stopIndex, e.etaEpoch])
            );
          }
        }

        if (!matchedLiveBus) {
          let hw = line.baseHeadwayMin;
          if (hr >= 20) {
            hw = Math.round(hw * 1.4);
            timingSource = "estimate";
          } else if (hr >= 13) {
            hw = Math.round(hw * 1.15);
            timingSource = "estimate";
          } else {
            timingSource = line.hasTimetable ? "timetable" : "estimate";
          }
          waitSec = hw * 30;
        }
      }

      const transferPen =
        prevStep && prevStep.mode !== "walk" ? TRANSFER_PENALTY_S : 0;
      let curClock = uTime + waitSec;
      let cumDistM = 0;

      for (let p = posInLine + 1; p < line.nodeIndices.length; p++) {
        const prevN = graph.nodes[line.nodeIndices[p - 1]!]!;
        const curN = graph.nodes[line.nodeIndices[p]!]!;
        const segM = line.segMeters[p - 1]!;
        cumDistM += segM;

        if (line.kind === "metro") {
          const segSec = Math.round((segM / 1000 / METRO_KMH) * 3600) + METRO_DWELL_S;
          curClock += segSec;
        } else {
          const liveAlight = liveEtaByPos?.get(p);
          if (liveAlight && liveAlight > curClock) {
            curClock = liveAlight;
          } else {
            const segSpd = segmentSpeedByKey(
              speedsFeed,
              line.segKeys?.[p - 1] ?? `${prevN.rawId}|${curN.rawId}`,
              curClock
            );
            const kmh = segSpd ? segSpd.kmh : assumedBusKmh(curClock);
            const segSec = Math.round((segM / 1000 / kmh) * 3600) + BUS_DWELL_S;
            curClock += segSec;
          }
        }

        const ridePlusWait = curClock - uTime;
        const nextCost = uCost + transferPen + ridePlusWait;
        const targetNodeIdx = line.nodeIndices[p]!;

        if (nextCost < bestCost[targetNodeIdx]!) {
          bestCost[targetNodeIdx] = nextCost;
          arrivalAt[targetNodeIdx] = curClock;
          stepTo[targetNodeIdx] = {
            prevNode: u,
            mode: line.kind,
            lineIdx,
            boardPos: posInLine,
            alightPos: p,
            startSec: uTime,
            endSec: curClock,
            waitSec,
            distM: cumDistM,
            timingSource,
            busReg: matchedLiveBus?.reg,
            ac: matchedLiveBus?.ac,
          };
          heap.push(targetNodeIdx, nextCost);
        }
      }
    }
  }

  // Evaluate best finish (walk egress <= 1560 m, or pooled auto from metro 0.8–7 km)
  let bestTotalCost = Infinity;
  let bestEndNode = -1;
  let egressStep: {
    mode: "walk" | "auto";
    durSec: number;
    waitSec: number;
    distM: number;
    timingSource: LegTimingSource;
  } | null = null;

  for (const [nIdx, walkM] of destWalkDists.entries()) {
    if (!Number.isFinite(bestCost[nIdx]!)) continue;
    // Must have used at least one transit leg
    const st = stepTo[nIdx];
    if (!st || (st.prevNode === -1 && st.mode === "walk")) continue;

    const durSec = Math.round(walkM / WALK_MPS);
    const totalCost = bestCost[nIdx]! + durSec * WALK_WEIGHT;
    if (totalCost < bestTotalCost) {
      bestTotalCost = totalCost;
      bestEndNode = nIdx;
      egressStep = {
        mode: "walk",
        durSec,
        waitSec: 0,
        distM: walkM,
        timingSource: "estimate",
      };
    }
  }

  if (allowAuto && allowMetro) {
    for (const mIdx of graph.metroNodeIndices) {
      if (!Number.isFinite(bestCost[mIdx]!)) continue;
      const st = stepTo[mIdx];
      if (!st || st.mode === "auto") continue; // Don't chain auto -> auto without metro!

      const mNode = graph.nodes[mIdx]!;
      const approxKm = haversineKm(mNode, to) * 1.35;
      if (approxKm < AUTO_MIN_KM || approxKm > AUTO_MAX_KM) continue;

      const cor = autoCorridorSpeedFromFeed(
        speedsFeed,
        graph.stopCoords,
        mNode,
        to,
        arrivalAt[mIdx]!
      );
      const rideSec = Math.round((approxKm / cor.kmh) * 3600);
      const durSec = AUTO_POOL_WAIT_S + rideSec;
      const totalCost = bestCost[mIdx]! + durSec + AUTO_PENALTY_S;

      if (totalCost < bestTotalCost) {
        bestTotalCost = totalCost;
        bestEndNode = mIdx;
        egressStep = {
          mode: "auto",
          durSec,
          waitSec: AUTO_POOL_WAIT_S,
          distM: Math.round(approxKm * 1000),
          timingSource: cor.source === "live" ? "live" : "estimate",
        };
      }
    }
  }

  if (bestEndNode === -1 || !egressStep) return null;

  // Reconstruct steps backwards
  const chain: Array<{ nodeIdx: number; step: SearchStep }> = [];
  let cur = bestEndNode;
  while (cur !== -1) {
    const s = stepTo[cur];
    if (!s) break;
    chain.push({ nodeIdx: cur, step: s });
    cur = s.prevNode;
  }
  chain.reverse();

  const walkGraph = getWalkGraph();
  const legs: PlanLeg[] = [];

  for (let i = 0; i < chain.length; i++) {
    const { nodeIdx, step } = chain[i]!;
    const fromPt = i === 0 ? from : graph.nodes[chain[i - 1]!.nodeIdx]!;
    const fromName = i === 0 ? from.name : graph.nodes[chain[i - 1]!.nodeIdx]!.name;
    const toNode = graph.nodes[nodeIdx]!;

    if (step.mode === "walk") {
      const wr = walkRoute(walkGraph, fromPt, toNode, 3000);
      legs.push({
        mode: "walk",
        fromName,
        toName: toNode.name,
        startTime: step.startSec,
        endTime: step.endSec,
        waitSec: 0,
        distanceM: wr ? wr.m : step.distM,
        geometry: wr
          ? wr.coords
          : [
              [fromPt.lng, fromPt.lat],
              [toNode.lng, toNode.lat],
            ],
        timingSource: "estimate",
      });
    } else if (step.mode === "auto") {
      const rr = roadRoute([fromPt, toNode]);
      const km = Math.max(0.5, rr.km);
      const geom = rr.legs[0] || [
        [fromPt.lng, fromPt.lat],
        [toNode.lng, toNode.lat],
      ];
      const sFare = Math.round(30 + 15 * km);
      const pShare = Math.round((30 + 15 + 15 * km * 1.15) / 2);
      const nearAlerts = alertsNearPolyline(incidents, geom, 400);
      legs.push({
        mode: "auto",
        fromName,
        toName: toNode.name,
        startTime: step.startSec,
        endTime: step.endSec,
        waitSec: step.waitSec,
        distanceM: Math.round(km * 1000),
        geometry: geom,
        timingSource: step.timingSource,
        stationId: toNode.rawId,
        km,
        soloFare: sFare,
        poolShare: pShare,
        poolUrl: `/pool?station=${encodeURIComponent(toNode.rawId)}&dest=${encodeURIComponent(from.name)}`,
        ...(nearAlerts.length > 0 ? { alerts: nearAlerts } : {}),
      });
    } else if (step.mode === "metro") {
      const line = graph.lines[step.lineIdx!]!;
      const subNodes = line.nodeIndices
        .slice(step.boardPos!, step.alightPos! + 1)
        .map((idx) => graph.nodes[idx]!);
      const isPeak =
        (istHour(step.startSec * 1000) >= 8 &&
          istHour(step.startSec * 1000) < 11) ||
        (istHour(step.startSec * 1000) >= 17 &&
          istHour(step.startSec * 1000) < 21);
      legs.push({
        mode: "metro",
        fromName,
        toName: toNode.name,
        startTime: step.startSec,
        endTime: step.endSec,
        waitSec: step.waitSec,
        distanceM: step.distM,
        geometry: subNodes.map((n) => [n.lng, n.lat]),
        timingSource: "estimate",
        metroLine: line.metroLine,
        lineColor: line.metroLine ? LINE_COLORS[line.metroLine] : "#7b2d8e",
        towards: line.towards,
        stationsCount: subNodes.length - 1,
        headwayMin: isPeak ? 7 : 10,
      });
    } else if (step.mode === "bus") {
      const line = graph.lines[step.lineIdx!]!;
      const subNodes = line.nodeIndices
        .slice(step.boardPos!, step.alightPos! + 1)
        .map((idx) => graph.nodes[idx]!);
      const geom = sliceRouteShape(
        graph.routeShapes.get(line.id),
        fromPt,
        toNode,
        subNodes
      );
      const nearAlerts = alertsNearPolyline(incidents, geom, 200);
      legs.push({
        mode: "bus",
        fromName,
        toName: toNode.name,
        startTime: step.startSec,
        endTime: step.endSec,
        waitSec: step.waitSec,
        distanceM: step.distM,
        geometry: geom,
        timingSource: step.timingSource,
        routeId: line.id,
        routeShortName: line.shortName,
        towards: line.towards,
        stopsCount: subNodes.length - 1,
        headwayMin: line.baseHeadwayMin,
        ...(step.busReg ? { busReg: step.busReg } : {}),
        ...(step.ac !== undefined ? { ac: step.ac } : {}),
        ...(nearAlerts.length > 0 ? { alerts: nearAlerts } : {}),
      });
    }
  }

  // Append final egress leg
  const lastEndNode = graph.nodes[bestEndNode]!;
  const egressStart = arrivalAt[bestEndNode]!;
  const egressEnd = egressStart + egressStep.durSec;

  if (egressStep.mode === "walk") {
    const wr = walkRoute(walkGraph, lastEndNode, to, 3000);
    legs.push({
      mode: "walk",
      fromName: lastEndNode.name,
      toName: to.name,
      startTime: egressStart,
      endTime: egressEnd,
      waitSec: 0,
      distanceM: wr ? wr.m : egressStep.distM,
      geometry: wr
        ? wr.coords
        : [
            [lastEndNode.lng, lastEndNode.lat],
            [to.lng, to.lat],
          ],
      timingSource: "estimate",
    });
  } else {
    const rr = roadRoute([lastEndNode, to]);
    const km = Math.max(0.5, rr.km);
    const geom = rr.legs[0] || [
      [lastEndNode.lng, lastEndNode.lat],
      [to.lng, to.lat],
    ];
    const sFare = Math.round(30 + 15 * km);
    const pShare = Math.round((30 + 15 + 15 * km * 1.15) / 2);
    const nearAlerts = alertsNearPolyline(incidents, geom, 400);
    legs.push({
      mode: "auto",
      fromName: lastEndNode.name,
      toName: to.name,
      startTime: egressStart,
      endTime: egressEnd,
      waitSec: egressStep.waitSec,
      distanceM: Math.round(km * 1000),
      geometry: geom,
      timingSource: egressStep.timingSource,
      stationId: lastEndNode.rawId,
      km,
      soloFare: sFare,
      poolShare: pShare,
      poolUrl: `/pool?station=${encodeURIComponent(lastEndNode.rawId)}&dest=${encodeURIComponent(to.name)}`,
      ...(nearAlerts.length > 0 ? { alerts: nearAlerts } : {}),
    });
  }

  // Merge consecutive walk legs if any (§6.9)
  const mergedLegs: PlanLeg[] = [];
  for (const leg of legs) {
    if (leg.mode === "walk" && leg.distanceM < 15) continue;
    const prev = mergedLegs[mergedLegs.length - 1];
    if (prev && prev.mode === "walk" && leg.mode === "walk") {
      prev.toName = leg.toName;
      prev.endTime = leg.endTime;
      prev.distanceM += leg.distanceM;
      prev.geometry = [...prev.geometry, ...leg.geometry.slice(1)];
    } else {
      mergedLegs.push(leg);
    }
  }

  if (mergedLegs.length === 0) return null;

  const dep = mergedLegs[0]!.startTime;
  const arr = mergedLegs[mergedLegs.length - 1]!.endTime;

  return {
    label,
    departureTime: dep,
    arrivalTime: arr,
    durationSec: arr - dep,
    legs: mergedLegs,
  };
}

/**
 * Computes up to 4 transit/auto itineraries + direct Walk when <= 2 km (§6.9).
 */
export async function planJourney(params: {
  from: LatLng & { name?: string };
  to: LatLng & { name?: string };
  atEpochSec?: number;
}): Promise<JourneyPlanOutput> {
  const nowSec = Math.floor(Date.now() / 1000);
  const rawAt = params.atEpochSec;
  const atSec =
    typeof rawAt === "number" && Number.isFinite(rawAt) && rawAt > 0
      ? Math.round(rawAt)
      : nowSec;

  const from = {
    lat: params.from.lat,
    lng: params.from.lng,
    name: params.from.name?.trim() || "Origin",
  };
  const to = {
    lat: params.to.lat,
    lng: params.to.lng,
    name: params.to.name?.trim() || "Destination",
  };

  const graph = getPlannerGraph();
  const walkGraph = getWalkGraph();

  const [liveSnapshot, speedsFeed, incidents] = await Promise.all([
    getLiveBuses(),
    getSpeedsFeed(),
    getActiveTrafficIncidents(atSec),
  ]);

  // Precompute walk access from `from` and walk egress to `to` (<= 1560 m by street per §6.9)
  const originWalkDists = new Map<number, number>();
  const destWalkDists = new Map<number, number>();

  const originField = walkGraph
    ? buildWalkField(walkGraph, from, ACCESS_WALK_MAX_M)
    : null;
  const destField = walkGraph
    ? buildWalkField(walkGraph, to, ACCESS_WALK_MAX_M)
    : null;

  for (const n of graph.nodes) {
    if (haversineM(from, n) <= 1350) {
      const m = originField
        ? originField.distanceTo(n)
        : Math.round(haversineM(from, n) * 1.3);
      if (m !== null && m <= ACCESS_WALK_MAX_M) {
        originWalkDists.set(n.idx, m);
      }
    }
    if (haversineM(to, n) <= 1350) {
      const m = destField
        ? destField.distanceTo(n)
        : Math.round(haversineM(to, n) * 1.3);
      if (m !== null && m <= ACCESS_WALK_MAX_M) {
        destWalkDists.set(n.idx, m);
      }
    }
  }

  const variantSpecs = [
    { label: "Fastest", allowBus: true, allowMetro: true, allowAuto: true },
    {
      label: "Bus & metro, no auto",
      allowBus: true,
      allowMetro: true,
      allowAuto: false,
    },
    {
      label: "Metro + auto pool",
      allowBus: false,
      allowMetro: true,
      allowAuto: true,
    },
    { label: "Bus only", allowBus: true, allowMetro: false, allowAuto: false },
  ];

  const rawItineraries: PlanItinerary[] = [];
  const seenSignatures = new Set<string>();

  for (const spec of variantSpecs) {
    const it = runVariantDijkstra({
      ...spec,
      graph,
      from,
      to,
      atSec,
      originWalkDists,
      destWalkDists,
      liveSnapshot,
      speedsFeed,
      incidents,
    });
    if (!it) continue;

    const sig = it.legs
      .map(
        (l) =>
          `${l.mode}:${l.routeId || l.metroLine || ""}:${l.fromName}->${l.toName}`
      )
      .join("|");
    if (seenSignatures.has(sig)) continue;
    seenSignatures.add(sig);
    rawItineraries.push(it);
  }

  // Direct street "Walk" option if <= 2,000 m (§6.9 & FR-J3)
  if (haversineM(from, to) <= DIRECT_WALK_MAX_M) {
    const directWalk = walkRoute(walkGraph, from, to, DIRECT_WALK_MAX_M);
    if (directWalk && directWalk.m <= DIRECT_WALK_MAX_M) {
      const dur = Math.round(directWalk.m / WALK_MPS);
      rawItineraries.push({
        label: "Walk",
        departureTime: atSec,
        arrivalTime: atSec + dur,
        durationSec: dur,
        legs: [
          {
            mode: "walk",
            fromName: from.name,
            toName: to.name,
            startTime: atSec,
            endTime: atSec + dur,
            waitSec: 0,
            distanceM: directWalk.m,
            geometry: directWalk.coords,
            timingSource: "estimate",
          },
        ],
      });
    }
  }

  // Sort by arrival; if first isn't "Fastest", rename "Fastest" to "Recommended" (§6.9)
  rawItineraries.sort((a, b) => a.arrivalTime - b.arrivalTime);
  if (rawItineraries.length > 0 && rawItineraries[0]!.label !== "Fastest") {
    for (const it of rawItineraries) {
      if (it.label === "Fastest") {
        it.label = "Recommended";
      }
    }
  }

  const cityTraffic = citySpeedFromFeed(speedsFeed, atSec);
  const notes: string[] = [];

  const minDay = minOfDayIst(atSec);
  if (minDay >= 22 * 60 + 30 || minDay < 5 * 60) {
    notes.push(
      "Transit warning: PMPML buses (after 22:30) and Pune Metro (23:00–06:00) are outside operating hours at the requested departure time."
    );
  }

  notes.push(
    liveSnapshot
      ? `Live PMPML GPS active (${liveSnapshot.vehicles.length} buses reporting); bus arrivals within 45 min use live ETAs.`
      : "Live bus GPS feed unavailable; bus waits estimated from static GTFS headways."
  );
  notes.push(
    "Pune Metro headways: 7 min peak (08–11, 17–21 IST), 10 min off-peak; 33 km/h + 30 s station dwell."
  );
  notes.push(
    `Corridor traffic (${cityTraffic.source}): city ${cityTraffic.cityKmh} km/h vs ${cityTraffic.typicalKmh} km/h typical. Auto fares illustrative: ₹30 base + ₹15/km.`
  );

  return {
    from,
    to,
    at: atSec,
    itineraries: rawItineraries,
    liveBuses: liveSnapshot?.vehicles.length ?? 0,
    traffic: cityTraffic,
    notes,
  };
}
