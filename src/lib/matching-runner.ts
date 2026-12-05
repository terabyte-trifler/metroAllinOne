import crypto from "node:crypto";
import { CONFIG } from "./config";
import { getAdminDb } from "./firebase-admin";
import { reviewPoolWithGemini } from "./gemini";
import {
  buildCandidatesForDirection,
  selectDisjointPools,
  selectDisjointWave,
  shouldBookPool,
  type EvaluatedCandidate,
  type RejectedCandidate,
} from "./matching";
import { getStationById } from "./metro-stations";
import { roadDistances } from "./road-route";
import { ensureSeedData } from "./seed";
import type {
  CrowdSnapshot,
  DecisionLog,
  Pool,
  TripDirection,
  TripRequest,
} from "./types";

export interface MatchingRunResult {
  stationId: string;
  skippedDueToLock: boolean;
  poolsFormed: number;
  poolsBooked: number;
  rejectedCount: number;
}

async function acquireStationLock(
  stationId: string,
  holder: string,
  now: number
): Promise<boolean> {
  const db = getAdminDb();
  const lockRef = db.collection("locks").doc(stationId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(lockRef);
    if (snap.exists) {
      const expiresAt = Number(snap.data()?.expiresAt || 0);
      if (expiresAt > now) {
        return false;
      }
    }
    tx.set(lockRef, {
      holder,
      acquiredAt: now,
      expiresAt: now + CONFIG.LOCK_TTL_MS,
    });
    return true;
  });
}

async function releaseStationLock(
  stationId: string,
  holder: string
): Promise<void> {
  try {
    const db = getAdminDb();
    const lockRef = db.collection("locks").doc(stationId);
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(lockRef);
      if (snap.exists && snap.data()?.holder === holder) {
        tx.delete(lockRef);
      }
    });
  } catch {
    // Lock has 20s TTL fallback
  }
}

export async function runMatching(
  stationId: string,
  options: { aiReview?: boolean } = {}
): Promise<MatchingRunResult> {
  const aiReview = options.aiReview !== false;
  await ensureSeedData();

  const station = getStationById(stationId);
  if (!station) {
    return {
      stationId,
      skippedDueToLock: false,
      poolsFormed: 0,
      poolsBooked: 0,
      rejectedCount: 0,
    };
  }

  const now = Date.now();
  const holder = crypto.randomUUID();
  const locked = await acquireStationLock(station.id, holder, now);
  if (!locked) {
    return {
      stationId: station.id,
      skippedDueToLock: true,
      poolsFormed: 0,
      poolsBooked: 0,
      rejectedCount: 0,
    };
  }

  let poolsFormed = 0;
  let poolsBooked = 0;
  let rejectedCount = 0;

  try {
    const db = getAdminDb();

    // 3. Read waiting tripRequests, open pools, newest 3 crowdSnapshots, newest 30 decisions
    const [reqSnap, openPoolSnap, crowdSnap, decisionSnap] = await Promise.all([
      db
        .collection("tripRequests")
        .where("stationId", "==", station.id)
        .where("status", "==", "waiting")
        .orderBy("readyAt", "asc")
        .get(),
      db
        .collection("pools")
        .where("stationId", "==", station.id)
        .where("status", "==", "open")
        .orderBy("createdAt", "asc")
        .get(),
      db
        .collection("crowdSnapshots")
        .where("stationId", "==", station.id)
        .orderBy("createdAt", "desc")
        .limit(3)
        .get()
        .catch(() => null),
      db
        .collection("decisions")
        .where("stationId", "==", station.id)
        .orderBy("createdAt", "desc")
        .limit(30)
        .get()
        .catch(() => null),
    ]);

    const allWaiting: TripRequest[] = reqSnap.docs.map((d) => ({
      ...(d.data() as TripRequest),
      id: d.id,
    }));
    const openPools: Pool[] = openPoolSnap.docs.map((d) => ({
      ...(d.data() as Pool),
      id: d.id,
    }));
    const recentCrowds: CrowdSnapshot[] = crowdSnap
      ? crowdSnap.docs.map((d) => ({ ...(d.data() as CrowdSnapshot), id: d.id }))
      : [];
    const recentDecisions: DecisionLog[] = decisionSnap
      ? decisionSnap.docs.map((d) => ({ ...(d.data() as DecisionLog), id: d.id }))
      : [];

    // 4. Expire stale waiting requests: readyAt + flexMinutes*60_000 + 5 min < now (batched by 400)
    const stale: TripRequest[] = [];
    const activeWaiting: TripRequest[] = [];
    for (const req of allWaiting) {
      const expireCutoff = req.readyAt + req.flexMinutes * 60_000 + 5 * 60_000;
      if (expireCutoff < now) {
        stale.push(req);
      } else {
        activeWaiting.push(req);
      }
    }

    for (let i = 0; i < stale.length; i += 400) {
      const batch = db.batch();
      for (const req of stale.slice(i, i + 400)) {
        batch.update(db.collection("tripRequests").doc(req.id), {
          status: "cancelled",
          expired: true,
          poolId: null,
        });
      }
      await batch.commit();
    }

    // 5. Arrival memory: train surge active if waiting onTrain rider's readyAt passed within last 3 min, or crowd snapshot < 3 min old
    const arrivalSurgeActive =
      activeWaiting.some(
        (r) =>
          Boolean(r.onTrain) &&
          r.readyAt <= now &&
          now - r.readyAt <= 3 * 60_000
      ) ||
      recentCrowds.some((c) => now - c.createdAt < 3 * 60_000);

    // 6. Decision dedupe set: kind:sortedRequestIds in the last 2 min
    const dedupeSet = new Set<string>();
    for (const dec of recentDecisions) {
      if (now - dec.createdAt <= CONFIG.DUPLICATE_WINDOW_MS) {
        const sortedKey = [...(dec.requestIds || [])].sort().join("+");
        dedupeSet.add(`${dec.kind}:${sortedKey}`);
      }
    }

    // 7. Re-confirm open pools (Step A)
    const waitingById = new Map<string, TripRequest>(
      activeWaiting.map((r) => [r.id, r])
    );
    const claimedRequestIds = new Set<string>();

    for (const pool of openPools) {
      const memberReqs: TripRequest[] = [];
      let allStillWaiting = true;
      for (const m of pool.members) {
        const w = waitingById.get(m.requestId);
        if (!w || claimedRequestIds.has(w.id)) {
          allStillWaiting = false;
        } else {
          memberReqs.push(w);
        }
      }

      if (!allStillWaiting) {
        const batch = db.batch();
        batch.update(db.collection("pools").doc(pool.id), {
          status: "cancelled",
          updatedAt: now,
        });
        for (const m of pool.members) {
          const w = waitingById.get(m.requestId);
          if (w && w.poolId === pool.id) {
            batch.update(db.collection("tripRequests").doc(w.id), {
              poolId: null,
            });
          }
        }
        await batch.commit();
        continue;
      }

      const nextConfirmations = (pool.confirmations || 0) + 1;
      const trigger = shouldBookPool(pool, memberReqs, arrivalSurgeActive, now);

      if (trigger.book && nextConfirmations >= 2) {
        const batch = db.batch();
        batch.update(db.collection("pools").doc(pool.id), {
          status: "booked",
          bookedAt: now,
          confirmations: nextConfirmations,
          updatedAt: now,
        });
        for (const w of memberReqs) {
          claimedRequestIds.add(w.id);
          batch.update(db.collection("tripRequests").doc(w.id), {
            status: "pooled",
            poolId: pool.id,
          });
        }
        const avgSavingPct = Math.round(
          pool.members.reduce((sum, m) => sum + m.savingPct, 0) /
            Math.max(1, pool.members.length)
        );
        const maxDetour = Number(
          Math.max(...pool.members.map((m) => m.detourRatio)).toFixed(2)
        );
        const driverRsPerKm = Number(
          (pool.estFare / Math.max(0.2, pool.routeKm)).toFixed(2)
        );
        const decRef = db.collection("decisions").doc();
        batch.set(decRef, {
          stationId: station.id,
          poolId: pool.id,
          kind: "booked",
          requestIds: memberReqs.map((r) => r.id),
          riderNames: memberReqs.map((r) => r.firstName),
          reason: trigger.reason,
          numbers: {
            routeKm: pool.routeKm,
            estFare: pool.estFare,
            avgSavingPct,
            maxDetour,
            driverRsPerKm,
          },
          isSimulated: Boolean(pool.isSimulated),
          createdAt: now,
        });
        await batch.commit();
        poolsBooked += 1;
        continue;
      }

      const poolMemberIdSet = new Set(memberReqs.map((r) => r.id));
      const otherSameDirWaiting = activeWaiting.some(
        (r) =>
          r.direction === pool.direction &&
          !claimedRequestIds.has(r.id) &&
          !poolMemberIdSet.has(r.id)
      );

      if (pool.members.length >= CONFIG.POOL_MAX || !otherSameDirWaiting) {
        await db.collection("pools").doc(pool.id).update({
          confirmations: nextConfirmations,
          updatedAt: now,
        });
        for (const w of memberReqs) {
          claimedRequestIds.add(w.id);
        }
      } else {
        // 2-rider pool with other riders waiting: cancel so a 3-rider upgrade is considered cleanly
        const batch = db.batch();
        batch.update(db.collection("pools").doc(pool.id), {
          status: "cancelled",
          updatedAt: now,
        });
        for (const w of memberReqs) {
          batch.update(db.collection("tripRequests").doc(w.id), {
            poolId: null,
          });
        }
        await batch.commit();
      }
    }

    // 8. Build candidates (Step B) per direction with >= 2 unclaimed riders
    const unclaimed = activeWaiting.filter((r) => !claimedRequestIds.has(r.id));
    const directions: TripDirection[] = ["from_station", "to_station"];

    const allPassing: EvaluatedCandidate[] = [];
    const allRejections: RejectedCandidate[] = [];

    for (const dir of directions) {
      const dirRiders = unclaimed.filter((r) => r.direction === dir);
      if (dirRiders.length < 2) continue;
      const distFn = roadDistances([station, ...dirRiders]);
      const { passing, rejections } = buildCandidatesForDirection(
        station,
        dirRiders,
        distFn
      );
      allPassing.push(...passing);
      allRejections.push(...rejections);
    }

    allPassing.sort(
      (a, b) =>
        b.numbers.totalSavingRs - a.numbers.totalSavingRs ||
        b.orderedRequests.length - a.orderedRequests.length
    );

    // 9. Log rejections in batches (<= 450 per commit), deduped
    const toLogRejections: RejectedCandidate[] = [];
    for (const rej of allRejections) {
      const dKey = `rejected:${rej.key}`;
      if (dedupeSet.has(dKey)) continue;
      dedupeSet.add(dKey);
      toLogRejections.push(rej);
    }

    for (let i = 0; i < toLogRejections.length; i += 450) {
      const batch = db.batch();
      for (const rej of toLogRejections.slice(i, i + 450)) {
        const ref = db.collection("decisions").doc();
        batch.set(ref, {
          stationId: station.id,
          poolId: null,
          kind: "rejected",
          requestIds: rej.requestIds,
          riderNames: rej.riderNames,
          reason: rej.reason,
          numbers: rej.numbers,
          isSimulated: rej.isSimulated,
          createdAt: now,
        });
      }
      await batch.commit();
    }
    rejectedCount += toLogRejections.length;

    // 10. AI review in disjoint waves (budget = 8 per pass when aiReview, unlimited otherwise)
    type ApprovedCandidate = EvaluatedCandidate & { reviewReason: string };
    const approved: ApprovedCandidate[] = [];
    const approvedRiderIds = new Set<string>();
    const reviewedKeys = new Set<string>();
    let remainingBudget = aiReview ? 8 : Number.POSITIVE_INFINITY;

    while (remainingBudget > 0) {
      const unreviewed = allPassing.filter((c) => !reviewedKeys.has(c.key));
      const wave = selectDisjointWave(
        unreviewed,
        approvedRiderIds,
        Number.isFinite(remainingBudget) ? remainingBudget : unreviewed.length
      );
      if (wave.length === 0) break;

      for (const c of wave) reviewedKeys.add(c.key);
      if (aiReview) remainingBudget -= wave.length;

      if (!aiReview) {
        for (const c of wave) {
          approved.push({
            ...c,
            reviewReason: "Passed every check (sample data: AI review skipped)",
          });
          for (const r of c.orderedRequests) approvedRiderIds.add(r.id);
        }
        continue;
      }

      const reviews = await Promise.all(
        wave.map(async (cand) => {
          const payload = cand.members.map((m, idx) => ({
            name: m.firstName,
            destination: m.destinationName,
            luggage: cand.orderedRequests[idx]!.luggage,
            preferences: cand.orderedRequests[idx]!.preferences,
            detourRatio: m.detourRatio,
            savingPct: m.savingPct,
          }));
          const rev = await reviewPoolWithGemini(payload);
          return { cand, rev };
        })
      );

      const aiRejBatch = db.batch();
      let hasAiRej = false;

      for (const { cand, rev } of reviews) {
        if (rev.approved) {
          approved.push({ ...cand, reviewReason: rev.reason });
          for (const r of cand.orderedRequests) approvedRiderIds.add(r.id);
        } else {
          const dKey = `rejected:${cand.key}`;
          if (!dedupeSet.has(dKey)) {
            dedupeSet.add(dKey);
            hasAiRej = true;
            rejectedCount += 1;
            aiRejBatch.set(db.collection("decisions").doc(), {
              stationId: station.id,
              poolId: null,
              kind: "rejected",
              requestIds: cand.orderedRequests.map((r) => r.id),
              riderNames: cand.orderedRequests.map((r) => r.firstName),
              reason: `AI review rejected: ${rev.reason}`,
              numbers: cand.numbers,
              isSimulated: cand.orderedRequests.some((r) => r.isSimulated),
              createdAt: now,
            });
          }
        }
      }

      if (hasAiRej) {
        await aiRejBatch.commit();
      }
    }

    // 11. Select disjoint pools
    const selected = selectDisjointPools(approved);

    // 12. Write each pool as open with confirmations: 1, set members' poolId, log formed decision (one batch per pool)
    for (const sel of selected) {
      const poolRef = db.collection("pools").doc();
      const decRef = db.collection("decisions").doc();
      const isSimulated = sel.orderedRequests.some((r) => r.isSimulated);

      const poolDoc: Omit<Pool, "id"> = {
        stationId: station.id,
        direction: sel.direction,
        status: "open",
        driverId: null,
        driverPlate: null,
        driverName: null,
        routeKm: sel.numbers.routeKm,
        estFare: sel.numbers.estFare,
        meterFare: null,
        platePhotoPath: null,
        plateVerified: null,
        meterPhotoPath: null,
        riderIds: sel.orderedRequests.map((r) => r.riderId),
        members: sel.members,
        reviewReason: sel.reviewReason,
        confirmations: 1,
        isSimulated,
        createdAt: now,
        bookedAt: null,
        updatedAt: now,
      };

      const batch = db.batch();
      batch.set(poolRef, poolDoc);
      for (const r of sel.orderedRequests) {
        batch.update(db.collection("tripRequests").doc(r.id), {
          poolId: poolRef.id,
        });
      }
      batch.set(decRef, {
        stationId: station.id,
        poolId: poolRef.id,
        kind: "formed",
        requestIds: sel.orderedRequests.map((r) => r.id),
        riderNames: sel.orderedRequests.map((r) => r.firstName),
        reason: sel.reviewReason,
        numbers: sel.numbers,
        isSimulated,
        createdAt: now,
      });
      await batch.commit();
      poolsFormed += 1;
    }

    return {
      stationId: station.id,
      skippedDueToLock: false,
      poolsFormed,
      poolsBooked,
      rejectedCount,
    };
  } finally {
    await releaseStationLock(station.id, holder);
  }
}
