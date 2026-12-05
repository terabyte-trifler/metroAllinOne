import { NextResponse } from "next/server";
import { apiError, isErrorResponse, requireAuth } from "@/lib/auth";
import { getAdminDb } from "@/lib/firebase-admin";
import { computeParkingTotal, countWindowClashes } from "@/lib/parking";
import type { ParkingBooking, ParkingSpace, VehicleType } from "@/lib/types";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if (isErrorResponse(auth)) return auth;

  let body: {
    space_id?: unknown;
    vehicle_type?: unknown;
    starts_at?: unknown;
    ends_at?: unknown;
  } = {};
  try {
    body = await req.json();
  } catch {
    return apiError("Invalid JSON body", "bad_request", 400);
  }

  const spaceId =
    typeof body.space_id === "string" ? body.space_id.trim() : "";
  if (!spaceId) {
    return apiError("space_id is required", "bad_request", 400);
  }

  const vehicleType: VehicleType =
    body.vehicle_type === "car" ? "car" : "two_wheeler";
  const startsAt = Number(body.starts_at);
  const endsAt = Number(body.ends_at);
  if (!Number.isFinite(startsAt) || !Number.isFinite(endsAt) || endsAt <= startsAt) {
    return apiError("Valid starts_at and ends_at are required", "bad_request", 400);
  }

  const db = getAdminDb();
  const spaceRef = db.collection("parkingSpaces").doc(spaceId);
  const now = Date.now();

  try {
    const booking = await db.runTransaction(async (tx) => {
      const spaceSnap = await tx.get(spaceRef);
      if (!spaceSnap.exists) {
        throw new Error("NOT_FOUND");
      }
      const space = { ...(spaceSnap.data() as ParkingSpace), id: spaceSnap.id };
      const totalSlots =
        vehicleType === "car" ? space.carSlots || 0 : space.twoWheelerSlots || 0;
      if (totalSlots <= 0) {
        throw new Error("FULL");
      }

      const bQuery = db
        .collection("parkingBookings")
        .where("spaceId", "==", space.id);
      const existingSnap = await tx.get(bQuery);
      const existing: ParkingBooking[] = existingSnap.docs.map((d) => ({
        ...(d.data() as ParkingBooking),
        id: d.id,
      }));

      const clashes = countWindowClashes(
        existing,
        space.id,
        vehicleType,
        startsAt,
        endsAt
      );
      if (totalSlots - clashes <= 0) {
        throw new Error("FULL");
      }

      const rate =
        vehicleType === "car" ? space.priceCarHr : space.price2wHr;
      const total = computeParkingTotal(rate, startsAt, endsAt);

      const newRef = db.collection("parkingBookings").doc();
      const docData: Omit<ParkingBooking, "id"> = {
        spaceId: space.id,
        stationId: space.stationId,
        userId: auth.uid,
        vehicleType,
        startsAt,
        endsAt,
        status: "confirmed",
        checkinPhotoPath: null,
        plateRead: null,
        checkinSummary: null,
        visibleDamage: [],
        total,
        isSimulated: false,
        createdAt: now,
      };
      tx.set(newRef, docData);
      return { ...docData, id: newRef.id };
    });

    return NextResponse.json({ booking });
  } catch (err) {
    const code = err instanceof Error ? err.message : "";
    if (code === "NOT_FOUND") {
      return apiError("Parking space not found", "not_found", 404);
    }
    if (code === "FULL") {
      return apiError(
        "No free slots remain for this time window",
        "conflict",
        409
      );
    }
    throw err;
  }
}
