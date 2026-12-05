import fs from "node:fs";
import path from "node:path";

const BBOX = "18.40,73.68,18.74,74.05";
const OVERPASS_URL = "https://overpass-api.de/api/interpreter";

const QUERY = `[out:json][timeout:300][maxsize:1073741824];
way["highway"~"^(trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|unclassified|residential|living_street|service|pedestrian|footway|path|steps|cycleway|track|road)$"]["area"!="yes"](${BBOX});
out body qt;
>;
out skel qt;`;

interface OsmElement {
  type: "node" | "way";
  id: number;
  lat?: number;
  lon?: number;
  nodes?: number[];
  tags?: Record<string, string>;
}

const WALK_HIGHWAYS = new Set([
  "trunk",
  "trunk_link",
  "primary",
  "primary_link",
  "secondary",
  "secondary_link",
  "tertiary",
  "tertiary_link",
  "unclassified",
  "residential",
  "living_street",
  "service",
  "pedestrian",
  "footway",
  "path",
  "steps",
  "cycleway",
  "track",
  "road",
]);

const DRIVE_HIGHWAYS = new Set([
  "trunk",
  "trunk_link",
  "primary",
  "primary_link",
  "secondary",
  "secondary_link",
  "tertiary",
  "tertiary_link",
  "unclassified",
  "residential",
  "living_street",
  "service",
  "road",
]);

function isWalkable(tags: Record<string, string>): boolean {
  const hw = tags.highway;
  if (!hw || !WALK_HIGHWAYS.has(hw)) return false;
  if (tags.foot === "no" || tags.foot === "private") return false;
  const footAllowed =
    tags.foot === "yes" ||
    tags.foot === "designated" ||
    tags.foot === "permissive";
  if (tags.access === "no" || tags.access === "private") {
    if (!footAllowed) return false;
  }
  if (
    tags.service === "driveway" &&
    !footAllowed &&
    tags.access !== "yes" &&
    tags.access !== "public"
  ) {
    return false;
  }
  if ((hw === "trunk" || hw === "trunk_link") && tags.sidewalk === "no") {
    return false;
  }
  return true;
}

function isDrivable(tags: Record<string, string>): boolean {
  const hw = tags.highway;
  if (!hw || !DRIVE_HIGHWAYS.has(hw)) return false;
  if (
    tags.motor_vehicle === "no" ||
    tags.motorcar === "no" ||
    tags.vehicle === "no"
  ) {
    return false;
  }
  const motorAllowed =
    ["yes", "designated", "permissive", "destination"].includes(
      tags.motor_vehicle || ""
    ) ||
    ["yes", "designated", "permissive", "destination"].includes(
      tags.motorcar || ""
    ) ||
    ["yes", "designated", "permissive", "destination"].includes(
      tags.vehicle || ""
    );
  if (tags.access === "no" || tags.access === "private") {
    if (!motorAllowed) return false;
  }
  if (
    tags.service === "parking_aisle" ||
    tags.service === "drive-through" ||
    (tags.service === "driveway" && !motorAllowed)
  ) {
    return false;
  }
  return true;
}

async function fetchOverpassWithRetry(query: string): Promise<{ elements: OsmElement[] }> {
  for (let attempt = 1; attempt <= 15; attempt++) {
    try {
      console.log(`[data:walk] Querying Overpass (attempt ${attempt}/15)…`);
      const res = await fetch(OVERPASS_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": "LastMile.Pune/2.0 (OSM graph builder)",
        },
        body: `data=${encodeURIComponent(query)}`,
      });
      if (res.status === 429 || res.status === 502 || res.status === 504) {
        console.warn(`[data:walk] HTTP ${res.status}, retrying in 20s…`);
        await new Promise((r) => setTimeout(r, 20_000));
        continue;
      }
      if (!res.ok) {
        throw new Error(`Overpass returned HTTP ${res.status}`);
      }
      return (await res.json()) as { elements: OsmElement[] };
    } catch (err) {
      if (attempt === 15) throw err;
      console.warn(
        `[data:walk] Error: ${err instanceof Error ? err.message : String(err)}; retrying in 20s…`
      );
      await new Promise((r) => setTimeout(r, 20_000));
    }
  }
  throw new Error("Exhausted Overpass retries");
}

function writeBinaryGraph(
  outPath: string,
  nodeCoords: Map<number, [number, number]>,
  ways: OsmElement[]
): { nodes: number; edges: number; bytes: number } {
  const adjMap = new Map<number, Set<number>>();

  const addEdge = (a: number, b: number) => {
    if (a === b) return;
    if (!nodeCoords.has(a) || !nodeCoords.has(b)) return;
    let sa = adjMap.get(a);
    if (!sa) {
      sa = new Set();
      adjMap.set(a, sa);
    }
    sa.add(b);
    let sb = adjMap.get(b);
    if (!sb) {
      sb = new Set();
      adjMap.set(b, sb);
    }
    sb.add(a);
  };

  for (const w of ways) {
    const ns = w.nodes;
    if (!ns || ns.length < 2) continue;
    for (let i = 0; i < ns.length - 1; i++) {
      addEdge(ns[i]!, ns[i + 1]!);
    }
  }

  // Keep only the largest connected component (§6.7)
  const visited = new Set<number>();
  let largestComp: number[] = [];

  for (const startNode of adjMap.keys()) {
    if (visited.has(startNode)) continue;
    const comp: number[] = [];
    const queue: number[] = [startNode];
    visited.add(startNode);
    let head = 0;
    while (head < queue.length) {
      const curr = queue[head++]!;
      comp.push(curr);
      const neighbors = adjMap.get(curr);
      if (neighbors) {
        for (const nb of neighbors) {
          if (!visited.has(nb)) {
            visited.add(nb);
            queue.push(nb);
          }
        }
      }
    }
    if (comp.length > largestComp.length) {
      largestComp = comp;
    }
  }

  const osmToIdx = new Map<number, number>();
  largestComp.forEach((osmId, idx) => osmToIdx.set(osmId, idx));

  const nNodes = largestComp.length;
  const adjLists: number[][] = new Array(nNodes);
  let nAdj = 0;

  for (let i = 0; i < nNodes; i++) {
    const osmId = largestComp[i]!;
    const set = adjMap.get(osmId);
    const arr: number[] = [];
    if (set) {
      for (const nb of set) {
        const nbIdx = osmToIdx.get(nb);
        if (nbIdx !== undefined) arr.push(nbIdx);
      }
    }
    arr.sort((a, b) => a - b);
    adjLists[i] = arr;
    nAdj += arr.length;
  }

  // "PWG1" | nNodes u32 | nAdj u32 | lat i32[n] (×1e6) | lng i32[n] | adjStart u32[n+1] | adj u32[nAdj]
  const totalBytes =
    12 + nNodes * 4 + nNodes * 4 + (nNodes + 1) * 4 + nAdj * 4;
  const buf = Buffer.allocUnsafe(totalBytes);
  let offset = 0;

  buf.write("PWG1", offset, "ascii");
  offset += 4;
  buf.writeUInt32LE(nNodes, offset);
  offset += 4;
  buf.writeUInt32LE(nAdj, offset);
  offset += 4;

  for (let i = 0; i < nNodes; i++) {
    const [lat] = nodeCoords.get(largestComp[i]!)!;
    buf.writeInt32LE(Math.round(lat * 1e6), offset);
    offset += 4;
  }
  for (let i = 0; i < nNodes; i++) {
    const [, lng] = nodeCoords.get(largestComp[i]!)!;
    buf.writeInt32LE(Math.round(lng * 1e6), offset);
    offset += 4;
  }

  let runningAdj = 0;
  for (let i = 0; i < nNodes; i++) {
    buf.writeUInt32LE(runningAdj, offset);
    offset += 4;
    runningAdj += adjLists[i]!.length;
  }
  buf.writeUInt32LE(runningAdj, offset);
  offset += 4;

  for (let i = 0; i < nNodes; i++) {
    for (const nbIdx of adjLists[i]!) {
      buf.writeUInt32LE(nbIdx, offset);
      offset += 4;
    }
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, buf);
  return { nodes: nNodes, edges: nAdj / 2, bytes: totalBytes };
}

async function main() {
  const cacheArg = process.argv[2];
  let data: { elements: OsmElement[] };

  if (cacheArg && fs.existsSync(cacheArg)) {
    console.log(`[data:walk] Reading cached Overpass response from ${cacheArg}`);
    data = JSON.parse(fs.readFileSync(cacheArg, "utf8")) as {
      elements: OsmElement[];
    };
  } else {
    data = await fetchOverpassWithRetry(QUERY);
    if (cacheArg) {
      fs.mkdirSync(path.dirname(cacheArg), { recursive: true });
      fs.writeFileSync(cacheArg, JSON.stringify(data));
    }
  }

  const nodeCoords = new Map<number, [number, number]>();
  const walkWays: OsmElement[] = [];
  const driveWays: OsmElement[] = [];

  for (const el of data.elements) {
    if (
      el.type === "node" &&
      typeof el.lat === "number" &&
      typeof el.lon === "number"
    ) {
      nodeCoords.set(el.id, [el.lat, el.lon]);
    } else if (el.type === "way" && el.tags && el.nodes) {
      if (isWalkable(el.tags)) walkWays.push(el);
      if (isDrivable(el.tags)) driveWays.push(el);
    }
  }

  const osmDir = path.join(process.cwd(), "public", "data", "osm");
  const walkStats = writeBinaryGraph(
    path.join(osmDir, "walk.bin"),
    nodeCoords,
    walkWays
  );
  const driveStats = writeBinaryGraph(
    path.join(osmDir, "drive.bin"),
    nodeCoords,
    driveWays
  );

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
        graphsBuiltAt: new Date().toISOString(),
        bbox: BBOX,
        walkNodes: walkStats.nodes,
        walkEdges: walkStats.edges,
        driveNodes: driveStats.nodes,
        driveEdges: driveStats.edges,
        source: "OpenStreetMap via Overpass API",
        licence: "Map data © OpenStreetMap contributors (ODbL)",
      },
      null,
      2
    )
  );

  console.log(
    `[data:walk] Done! walk.bin: ${walkStats.nodes} nodes (${(
      walkStats.bytes /
      1024 /
      1024
    ).toFixed(2)} MB), drive.bin: ${driveStats.nodes} nodes (${(
      driveStats.bytes /
      1024 /
      1024
    ).toFixed(2)} MB)`
  );
}

main().catch((err) => {
  console.error("[data:walk] Fatal:", err);
  process.exit(1);
});
