import { getAdminDb } from "./firebase-admin";
import { istYyyymmdd } from "./geo";

export type HazardType =
  | "person_in_gap"
  | "person_on_track"
  | "edge_breach_train"
  | "edge_breach"
  | "object_on_track"
  | "fall"
  | "overcrowding";

export type HazardSeverity = "critical" | "high";
export type RiskLevel = "critical" | "high" | "clear";
export type SafetySource = "demo" | "camera" | "upload";

/**
 * What the train is doing. "stopped" = at the platform with doors open (boarding);
 * a moving train ("approaching" / "departing") is the dangerous case.
 */
export type TrainState = "none" | "approaching" | "stopped" | "departing";

export interface SafetyObservation {
  peopleCount: number;
  beyondLine: number;
  onTrack: number;
  trainPresent: boolean;
  trainConfidence: number; // 0..1
  /** Missing while a train is present → treated as "approaching" (safer). */
  trainState?: TrainState;
  /** People who have slipped into the gap between the train and the platform edge. */
  inGap?: number;
  objectOnTrack: boolean;
  fall: boolean;
  overcrowded: boolean;
  description: string;
  personIds?: string[];
  trackIds?: string[];
}

export interface SafetyIncident {
  id: string;
  number: string;
  stationId: string;
  type: HazardType;
  severity: HazardSeverity;
  status: "open" | "acknowledged" | "resolved";
  title: string;
  conditions: string[];
  evidence: string | null;
  description: string;
  frames: number;
  createdAt: number;
  lastSeenAt: number;
  acknowledgedAt: number | null;
  acknowledgedBy: string | null;
  resolvedAt: number | null;
  isSimulated: boolean;
}

export interface SafetyTask {
  id: string;
  stationId: string;
  incidentId: string;
  incidentNumber: string;
  title: string;
  done: boolean;
  createdAt: number;
  doneAt: number | null;
  isSimulated: boolean;
}

export type SafetyActionKind =
  | "incident_opened"
  | "incident_escalated"
  | "acknowledged"
  | "resolved"
  | "task_done"
  | "question"
  | "report"
  | "train_forced"
  | "memory_cleared"
  | "monitoring_started"
  | "monitoring_stopped";

export interface SafetyAction {
  id: string;
  stationId: string;
  kind: SafetyActionKind;
  text: string;
  incidentId: string | null;
  by: string;
  at: number;
  isSimulated: boolean;
}

export interface SafetyLiveState {
  risk: RiskLevel;
  edgeBreached: boolean;
  trainPresent: boolean;
  trainConfidence: number;
  trainFromMemory: boolean;
  trainForcedUntil: number;
  /** Effective train state after memory / operator override. */
  trainState: TrainState;
  /** People past the line / in the track zone while a stopped train boards: not a hazard. */
  boarding: boolean;
  peopleCount: number;
  beyondLine: number;
  pendingHazards: Array<{ type: HazardType; frames: number; needed: number }>;
  description: string;
  updatedAt: number;
}

interface StationSafetyMemory {
  lastTrainSeenAt: number;
  lastTrainConfidence: number;
  trainForcedUntil: number;
  streaks: {
    person_in_gap: number;
    person_on_track: number;
    edge_family: number;
    object_on_track: number;
    fall: number;
    overcrowding: number;
  };
  live: SafetyLiveState;
}

/** Titles and response tasks per §6.14 table (verbatim) */
export const HAZARD_SPECS: Record<
  HazardType,
  { title: string; severity: HazardSeverity; tasks: string[] }
> = {
  person_in_gap: {
    title: "Person in the platform–train gap",
    severity: "critical",
    tasks: [
      "Tell the station controller to hold the train: it must not depart",
      "Send the nearest staff to that door with the emergency kit",
      "PA announcement: stand clear of the doors",
    ],
  },
  person_on_track: {
    title: "Person on the track",
    severity: "critical",
    tasks: [
      "Call the station controller to stop trains on this line",
      "Send the nearest staff to the track with the emergency kit",
      "PA announcement: keep clear of the platform edge",
    ],
  },
  edge_breach_train: {
    title: "Edge breach with a train present",
    severity: "critical",
    tasks: [
      "PA announcement now: step back behind the yellow line",
      "Ask the station controller to hold the approaching train",
      "Send the nearest staff to the platform edge",
    ],
  },
  edge_breach: {
    title: "Person past the yellow safety line",
    severity: "high",
    tasks: [
      "PA announcement: stay behind the yellow line",
      "Staff to check the platform edge zone",
    ],
  },
  object_on_track: {
    title: "Object on the track",
    severity: "high",
    tasks: [
      "Report the object to the station controller",
      "Staff to inspect from the platform; do not enter the track",
    ],
  },
  fall: {
    title: "Person fallen on the platform",
    severity: "high",
    tasks: [
      "Send staff with the first-aid kit",
      "Check the person and record the outcome",
    ],
  },
  overcrowding: {
    title: "Platform overcrowding",
    severity: "high",
    tasks: [
      "Open extra fare gates / hold entry at the concourse",
      "PA announcement: spread along the platform",
    ],
  },
};

function getSafetyMap(): Map<string, StationSafetyMemory> {
  const g = globalThis as unknown as {
    __lmSafetyState?: Map<string, StationSafetyMemory>;
  };
  if (!g.__lmSafetyState) {
    g.__lmSafetyState = new Map<string, StationSafetyMemory>();
  }
  return g.__lmSafetyState;
}

function defaultMemory(now = Date.now()): StationSafetyMemory {
  return {
    lastTrainSeenAt: 0,
    lastTrainConfidence: 0,
    trainForcedUntil: 0,
    streaks: {
      person_in_gap: 0,
      person_on_track: 0,
      edge_family: 0,
      object_on_track: 0,
      fall: 0,
      overcrowding: 0,
    },
    live: {
      risk: "clear",
      edgeBreached: false,
      trainPresent: false,
      trainConfidence: 0,
      trainFromMemory: false,
      trainForcedUntil: 0,
      trainState: "none",
      boarding: false,
      peopleCount: 0,
      beyondLine: 0,
      pendingHazards: [],
      description: "Monitoring ready.",
      updatedAt: now,
    },
  };
}

export function getSafetyLiveState(stationId: string): SafetyLiveState {
  const map = getSafetyMap();
  return map.get(stationId)?.live ?? defaultMemory().live;
}

export function clearSafetyStationMemory(stationId: string): SafetyLiveState {
  const fresh = defaultMemory();
  getSafetyMap().set(stationId, fresh);
  return fresh.live;
}

export function forceSafetyTrain(
  stationId: string,
  durationMs = 30_000,
  now = Date.now()
): SafetyLiveState {
  const map = getSafetyMap();
  const mem = map.get(stationId) ?? defaultMemory(now);
  mem.trainForcedUntil = now + durationMs;
  mem.live.trainPresent = true;
  mem.live.trainState = "approaching";
  mem.live.trainForcedUntil = mem.trainForcedUntil;
  mem.live.updatedAt = now;
  map.set(stationId, mem);
  return mem.live;
}

/**
 * Pure deterministic hazard & risk evaluation for unit testing (§6.14 & §15.1).
 */
export function evaluateFrameHazards(
  obs: SafetyObservation,
  opts?: { trainFromMemory?: boolean; trainForced?: boolean }
): {
  effectiveTrain: boolean;
  seenTrain: boolean;
  trainState: TrainState;
  boarding: boolean;
  hazards: HazardType[];
  risk: RiskLevel;
} {
  const seenTrain = Boolean(obs.trainPresent && obs.trainConfidence >= 0.5);
  const effectiveTrain = Boolean(
    seenTrain || opts?.trainFromMemory || opts?.trainForced
  );

  // Effective train state. The operator's "train approaching" and the memory of a
  // train that just left the frame both mean a MOVING train.
  let trainState: TrainState = "none";
  if (opts?.trainForced) trainState = "approaching";
  else if (seenTrain) {
    const reported = obs.trainState;
    trainState =
      reported === "stopped" || reported === "departing" ? reported : "approaching";
  } else if (opts?.trainFromMemory) trainState = "departing";

  const trainStopped = trainState === "stopped";
  const trainMoving = trainState === "approaching" || trainState === "departing";

  const hazards: HazardType[] = [];
  // Someone in the gap between the train and the platform is critical in every
  // state, above all with a stopped train that could start moving.
  if ((obs.inGap ?? 0) > 0) hazards.push("person_in_gap");
  // A stopped train occupies the track and its doors are open: people at the edge
  // or read as "on track" are boarding, not in danger.
  if (obs.onTrack > 0 && !trainStopped) hazards.push("person_on_track");
  if (obs.beyondLine > 0 && !trainStopped) {
    hazards.push(trainMoving ? "edge_breach_train" : "edge_breach");
  }
  const boarding = trainStopped && (obs.beyondLine > 0 || obs.onTrack > 0);
  if (obs.objectOnTrack) hazards.push("object_on_track");
  if (obs.fall) hazards.push("fall");
  if (obs.overcrowded) hazards.push("overcrowding");

  let risk: RiskLevel = "clear";
  for (const h of hazards) {
    if (HAZARD_SPECS[h].severity === "critical") {
      risk = "critical";
      break;
    }
    risk = "high";
  }

  return { effectiveTrain, seenTrain, trainState, boarding, hazards, risk };
}

function sameHazardFamily(a: HazardType, b: HazardType): boolean {
  if (a === b) return true;
  const edgeSet = new Set<HazardType>(["edge_breach", "edge_breach_train"]);
  return edgeSet.has(a) && edgeSet.has(b);
}

function buildConditionsList(
  obs: SafetyObservation,
  trainStateLabel: string,
  heldFrames: number
): string[] {
  const conds: string[] = [`${obs.peopleCount} people on platform`];
  if (obs.beyondLine > 0) {
    const pIds =
      obs.personIds && obs.personIds.length > 0
        ? ` (${obs.personIds.join(", ")})`
        : "";
    conds.push(`${obs.beyondLine} past yellow line${pIds}`);
  }
  if (obs.onTrack > 0) {
    const tIds =
      obs.trackIds && obs.trackIds.length > 0
        ? ` (${obs.trackIds.join(", ")})`
        : "";
    conds.push(`${obs.onTrack} on track bed${tIds}`);
  }
  if ((obs.inGap ?? 0) > 0) conds.push(`${obs.inGap} in the platform–train gap`);
  conds.push(`Train: ${trainStateLabel}`);
  if (obs.objectOnTrack) conds.push("Object detected on track");
  if (obs.fall) conds.push("Person fallen on platform");
  if (obs.overcrowded) conds.push("Platform edge overcrowded");
  conds.push(`held for ${heldFrames} frames`);
  return conds;
}

async function nextIncidentNumber(
  stationId: string,
  now: number
): Promise<string> {
  const db = getAdminDb();
  const day = istYyyymmdd(now);
  const counterRef = db.collection("safetyCounters").doc(`${stationId}-${day}`);
  const seq = await db.runTransaction(async (tx) => {
    const snap = await tx.get(counterRef);
    const nextN = snap.exists ? Number(snap.data()?.n || 0) + 1 : 1;
    tx.set(counterRef, { n: nextN, stationId, day }, { merge: true });
    return nextN;
  });
  return `INC-${day}-${String(seq).padStart(3, "0")}`;
}

export async function logSafetyAction(params: {
  stationId: string;
  kind: SafetyActionKind;
  text: string;
  incidentId?: string | null;
  by?: string;
  isSimulated?: boolean;
  at?: number;
}): Promise<void> {
  const db = getAdminDb();
  await db.collection("safetyActions").add({
    stationId: params.stationId,
    kind: params.kind,
    text: params.text,
    incidentId: params.incidentId ?? null,
    by: params.by || "system",
    at: params.at ?? Date.now(),
    isSimulated: Boolean(params.isSimulated),
  });
}

/**
 * Processes one platform observation frame through streaks, confirmation, dedupe & escalation (§6.14).
 */
export async function processSafetyObservation(params: {
  stationId: string;
  source: SafetySource;
  observation: SafetyObservation;
  evidenceDataUrl?: string | null;
  now?: number;
}): Promise<{
  state: SafetyLiveState;
  opened: SafetyIncident[];
}> {
  const now = params.now ?? Date.now();
  const { stationId, source, observation: obs } = params;
  const isSimulated = source === "demo";
  const confirmFrames = source === "demo" ? 3 : 2;

  const map = getSafetyMap();
  const mem = map.get(stationId) ?? defaultMemory(now);

  const seenTrain = Boolean(obs.trainPresent && obs.trainConfidence >= 0.5);
  if (seenTrain) {
    mem.lastTrainSeenAt = now;
    mem.lastTrainConfidence = obs.trainConfidence;
  }

  const fromMemory =
    !seenTrain && mem.lastTrainSeenAt > 0 && now - mem.lastTrainSeenAt <= 6_000;
  const forced = now < mem.trainForcedUntil;

  const evalRes = evaluateFrameHazards(obs, {
    trainFromMemory: fromMemory,
    trainForced: forced,
  });

  // Update consecutive streaks (§6.14)
  // Streaks count raw presence (even while boarding is suppressed), so a person
  // still past the line when the train starts moving confirms at once.
  const hasTrack = obs.onTrack > 0;
  const hasGap = (obs.inGap ?? 0) > 0;
  const hasEdge = obs.beyondLine > 0;
  const hasObj = evalRes.hazards.includes("object_on_track");
  const hasFall = evalRes.hazards.includes("fall");
  const hasCrowd = evalRes.hazards.includes("overcrowding");

  mem.streaks.person_in_gap = hasGap ? (mem.streaks.person_in_gap ?? 0) + 1 : 0;
  mem.streaks.person_on_track = hasTrack ? mem.streaks.person_on_track + 1 : 0;
  mem.streaks.edge_family = hasEdge ? mem.streaks.edge_family + 1 : 0;
  mem.streaks.object_on_track = hasObj ? mem.streaks.object_on_track + 1 : 0;
  mem.streaks.fall = hasFall ? mem.streaks.fall + 1 : 0;
  mem.streaks.overcrowding = hasCrowd ? mem.streaks.overcrowding + 1 : 0;

  const streakFor = (h: HazardType): number => {
    if (h === "edge_breach" || h === "edge_breach_train") {
      return mem.streaks.edge_family;
    }
    return mem.streaks[h];
  };

  const pendingHazards: Array<{
    type: HazardType;
    frames: number;
    needed: number;
  }> = [];
  const confirmedHazards: Array<{ type: HazardType; frames: number }> = [];

  for (const h of evalRes.hazards) {
    const f = streakFor(h);
    if (f >= confirmFrames) {
      confirmedHazards.push({ type: h, frames: f });
    } else {
      pendingHazards.push({ type: h, frames: f, needed: confirmFrames });
    }
  }

  mem.live = {
    risk: evalRes.risk,
    edgeBreached: obs.beyondLine > 0 || obs.onTrack > 0,
    trainPresent: evalRes.effectiveTrain,
    trainConfidence: seenTrain
      ? obs.trainConfidence
      : fromMemory
        ? mem.lastTrainConfidence
        : forced
          ? 1
          : 0,
    trainFromMemory: fromMemory,
    trainForcedUntil: mem.trainForcedUntil,
    trainState: evalRes.trainState,
    boarding: evalRes.boarding,
    peopleCount: obs.peopleCount,
    beyondLine: obs.beyondLine,
    pendingHazards,
    description: evalRes.boarding
      ? `Boarding: train stopped at the platform, doors open. ${obs.description || ""}`.trim()
      : obs.description || "Platform frame analyzed.",
    updatedAt: now,
  };
  map.set(stationId, mem);

  const opened: SafetyIncident[] = [];
  if (confirmedHazards.length === 0) {
    return { state: mem.live, opened };
  }

  const safeEvidence =
    params.evidenceDataUrl && params.evidenceDataUrl.length <= 180_000
      ? params.evidenceDataUrl
      : null;

  const trainLabel = seenTrain
    ? `${evalRes.trainState === "stopped" ? "stopped at platform" : evalRes.trainState === "departing" ? "departing" : "approaching / entering"} (${Math.round(obs.trainConfidence * 100)}% sure)`
    : fromMemory
      ? "just left the frame (remembered)"
      : forced
        ? "approaching (operator set)"
        : "no train";

  const db = getAdminDb();
  const recentSnap = await db
    .collection("safetyIncidents")
    .where("stationId", "==", stationId)
    .orderBy("lastSeenAt", "desc")
    .limit(20)
    .get();

  const recentIncidents: SafetyIncident[] = recentSnap.docs.map((d) => ({
    ...(d.data() as SafetyIncident),
    id: d.id,
  }));

  for (const { type, frames } of confirmedHazards) {
    const spec = HAZARD_SPECS[type];
    const conditions = buildConditionsList(obs, trainLabel, frames);

    const existing = recentIncidents.find(
      (inc) =>
        sameHazardFamily(inc.type, type) &&
        inc.status !== "resolved" &&
        now - inc.lastSeenAt <= 60_000
    );

    if (existing) {
      const shouldEscalate =
        spec.severity === "critical" && existing.severity !== "critical";

      if (shouldEscalate) {
        await db.collection("safetyIncidents").doc(existing.id).update({
          type,
          severity: "critical",
          title: spec.title,
          conditions,
          ...(safeEvidence ? { evidence: safeEvidence } : {}),
          status: "open",
          frames: (existing.frames || 1) + 1,
          lastSeenAt: now,
        });

        await logSafetyAction({
          stationId,
          kind: "incident_escalated",
          text: `${existing.number} escalated to CRITICAL: ${spec.title}`,
          incidentId: existing.id,
          by: "rule-engine",
          isSimulated,
          at: now,
        });

        // Add new tasks for critical type if not already opened
        const existingTasksSnap = await db
          .collection("safetyTasks")
          .where("stationId", "==", stationId)
          .orderBy("createdAt", "desc")
          .limit(30)
          .get();
        const existingTitles = new Set(
          existingTasksSnap.docs
            .filter((d) => d.data().incidentId === existing.id)
            .map((d) => String(d.data().title))
        );

        const taskBatch = db.batch();
        for (const tTitle of spec.tasks) {
          if (!existingTitles.has(tTitle)) {
            taskBatch.set(db.collection("safetyTasks").doc(), {
              stationId,
              incidentId: existing.id,
              incidentNumber: existing.number,
              title: tTitle,
              done: false,
              createdAt: now,
              doneAt: null,
              isSimulated,
            });
          }
        }
        await taskBatch.commit();
      } else if (now - existing.lastSeenAt >= 5_000) {
        await db.collection("safetyIncidents").doc(existing.id).update({
          lastSeenAt: now,
          frames: (existing.frames || 1) + 1,
        });
      }
      continue;
    }

    // Open new numbered incident (§6.14)
    const incNumber = await nextIncidentNumber(stationId, now);
    const incRef = db.collection("safetyIncidents").doc();
    const incDoc: Omit<SafetyIncident, "id"> = {
      number: incNumber,
      stationId,
      type,
      severity: spec.severity,
      status: "open",
      title: spec.title,
      conditions,
      evidence: safeEvidence,
      description: obs.description || spec.title,
      frames,
      createdAt: now,
      lastSeenAt: now,
      acknowledgedAt: null,
      acknowledgedBy: null,
      resolvedAt: null,
      isSimulated,
    };

    const batch = db.batch();
    batch.set(incRef, incDoc);
    for (const tTitle of spec.tasks) {
      batch.set(db.collection("safetyTasks").doc(), {
        stationId,
        incidentId: incRef.id,
        incidentNumber: incNumber,
        title: tTitle,
        done: false,
        createdAt: now,
        doneAt: null,
        isSimulated,
      });
    }
    batch.set(db.collection("safetyActions").doc(), {
      stationId,
      kind: "incident_opened",
      text: `Opened ${incNumber} (${spec.severity.toUpperCase()}): ${spec.title}`,
      incidentId: incRef.id,
      by: "rule-engine",
      at: now,
      isSimulated,
    });
    await batch.commit();

    const createdInc: SafetyIncident = { ...incDoc, id: incRef.id };
    opened.push(createdInc);
    recentIncidents.unshift(createdInc);
  }

  return { state: mem.live, opened };
}
