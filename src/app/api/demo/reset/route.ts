import { NextResponse } from "next/server";
import type { Firestore, Query } from "firebase-admin/firestore";
import { isErrorResponse, requireOperator } from "@/lib/auth";
import { getAdminDb } from "@/lib/firebase-admin";
import { reseedDrivers } from "@/lib/seed";

export const runtime = "nodejs";

declare global {
  // Shared per-station in-memory state maps for safety.ts and gate-flow.ts
  // eslint-disable-next-line no-var
  var __lmSafetyState: Map<string, unknown> | undefined;
  // eslint-disable-next-line no-var
  var __lmGateState: Map<string, unknown> | undefined;
}

async function deleteQueryPaginated(
  db: Firestore,
  baseQuery: Query,
  batchSize = 400
): Promise<number> {
  let deleted = 0;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const snap = await baseQuery.limit(batchSize).get();
    if (snap.empty) break;
    const batch = db.batch();
    for (const doc of snap.docs) {
      batch.delete(doc.ref);
    }
    await batch.commit();
    deleted += snap.size;
    if (snap.size < batchSize) break;
  }
  return deleted;
}

export async function POST(req: Request) {
  const auth = await requireOperator(req);
  if (isErrorResponse(auth)) return auth;

  const db = getAdminDb();

  const fullClearCollections = [
    "tripRequests",
    "pools",
    "decisions",
    "crowdSnapshots",
    "safetyIncidents",
    "safetyTasks",
    "safetyActions",
    "safetyCounters",
    "driverAlerts",
    "locks",
  ];

  let totalDeleted = 0;

  for (const col of fullClearCollections) {
    totalDeleted += await deleteQueryPaginated(db, db.collection(col));
  }

  // Delete simulated parkingBookings, parkingReports, and parkingSpaces (§9.2)
  for (const col of ["parkingBookings", "parkingReports", "parkingSpaces"]) {
    totalDeleted += await deleteQueryPaginated(
      db,
      db.collection(col).where("isSimulated", "==", true)
    );
  }

  await reseedDrivers();

  globalThis.__lmSafetyState?.clear();
  globalThis.__lmGateState?.clear();

  return NextResponse.json({
    ok: true,
    deleted: totalDeleted,
  });
}
