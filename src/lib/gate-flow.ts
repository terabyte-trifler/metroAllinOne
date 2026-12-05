import { CONFIG } from "./config";
import { getAdminDb } from "./firebase-admin";
import { istHm } from "./geo";
import { getStationById } from "./metro-stations";
import type { DemandLevel, Language, Station } from "./types";

export const FRAMES_IN_VIEW = 2;

export type GateSource = "demo" | "camera" | "upload" | "manual";

export interface GateObservation {
  exits: number;
  entries: number;
  standQueue: number;
  autosWaiting: number;
  description: string;
}

export interface GateMinutePoint {
  epochMinute: number;
  timeIst: string;
  exits: number;
  entries: number;
}

export interface GateState {
  stationId: string;
  exitsLastMin: number;
  exitsPerMin: number;
  surge: boolean;
  standQueue: number;
  autosWaiting: number;
  poolWaiting: number;
  expectedRiders10: number;
  capacity: number;
  demand: DemandLevel;
  description: string;
  series: GateMinutePoint[];
  lastAlertAt: number | null;
  previewMessages: Record<Language, string>;
  updatedAt: number;
}

interface StationGateMemory {
  buckets: Map<number, { exits: number; entries: number }>;
  standQueue: number;
  autosWaiting: number;
  description: string;
  poolWaiting: number;
  poolWaitingReadAt: number;
  prevDemand: DemandLevel;
  liveAlertId: string | null;
  lastAlertCreatedAt: number | null;
  lastAlertRefreshedAt: number;
  updatedAt: number;
}

function getGateMap(): Map<string, StationGateMemory> {
  const g = globalThis as unknown as {
    __lmGateState?: Map<string, StationGateMemory>;
  };
  if (!g.__lmGateState) {
    g.__lmGateState = new Map<string, StationGateMemory>();
  }
  return g.__lmGateState;
}

/**
 * Pure deterministic gate demand computation (§6.15 & §15.1).
 */
export function computeGateDemand(params: {
  exitsPerMin: number;
  standQueue: number;
  poolWaiting: number;
  autosWaiting: number;
}): {
  expectedRiders10: number;
  capacity: number;
  demand: DemandLevel;
} {
  const expectedRiders10 = Math.round(
    params.exitsPerMin * 10 * CONFIG.GATE_AUTO_SHARE +
      params.standQueue +
      params.poolWaiting
  );
  const capacity = Math.max(0, params.autosWaiting) * 2;

  let demand: DemandLevel = "low";
  if (expectedRiders10 >= 6 && expectedRiders10 >= 1.5 * capacity) {
    demand = "high";
  } else if (expectedRiders10 >= 3 && expectedRiders10 >= 0.8 * capacity) {
    demand = "medium";
  }

  return { expectedRiders10, capacity, demand };
}

/**
 * Trilingual driver alert messages (§6.15 verbatim templates).
 */
export function buildGateAlertMessages(
  stationName: string,
  demand: DemandLevel,
  expectedRiders10: number,
  autosWaiting: number
): Record<Language, string> {
  const isRush = demand === "high";
  const n = expectedRiders10;
  const a = autosWaiting;

  return {
    English: `${
      isRush ? "Rush" : "Busy"
    } at ${stationName} metro: about ${n} people will want an auto in the next 10 minutes, ${a} auto(s) waiting. Head to the exit-gate stand.`,
    Hindi: `${stationName} मेट्रो पर ${
      isRush ? "भीड़" : "मांग"
    }: अगले 10 मिनट में लगभग ${n} लोगों को ऑटो चाहिए, अभी ${a} ऑटो खड़े हैं। एग्ज़िट गेट स्टैंड पर पहुँचें।`,
    Marathi: `${stationName} मेट्रो वर ${
      isRush ? "गर्दी" : "मागणी"
    }: पुढच्या 10 मिनिटांत सुमारे ${n} प्रवाशांना रिक्षा हवी आहे, सध्या ${a} रिक्षा उभ्या आहेत. एक्झिट गेट स्टँडवर या.`,
  };
}

function getOrInitMemory(stationId: string, now: number): StationGateMemory {
  const map = getGateMap();
  let mem = map.get(stationId);
  if (!mem) {
    mem = {
      buckets: new Map(),
      standQueue: 0,
      autosWaiting: 2,
      description: "Exit-gate counter ready.",
      poolWaiting: 0,
      poolWaitingReadAt: 0,
      prevDemand: "low",
      liveAlertId: null,
      lastAlertCreatedAt: null,
      lastAlertRefreshedAt: 0,
      updatedAt: now,
    };
    map.set(stationId, mem);
  }
  return mem;
}

async function readPoolWaitingCached(
  mem: StationGateMemory,
  stationId: string,
  now: number
): Promise<number> {
  if (now - mem.poolWaitingReadAt < 30_000) {
    return mem.poolWaiting;
  }
  mem.poolWaitingReadAt = now;
  try {
    const db = getAdminDb();
    const snap = await db
      .collection("tripRequests")
      .where("stationId", "==", stationId)
      .where("status", "==", "waiting")
      .get();
    mem.poolWaiting = snap.docs.filter(
      (d) => d.data().direction === "from_station"
    ).length;
  } catch {
    // keep cached value
  }
  return mem.poolWaiting;
}

function computeSnapshotFromMemory(
  station: Station,
  mem: StationGateMemory,
  now: number
): GateState {
  const curMin = Math.floor(now / 60_000);

  // Prune buckets older than 60 min
  for (const k of mem.buckets.keys()) {
    if (k < curMin - 60) mem.buckets.delete(k);
  }

  const series: GateMinutePoint[] = [];
  for (let m = curMin - 29; m <= curMin; m++) {
    const b = mem.buckets.get(m);
    series.push({
      epochMinute: m,
      timeIst: istHm(m * 60_000),
      exits: b?.exits ?? 0,
      entries: b?.entries ?? 0,
    });
  }

  const exitsLastMin = mem.buckets.get(curMin)?.exits ?? 0;

  let last5Sum = 0;
  for (let m = curMin - 4; m <= curMin; m++) {
    last5Sum += mem.buckets.get(m)?.exits ?? 0;
  }
  const secondsIntoMinute = (now % 60_000) / 1000;
  const elapsedMin = Math.min(5, 4 + secondsIntoMinute / 60);
  const exitsPerMin = Number((last5Sum / Math.max(0.25, elapsedMin)).toFixed(1));

  let earlier25Sum = 0;
  for (let m = curMin - 29; m <= curMin - 5; m++) {
    earlier25Sum += mem.buckets.get(m)?.exits ?? 0;
  }
  const earlier25Mean = earlier25Sum / 25;
  const surge = exitsLastMin >= 12 && exitsLastMin >= 2.5 * earlier25Mean;

  const { expectedRiders10, capacity, demand } = computeGateDemand({
    exitsPerMin,
    standQueue: mem.standQueue,
    poolWaiting: mem.poolWaiting,
    autosWaiting: mem.autosWaiting,
  });

  const previewMessages = buildGateAlertMessages(
    station.name,
    demand === "low" ? "medium" : demand,
    Math.max(1, expectedRiders10),
    mem.autosWaiting
  );

  return {
    stationId: station.id,
    exitsLastMin,
    exitsPerMin,
    surge,
    standQueue: mem.standQueue,
    autosWaiting: mem.autosWaiting,
    poolWaiting: mem.poolWaiting,
    expectedRiders10,
    capacity,
    demand,
    description: mem.description,
    series,
    lastAlertAt: mem.lastAlertCreatedAt,
    previewMessages,
    updatedAt: now,
  };
}

async function writeNewGateAlert(params: {
  station: Station;
  state: GateState;
  source: GateSource;
  isSimulated: boolean;
  now: number;
}): Promise<string> {
  const { station, state, source, isSimulated, now } = params;
  const db = getAdminDb();
  const alertDemand: DemandLevel =
    state.demand === "low" ? "medium" : state.demand;
  const message = buildGateAlertMessages(
    station.name,
    alertDemand,
    Math.max(1, state.expectedRiders10),
    state.autosWaiting
  );

  const alertRef = await db.collection("driverAlerts").add({
    stationId: station.id,
    stationName: station.name,
    lat: station.lat,
    lng: station.lng,
    demand: alertDemand,
    expectedRiders10: state.expectedRiders10,
    exitsPerMin: state.exitsPerMin,
    autosWaiting: state.autosWaiting,
    standQueue: state.standQueue,
    message,
    source,
    createdAt: now,
    updatedAt: now,
    expiresAt: now + 12 * 60_000,
    isSimulated,
  });

  await db.collection("crowdSnapshots").add({
    stationId: station.id,
    photoPath: null,
    peopleMin: state.standQueue,
    peopleMax: Math.max(state.standQueue, state.expectedRiders10),
    autosPresent: state.autosWaiting,
    demandLevel: alertDemand,
    notes: `Gate counter: ${state.exitsPerMin} exits/min, ~${state.expectedRiders10} auto riders expected in 10 min. Drivers notified.`,
    acknowledgedAt: null,
    notifyDrivers: true,
    isSimulated,
    createdAt: now,
  });

  return alertRef.id;
}

export async function processGateObservation(params: {
  stationId: string;
  source: GateSource;
  observation: GateObservation;
  now?: number;
}): Promise<GateState> {
  const now = params.now ?? Date.now();
  const station = getStationById(params.stationId)!;
  const mem = getOrInitMemory(station.id, now);
  const isSimulated = params.source === "demo";

  const curMin = Math.floor(now / 60_000);
  const bucket = mem.buckets.get(curMin) ?? { exits: 0, entries: 0 };
  bucket.exits += Math.max(0, Math.round(params.observation.exits));
  bucket.entries += Math.max(0, Math.round(params.observation.entries));
  mem.buckets.set(curMin, bucket);

  mem.standQueue = Math.max(0, Math.round(params.observation.standQueue));
  mem.autosWaiting = Math.max(0, Math.round(params.observation.autosWaiting));
  mem.description =
    params.observation.description || "Exit-gate frame processed.";
  mem.updatedAt = now;

  await readPoolWaitingCached(mem, station.id, now);
  const state = computeSnapshotFromMemory(station, mem, now);

  const justRoseToHigh = state.demand === "high" && mem.prevDemand !== "high";
  const cooldownPassed =
    !mem.lastAlertCreatedAt || now - mem.lastAlertCreatedAt >= 5 * 60_000;

  if (state.demand === "high" && (cooldownPassed || justRoseToHigh)) {
    const alertId = await writeNewGateAlert({
      station,
      state,
      source: params.source,
      isSimulated,
      now,
    });
    mem.liveAlertId = alertId;
    mem.lastAlertCreatedAt = now;
    mem.lastAlertRefreshedAt = now;
    state.lastAlertAt = now;
  } else if (
    mem.liveAlertId &&
    mem.lastAlertCreatedAt &&
    state.demand !== "low" &&
    now - mem.lastAlertCreatedAt < 12 * 60_000 &&
    now - mem.lastAlertRefreshedAt >= 30_000
  ) {
    // Refresh live alert numbers every 30 s, keeping "high" once high (§6.15)
    mem.lastAlertRefreshedAt = now;
    const message = buildGateAlertMessages(
      station.name,
      "high",
      state.expectedRiders10,
      state.autosWaiting
    );
    try {
      await getAdminDb()
        .collection("driverAlerts")
        .doc(mem.liveAlertId)
        .update({
          demand: "high",
          expectedRiders10: state.expectedRiders10,
          exitsPerMin: state.exitsPerMin,
          autosWaiting: state.autosWaiting,
          standQueue: state.standQueue,
          message,
          updatedAt: now,
          expiresAt: now + 12 * 60_000,
        });
    } catch {
      // Alert doc may have been deleted by demo reset
      mem.liveAlertId = null;
    }
  }

  mem.prevDemand = state.demand;
  return state;
}

export async function notifyGateDriversNow(params: {
  stationId: string;
  isSimulated?: boolean;
  now?: number;
}): Promise<{ alertId: string; state: GateState }> {
  const now = params.now ?? Date.now();
  const station = getStationById(params.stationId)!;
  const mem = getOrInitMemory(station.id, now);
  await readPoolWaitingCached(mem, station.id, now);
  const state = computeSnapshotFromMemory(station, mem, now);

  const forcedHighState: GateState = {
    ...state,
    demand: state.demand === "low" ? "high" : state.demand,
    expectedRiders10: Math.max(6, state.expectedRiders10),
  };

  const alertId = await writeNewGateAlert({
    station,
    state: forcedHighState,
    source: "manual",
    isSimulated: Boolean(params.isSimulated),
    now,
  });

  mem.liveAlertId = alertId;
  mem.lastAlertCreatedAt = now;
  mem.lastAlertRefreshedAt = now;
  forcedHighState.lastAlertAt = now;

  return { alertId, state: forcedHighState };
}
