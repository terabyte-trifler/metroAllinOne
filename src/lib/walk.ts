import fs from "node:fs";
import path from "node:path";
import { haversineM, PUNE_KX, PUNE_KY } from "./geo";
import type { LatLng } from "./types";

const GRID_DEG = 0.002; // ~220 m cells per §6.7
const MAX_SNAP_M = 350;

export interface SnapCandidate {
  u: number;
  v: number;
  t: number;
  projLat: number;
  projLng: number;
  distM: number;
  distToU: number;
  distToV: number;
  edgeLenM: number;
}

export interface StreetGraph {
  nNodes: number;
  nAdj: number;
  lat: Float64Array;
  lng: Float64Array;
  adjStart: Uint32Array;
  adj: Uint32Array;
  adjLen: Float32Array;
  grid: Map<number, number[]>; // cellKey -> packed undirected edge indices (u, v pairs)
  edgeU: Uint32Array;
  edgeV: Uint32Array;
  // Reusable scratch buffers for single-threaded Dijkstra (§6.7)
  scratchDist: Float64Array;
  scratchPred: Int32Array;
  scratchStamp: Uint32Array;
  runCounter: number;
}

function cellCoord(deg: number): number {
  return Math.floor(deg / GRID_DEG);
}

function packCellKey(cLat: number, cLng: number): number {
  // Safe 32-bit signed range around Pune (cLat ~9200, cLng ~36900)
  return (cLat + 100_000) * 1_000_000 + (cLng + 200_000);
}

function flatMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dy = (lat2 - lat1) * PUNE_KY;
  const dx = (lng2 - lng1) * PUNE_KX;
  return Math.hypot(dx, dy);
}

export function parseStreetGraph(buf: Buffer): StreetGraph {
  if (buf.length < 12 || buf.subarray(0, 4).toString("ascii") !== "PWG1") {
    throw new Error("Invalid PWG1 binary header");
  }

  let offset = 4;
  const nNodes = buf.readUInt32LE(offset);
  offset += 4;
  const nAdj = buf.readUInt32LE(offset);
  offset += 4;

  const lat = new Float64Array(nNodes);
  const lng = new Float64Array(nNodes);
  for (let i = 0; i < nNodes; i++) {
    lat[i] = buf.readInt32LE(offset) / 1e6;
    offset += 4;
  }
  for (let i = 0; i < nNodes; i++) {
    lng[i] = buf.readInt32LE(offset) / 1e6;
    offset += 4;
  }

  const adjStart = new Uint32Array(nNodes + 1);
  for (let i = 0; i <= nNodes; i++) {
    adjStart[i] = buf.readUInt32LE(offset);
    offset += 4;
  }

  const adj = new Uint32Array(nAdj);
  for (let i = 0; i < nAdj; i++) {
    adj[i] = buf.readUInt32LE(offset);
    offset += 4;
  }

  const adjLen = new Float32Array(nAdj);
  const undirectedCount = Math.floor(nAdj / 2);
  const edgeU = new Uint32Array(undirectedCount);
  const edgeV = new Uint32Array(undirectedCount);
  const grid = new Map<number, number[]>();

  let eIdx = 0;
  for (let u = 0; u < nNodes; u++) {
    const start = adjStart[u]!;
    const end = adjStart[u + 1]!;
    const uLat = lat[u]!;
    const uLng = lng[u]!;
    for (let k = start; k < end; k++) {
      const v = adj[k]!;
      const len = flatMeters(uLat, uLng, lat[v]!, lng[v]!);
      adjLen[k] = len;

      if (u < v && eIdx < undirectedCount) {
        edgeU[eIdx] = u;
        edgeV[eIdx] = v;

        const minCLat = cellCoord(Math.min(uLat, lat[v]!));
        const maxCLat = cellCoord(Math.max(uLat, lat[v]!));
        const minCLng = cellCoord(Math.min(uLng, lng[v]!));
        const maxCLng = cellCoord(Math.max(uLng, lng[v]!));

        for (let cl = minCLat; cl <= maxCLat; cl++) {
          for (let cg = minCLng; cg <= maxCLng; cg++) {
            const key = packCellKey(cl, cg);
            let bucket = grid.get(key);
            if (!bucket) {
              bucket = [];
              grid.set(key, bucket);
            }
            bucket.push(eIdx);
          }
        }
        eIdx++;
      }
    }
  }

  return {
    nNodes,
    nAdj,
    lat,
    lng,
    adjStart,
    adj,
    adjLen,
    grid,
    edgeU: edgeU.subarray(0, eIdx),
    edgeV: edgeV.subarray(0, eIdx),
    scratchDist: new Float64Array(nNodes),
    scratchPred: new Int32Array(nNodes),
    scratchStamp: new Uint32Array(nNodes),
    runCounter: 1,
  };
}

export function createStreetGraphFromEdges(
  nodes: LatLng[],
  undirectedPairs: Array<[number, number]>
): StreetGraph {
  const nNodes = nodes.length;
  const adjSets: Array<Set<number>> = Array.from({ length: nNodes }, () => new Set());
  for (const [a, b] of undirectedPairs) {
    if (a !== b && a >= 0 && b >= 0 && a < nNodes && b < nNodes) {
      adjSets[a]!.add(b);
      adjSets[b]!.add(a);
    }
  }
  const adjLists = adjSets.map((s) => Array.from(s).sort((x, y) => x - y));
  const nAdj = adjLists.reduce((sum, l) => sum + l.length, 0);

  const totalBytes = 12 + nNodes * 8 + (nNodes + 1) * 4 + nAdj * 4;
  const buf = Buffer.allocUnsafe(totalBytes);
  let off = 0;
  buf.write("PWG1", off, "ascii");
  off += 4;
  buf.writeUInt32LE(nNodes, off);
  off += 4;
  buf.writeUInt32LE(nAdj, off);
  off += 4;
  for (const n of nodes) {
    buf.writeInt32LE(Math.round(n.lat * 1e6), off);
    off += 4;
  }
  for (const n of nodes) {
    buf.writeInt32LE(Math.round(n.lng * 1e6), off);
    off += 4;
  }
  let cur = 0;
  for (const l of adjLists) {
    buf.writeUInt32LE(cur, off);
    off += 4;
    cur += l.length;
  }
  buf.writeUInt32LE(cur, off);
  off += 4;
  for (const l of adjLists) {
    for (const v of l) {
      buf.writeUInt32LE(v, off);
      off += 4;
    }
  }
  return parseStreetGraph(buf);
}

let cachedWalkGraph: StreetGraph | null | undefined;
let cachedDriveGraph: StreetGraph | null | undefined;
let warnedWalkMissing = false;
let warnedDriveMissing = false;

export function getWalkGraph(): StreetGraph | null {
  if (cachedWalkGraph !== undefined) return cachedWalkGraph;
  const filePath = path.join(process.cwd(), "public", "data", "osm", "walk.bin");
  try {
    if (!fs.existsSync(filePath)) {
      if (!warnedWalkMissing) {
        warnedWalkMissing = true;
        console.warn("[walk] public/data/osm/walk.bin not found; falling back to straight-line × 1.3");
      }
      cachedWalkGraph = null;
      return null;
    }
    cachedWalkGraph = parseStreetGraph(fs.readFileSync(filePath));
    return cachedWalkGraph;
  } catch (err) {
    console.warn("[walk] Failed to load walk.bin:", err);
    cachedWalkGraph = null;
    return null;
  }
}

export function getDriveGraph(): StreetGraph | null {
  if (cachedDriveGraph !== undefined) return cachedDriveGraph;
  const filePath = path.join(process.cwd(), "public", "data", "osm", "drive.bin");
  try {
    if (!fs.existsSync(filePath)) {
      if (!warnedDriveMissing) {
        warnedDriveMissing = true;
        console.warn("[drive] public/data/osm/drive.bin not found; falling back to haversine × 1.35");
      }
      cachedDriveGraph = null;
      return null;
    }
    cachedDriveGraph = parseStreetGraph(fs.readFileSync(filePath));
    return cachedDriveGraph;
  } catch (err) {
    console.warn("[drive] Failed to load drive.bin:", err);
    cachedDriveGraph = null;
    return null;
  }
}

/**
 * Snap a point to the nearest street segment(s) per §6.7:
 * Search rings r = 1, 2; project onto every edge in the ring; keep nearest + within +30 m (max 6, deduped within 3 m).
 * Return null if nearest > 350 m away.
 */
export function snapPoint(g: StreetGraph, point: LatLng): SnapCandidate[] | null {
  const cLat = cellCoord(point.lat);
  const cLng = cellCoord(point.lng);
  const seenEdges = new Set<number>();
  const candidates: SnapCandidate[] = [];

  for (const maxRing of [1, 2]) {
    for (let dl = -maxRing; dl <= maxRing; dl++) {
      for (let dg = -maxRing; dg <= maxRing; dg++) {
        if (maxRing === 2 && Math.abs(dl) <= 1 && Math.abs(dg) <= 1) continue;
        const bucket = g.grid.get(packCellKey(cLat + dl, cLng + dg));
        if (!bucket) continue;
        for (const eIdx of bucket) {
          if (seenEdges.has(eIdx)) continue;
          seenEdges.add(eIdx);

          const u = g.edgeU[eIdx]!;
          const v = g.edgeV[eIdx]!;
          const uLat = g.lat[u]!;
          const uLng = g.lng[u]!;
          const vLat = g.lat[v]!;
          const vLng = g.lng[v]!;

          const dx = (vLng - uLng) * PUNE_KX;
          const dy = (vLat - uLat) * PUNE_KY;
          const lenSq = dx * dx + dy * dy;
          const px = (point.lng - uLng) * PUNE_KX;
          const py = (point.lat - uLat) * PUNE_KY;

          const t =
            lenSq > 1e-6
              ? Math.max(0, Math.min(1, (px * dx + py * dy) / lenSq))
              : 0;
          const projX = t * dx;
          const projY = t * dy;
          const distM = Math.hypot(px - projX, py - projY);
          if (distM > MAX_SNAP_M) continue;

          const edgeLenM = Math.sqrt(lenSq);
          candidates.push({
            u,
            v,
            t,
            projLat: uLat + t * (vLat - uLat),
            projLng: uLng + t * (vLng - uLng),
            distM,
            distToU: t * edgeLenM,
            distToV: (1 - t) * edgeLenM,
            edgeLenM,
          });
        }
      }
    }

    if (candidates.length > 0 && maxRing === 1) {
      let best = Infinity;
      for (const c of candidates) if (c.distM < best) best = c.distM;
      // Ring 1 is ±220..440 m; if best is < 180 m, ring 2 cannot have anything within best + 30 m
      if (best < 180) break;
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => a.distM - b.distM);
  const bestDist = candidates[0]!.distM;
  if (bestDist > MAX_SNAP_M) return null;

  const limitDist = Math.min(MAX_SNAP_M, bestDist + 30);
  const kept: SnapCandidate[] = [];

  for (const cand of candidates) {
    if (cand.distM > limitDist) break;
    const tooClose = kept.some(
      (k) => flatMeters(k.projLat, k.projLng, cand.projLat, cand.projLng) < 3
    );
    if (!tooClose) {
      kept.push(cand);
      if (kept.length >= 6) break;
    }
  }

  return kept.length > 0 ? kept : null;
}

class BinaryMinHeap {
  private nodes: Int32Array;
  private costs: Float64Array;
  public size = 0;

  constructor(initialCap = 4096) {
    this.nodes = new Int32Array(initialCap);
    this.costs = new Float64Array(initialCap);
  }

  private grow() {
    const nextCap = this.nodes.length * 2;
    const n2 = new Int32Array(nextCap);
    const c2 = new Float64Array(nextCap);
    n2.set(this.nodes);
    c2.set(this.costs);
    this.nodes = n2;
    this.costs = c2;
  }

  push(node: number, cost: number) {
    if (this.size >= this.nodes.length) this.grow();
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

  peekCost(): number {
    return this.size > 0 ? this.costs[0]! : Infinity;
  }

  pop(): { node: number; cost: number } {
    const topNode = this.nodes[0]!;
    const topCost = this.costs[0]!;
    this.size--;
    if (this.size > 0) {
      const lastNode = this.nodes[this.size]!;
      const lastCost = this.costs[this.size]!;
      let i = 0;
      const half = this.size >> 1;
      while (i < half) {
        let left = (i << 1) + 1;
        const right = left + 1;
        if (right < this.size && this.costs[right]! < this.costs[left]!) {
          left = right;
        }
        if (lastCost <= this.costs[left]!) break;
        this.nodes[i] = this.nodes[left]!;
        this.costs[i] = this.costs[left]!;
        i = left;
      }
      this.nodes[i] = lastNode;
      this.costs[i] = lastCost;
    }
    return { node: topNode, cost: topCost };
  }
}

function sameEdgeShortcut(
  snapsA: SnapCandidate[],
  snapsB: SnapCandidate[]
): { distM: number; a: SnapCandidate; b: SnapCandidate } | null {
  let best: { distM: number; a: SnapCandidate; b: SnapCandidate } | null = null;
  for (const sa of snapsA) {
    for (const sb of snapsB) {
      if (sa.u === sb.u && sa.v === sb.v) {
        const along = Math.abs(sa.t - sb.t) * sa.edgeLenM;
        const d = sa.distM + along + sb.distM;
        if (!best || d < best.distM) {
          best = { distM: d, a: sa, b: sb };
        }
      }
    }
  }
  return best;
}

function nextRunStamp(g: StreetGraph): number {
  g.runCounter += 1;
  if (g.runCounter >= 0xffff_fffe) {
    g.scratchStamp.fill(0);
    g.runCounter = 1;
  }
  return g.runCounter;
}

export interface WalkField {
  distanceTo: (target: LatLng) => number | null;
  pathTo: (target: LatLng) => { m: number; coords: [number, number][] } | null;
}

/**
 * Computes a reusable WalkField from `origin` up to `maxM` metres (§6.7).
 */
export function buildWalkField(
  g: StreetGraph,
  origin: LatLng,
  maxM: number
): WalkField | null {
  const originSnaps = snapPoint(g, origin);
  if (!originSnaps) return null;

  const dist = new Float64Array(g.nNodes).fill(Infinity);
  const pred = new Int32Array(g.nNodes).fill(-1);
  const seedSnapIdx = new Int16Array(g.nNodes).fill(-1);
  const heap = new BinaryMinHeap();

  originSnaps.forEach((s, idx) => {
    const cu = s.distM + s.distToU;
    if (cu <= maxM && cu < dist[s.u]!) {
      dist[s.u] = cu;
      pred[s.u] = -1;
      seedSnapIdx[s.u] = idx;
      heap.push(s.u, cu);
    }
    const cv = s.distM + s.distToV;
    if (cv <= maxM && cv < dist[s.v]!) {
      dist[s.v] = cv;
      pred[s.v] = -1;
      seedSnapIdx[s.v] = idx;
      heap.push(s.v, cv);
    }
  });

  while (heap.size > 0) {
    const { node: u, cost } = heap.pop();
    if (cost > dist[u]!) continue;
    if (cost > maxM) break;

    const start = g.adjStart[u]!;
    const end = g.adjStart[u + 1]!;
    for (let k = start; k < end; k++) {
      const v = g.adj[k]!;
      const nc = cost + g.adjLen[k]!;
      if (nc <= maxM && nc < dist[v]!) {
        dist[v] = nc;
        pred[v] = u;
        seedSnapIdx[v] = seedSnapIdx[u]!;
        heap.push(v, nc);
      }
    }
  }

  return {
    distanceTo(target: LatLng): number | null {
      const tSnaps = snapPoint(g, target);
      if (!tSnaps) return null;
      let best = Infinity;
      const shortcut = sameEdgeShortcut(originSnaps, tSnaps);
      if (shortcut && shortcut.distM <= maxM) {
        best = shortcut.distM;
      }
      for (const ts of tSnaps) {
        const viaU = dist[ts.u]! + ts.distToU + ts.distM;
        if (viaU < best) best = viaU;
        const viaV = dist[ts.v]! + ts.distToV + ts.distM;
        if (viaV < best) best = viaV;
      }
      return best <= maxM ? best : null;
    },
    pathTo(target: LatLng): { m: number; coords: [number, number][] } | null {
      const tSnaps = snapPoint(g, target);
      if (!tSnaps) return null;

      let bestCost = Infinity;
      let bestEndNode = -1;
      let bestTargetSnap: SnapCandidate | null = null;
      const shortcut = sameEdgeShortcut(originSnaps, tSnaps);
      if (shortcut && shortcut.distM <= maxM) {
        bestCost = shortcut.distM;
      }

      for (const ts of tSnaps) {
        const viaU = dist[ts.u]! + ts.distToU + ts.distM;
        if (viaU < bestCost) {
          bestCost = viaU;
          bestEndNode = ts.u;
          bestTargetSnap = ts;
        }
        const viaV = dist[ts.v]! + ts.distToV + ts.distM;
        if (viaV < bestCost) {
          bestCost = viaV;
          bestEndNode = ts.v;
          bestTargetSnap = ts;
        }
      }

      if (bestCost > maxM) return null;

      if (bestEndNode === -1 && shortcut) {
        return {
          m: Math.round(shortcut.distM),
          coords: [
            [origin.lng, origin.lat],
            [shortcut.a.projLng, shortcut.a.projLat],
            [shortcut.b.projLng, shortcut.b.projLat],
            [target.lng, target.lat],
          ],
        };
      }

      if (bestEndNode === -1 || !bestTargetSnap) return null;

      const chain: number[] = [];
      let cur = bestEndNode;
      while (cur !== -1) {
        chain.push(cur);
        cur = pred[cur]!;
      }
      chain.reverse();

      const startSnap =
        originSnaps[seedSnapIdx[bestEndNode]!] || originSnaps[0]!;
      const coords: [number, number][] = [
        [origin.lng, origin.lat],
        [startSnap.projLng, startSnap.projLat],
      ];
      for (const nodeIdx of chain) {
        coords.push([g.lng[nodeIdx]!, g.lat[nodeIdx]!]);
      }
      coords.push([bestTargetSnap.projLng, bestTargetSnap.projLat]);
      coords.push([target.lng, target.lat]);

      return { m: Math.round(bestCost), coords };
    },
  };
}

/**
 * One-to-many distances in metres up to `maxM` using typed-array scratch (§6.7).
 */
export function distances(
  g: StreetGraph,
  from: LatLng,
  targets: LatLng[],
  maxM: number
): Array<number | null> {
  const result = new Array<number | null>(targets.length).fill(null);
  if (targets.length === 0) return result;

  const originSnaps = snapPoint(g, from);
  if (!originSnaps) return result;

  const targetSnaps = targets.map((t) => snapPoint(g, t));
  const neededNodes = new Set<number>();
  for (const tsList of targetSnaps) {
    if (!tsList) continue;
    for (const ts of tsList) {
      neededNodes.add(ts.u);
      neededNodes.add(ts.v);
    }
  }

  const stamp = nextRunStamp(g);
  const { scratchDist, scratchStamp } = g;
  const heap = new BinaryMinHeap();

  const setDist = (node: number, val: number) => {
    scratchStamp[node] = stamp;
    scratchDist[node] = val;
  };
  const getDist = (node: number): number =>
    scratchStamp[node] === stamp ? scratchDist[node]! : Infinity;

  for (const s of originSnaps) {
    const cu = s.distM + s.distToU;
    if (cu <= maxM && cu < getDist(s.u)) {
      setDist(s.u, cu);
      heap.push(s.u, cu);
    }
    const cv = s.distM + s.distToV;
    if (cv <= maxM && cv < getDist(s.v)) {
      setDist(s.v, cv);
      heap.push(s.v, cv);
    }
  }

  let remainingNeeded = neededNodes.size;
  const settledNeeded = new Set<number>();

  while (heap.size > 0) {
    const { node: u, cost } = heap.pop();
    if (cost > getDist(u)) continue;
    if (cost > maxM) break;

    if (neededNodes.has(u) && !settledNeeded.has(u)) {
      settledNeeded.add(u);
      remainingNeeded--;
      if (remainingNeeded <= 0) break;
    }

    const start = g.adjStart[u]!;
    const end = g.adjStart[u + 1]!;
    for (let k = start; k < end; k++) {
      const v = g.adj[k]!;
      const nc = cost + g.adjLen[k]!;
      if (nc <= maxM && nc < getDist(v)) {
        setDist(v, nc);
        heap.push(v, nc);
      }
    }
  }

  for (let i = 0; i < targets.length; i++) {
    const tsList = targetSnaps[i];
    if (!tsList) continue;
    let best = Infinity;
    const sc = sameEdgeShortcut(originSnaps, tsList);
    if (sc && sc.distM <= maxM) best = sc.distM;
    for (const ts of tsList) {
      const viaU = getDist(ts.u) + ts.distToU + ts.distM;
      if (viaU < best) best = viaU;
      const viaV = getDist(ts.v) + ts.distToV + ts.distM;
      if (viaV < best) best = viaV;
    }
    if (best <= maxM) {
      result[i] = Math.round(best);
    }
  }

  return result;
}

/**
 * Point-to-point route along the graph (§6.7) bounded by `maxM`, stopping early once `bestFinish <= heap.peekCost()`.
 */
export function graphPointRoute(
  g: StreetGraph,
  a: LatLng,
  b: LatLng,
  maxM: number
): { m: number; coords: [number, number][] } | null {
  const snapsA = snapPoint(g, a);
  const snapsB = snapPoint(g, b);
  if (!snapsA || !snapsB) return null;

  const targetNodeExtra = new Map<number, SnapCandidate[]>();
  for (const sb of snapsB) {
    const lu = targetNodeExtra.get(sb.u) || [];
    lu.push(sb);
    targetNodeExtra.set(sb.u, lu);
    const lv = targetNodeExtra.get(sb.v) || [];
    lv.push(sb);
    targetNodeExtra.set(sb.v, lv);
  }

  const stamp = nextRunStamp(g);
  const { scratchDist, scratchPred, scratchStamp } = g;
  const seedSnapMap = new Map<number, SnapCandidate>();
  const heap = new BinaryMinHeap();

  const getDist = (n: number) =>
    scratchStamp[n] === stamp ? scratchDist[n]! : Infinity;

  let bestFinish = Infinity;
  let bestEndNode = -1;
  let bestTargetSnap: SnapCandidate | null = null;

  const shortcut = sameEdgeShortcut(snapsA, snapsB);
  if (shortcut && shortcut.distM <= maxM) {
    bestFinish = shortcut.distM;
  }

  for (const sa of snapsA) {
    const cu = sa.distM + sa.distToU;
    if (cu <= maxM && cu < getDist(sa.u)) {
      scratchStamp[sa.u] = stamp;
      scratchDist[sa.u] = cu;
      scratchPred[sa.u] = -1;
      seedSnapMap.set(sa.u, sa);
      heap.push(sa.u, cu);
    }
    const cv = sa.distM + sa.distToV;
    if (cv <= maxM && cv < getDist(sa.v)) {
      scratchStamp[sa.v] = stamp;
      scratchDist[sa.v] = cv;
      scratchPred[sa.v] = -1;
      seedSnapMap.set(sa.v, sa);
      heap.push(sa.v, cv);
    }
  }

  while (heap.size > 0) {
    if (bestFinish <= heap.peekCost()) break;
    const { node: u, cost } = heap.pop();
    if (cost > getDist(u)) continue;
    if (cost > maxM) break;

    const targetList = targetNodeExtra.get(u);
    if (targetList) {
      for (const sb of targetList) {
        const extra = u === sb.u ? sb.distToU + sb.distM : sb.distToV + sb.distM;
        const finishCost = cost + extra;
        if (finishCost <= maxM && finishCost < bestFinish) {
          bestFinish = finishCost;
          bestEndNode = u;
          bestTargetSnap = sb;
        }
      }
    }

    const start = g.adjStart[u]!;
    const end = g.adjStart[u + 1]!;
    for (let k = start; k < end; k++) {
      const v = g.adj[k]!;
      const nc = cost + g.adjLen[k]!;
      if (nc <= maxM && nc < bestFinish && nc < getDist(v)) {
        scratchStamp[v] = stamp;
        scratchDist[v] = nc;
        scratchPred[v] = u;
        seedSnapMap.set(v, seedSnapMap.get(u)!);
        heap.push(v, nc);
      }
    }
  }

  if (bestFinish > maxM) return null;

  if (bestEndNode === -1 && shortcut) {
    return {
      m: Math.round(shortcut.distM),
      coords: [
        [a.lng, a.lat],
        [shortcut.a.projLng, shortcut.a.projLat],
        [shortcut.b.projLng, shortcut.b.projLat],
        [b.lng, b.lat],
      ],
    };
  }

  if (bestEndNode === -1 || !bestTargetSnap) return null;

  const chain: number[] = [];
  let cur = bestEndNode;
  while (cur !== -1) {
    chain.push(cur);
    cur = scratchPred[cur]!;
  }
  chain.reverse();

  const startSnap = seedSnapMap.get(bestEndNode) || snapsA[0]!;
  const coords: [number, number][] = [
    [a.lng, a.lat],
    [startSnap.projLng, startSnap.projLat],
  ];
  for (const n of chain) {
    coords.push([g.lng[n]!, g.lat[n]!]);
  }
  coords.push([bestTargetSnap.projLng, bestTargetSnap.projLat]);
  coords.push([b.lng, b.lat]);

  return { m: Math.round(bestFinish), coords };
}

export function walkRoute(
  g: StreetGraph | null,
  a: LatLng,
  b: LatLng,
  maxM = 5000
): { m: number; coords: [number, number][]; onStreets: boolean } | null {
  if (g) {
    const routed = graphPointRoute(g, a, b, maxM);
    if (routed) {
      return { ...routed, onStreets: true };
    }
    return null;
  }
  const fallbackM = Math.round(haversineM(a, b) * 1.3);
  if (fallbackM > maxM) return null;
  return {
    m: fallbackM,
    coords: [
      [a.lng, a.lat],
      [b.lng, b.lat],
    ],
    onStreets: false,
  };
}
