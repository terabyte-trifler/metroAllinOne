import { getAdminDb } from "./firebase-admin";
import { istHms } from "./geo";
import {
  getSafetyLiveState,
  type SafetyAction,
  type SafetyIncident,
  type SafetyTask,
} from "./safety";

/**
 * Builds stripped IST context for Gemini safety Q&A and shift reports (§6.14):
 * incidents (<= 40), tasks (<= 60), actions (<= 60) from the last 12 h,
 * all times as IST HH:mm:ss strings, minutes-to-acknowledge computed,
 * no images and no internal Firestore doc IDs.
 */
export async function buildSafetyContext(stationId: string, now = Date.now()) {
  const cutoff = now - 12 * 3_600_000;
  const db = getAdminDb();

  const [incSnap, taskSnap, actSnap] = await Promise.all([
    db
      .collection("safetyIncidents")
      .where("stationId", "==", stationId)
      .orderBy("lastSeenAt", "desc")
      .limit(40)
      .get(),
    db
      .collection("safetyTasks")
      .where("stationId", "==", stationId)
      .orderBy("createdAt", "desc")
      .limit(60)
      .get(),
    db
      .collection("safetyActions")
      .where("stationId", "==", stationId)
      .orderBy("at", "desc")
      .limit(60)
      .get(),
  ]);

  const incidents = incSnap.docs
    .map((d) => d.data() as SafetyIncident)
    .filter((inc) => inc.createdAt >= cutoff || inc.lastSeenAt >= cutoff)
    .map((inc) => ({
      number: inc.number,
      type: inc.type,
      severity: inc.severity,
      status: inc.status,
      title: inc.title,
      conditions: inc.conditions,
      description: inc.description,
      frames: inc.frames,
      openedAtIst: istHms(inc.createdAt),
      lastSeenAtIst: istHms(inc.lastSeenAt),
      acknowledgedAtIst: inc.acknowledgedAt ? istHms(inc.acknowledgedAt) : null,
      resolvedAtIst: inc.resolvedAt ? istHms(inc.resolvedAt) : null,
      minutesToAcknowledge:
        inc.acknowledgedAt !== null
          ? Number(((inc.acknowledgedAt - inc.createdAt) / 60_000).toFixed(1))
          : null,
    }));

  const tasks = taskSnap.docs
    .map((d) => d.data() as SafetyTask)
    .filter((t) => t.createdAt >= cutoff)
    .map((t) => ({
      incidentNumber: t.incidentNumber,
      title: t.title,
      done: t.done,
      createdAtIst: istHms(t.createdAt),
      doneAtIst: t.doneAt ? istHms(t.doneAt) : null,
    }));

  const actions = actSnap.docs
    .map((d) => d.data() as SafetyAction)
    .filter((a) => a.at >= cutoff)
    .map((a) => ({
      kind: a.kind,
      text: a.text,
      by: a.by,
      atIst: istHms(a.at),
    }));

  const live = getSafetyLiveState(stationId);

  return {
    liveState: {
      risk: live.risk,
      edgeBreached: live.edgeBreached,
      trainPresent: live.trainPresent,
      peopleCount: live.peopleCount,
      beyondLine: live.beyondLine,
      description: live.description,
      updatedAtIst: istHms(live.updatedAt),
    },
    incidents,
    tasks,
    actions,
  };
}
