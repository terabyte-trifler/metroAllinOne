import { NextResponse } from "next/server";
import { apiError, isErrorResponse, requireAuth } from "@/lib/auth";
import { getAdminDb } from "@/lib/firebase-admin";
import type { ParkingReport, ParkingSpace, ReportLevel, VehicleType } from "@/lib/types";

export const runtime = "nodejs";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(req);
  if (isErrorResponse(auth)) return auth;

  const { id } = await context.params;
  const db = getAdminDb();
  const spaceDoc = await db.collection("parkingSpaces").doc(id).get();
  if (!spaceDoc.exists) {
    return apiError("Parking space not found", "not_found", 404);
  }

  const space = { ...(spaceDoc.data() as ParkingSpace), id: spaceDoc.id };

  let body: {
    level?: unknown;
    vehicle_type?: unknown;
    free_slots?: unknown;
  } = {};
  try {
    body = await req.json();
  } catch {
    return apiError("Invalid JSON body", "bad_request", 400);
  }

  const level = body.level as ReportLevel;
  if (level !== "free" && level !== "filling" && level !== "full") {
    return apiError("level must be free, filling, or full", "bad_request", 400);
  }

  const vehicleType: VehicleType =
    body.vehicle_type === "car" ? "car" : "two_wheeler";

  const now = Date.now();

  // Rate limit: 1 report per user per space every 5 min -> 429 too_soon (FR-K8)
  const existingSnap = await db
    .collection("parkingReports")
    .where("spaceId", "==", space.id)
    .get();

  for (const doc of existingSnap.docs) {
    const r = doc.data() as ParkingReport;
    if (r.userId === auth.uid && now - r.createdAt < 5 * 60_000) {
      return apiError(
        "You already submitted a report for this space in the last 5 minutes.",
        "too_soon",
        429
      );
    }
  }

  let freeSlots: number | null = null;
  if (body.free_slots !== undefined && body.free_slots !== null && body.free_slots !== "") {
    const num = Math.max(0, Math.round(Number(body.free_slots)));
    if (Number.isFinite(num)) freeSlots = num;
  }

  const reportDoc: Omit<ParkingReport, "id"> = {
    spaceId: space.id,
    stationId: space.stationId,
    vehicleType,
    level,
    freeSlots,
    userId: auth.uid,
    byOwner: space.ownerId === auth.uid,
    isSimulated: false,
    createdAt: now,
  };

  const created = await db.collection("parkingReports").add(reportDoc);

  return NextResponse.json({
    report: { ...reportDoc, id: created.id },
  });
}
