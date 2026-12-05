import { NextResponse } from "next/server";
import { apiError, isErrorResponse, requireAuth } from "@/lib/auth";
import { getAdminDb } from "@/lib/firebase-admin";
import type { ParkingBooking, ParkingSpace } from "@/lib/types";

export const runtime = "nodejs";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(req);
  if (isErrorResponse(auth)) return auth;

  const { id } = await context.params;
  const db = getAdminDb();
  const bSnap = await db.collection("parkingBookings").doc(id).get();
  if (!bSnap.exists) {
    return apiError("Booking not found", "not_found", 404);
  }

  const booking = { ...(bSnap.data() as ParkingBooking), id: bSnap.id };
  if (booking.userId !== auth.uid && !auth.isOperator) {
    return apiError("Forbidden", "forbidden", 403);
  }

  const sSnap = await db.collection("parkingSpaces").doc(booking.spaceId).get();
  const space = sSnap.exists
    ? ({ ...(sSnap.data() as ParkingSpace), id: sSnap.id } as ParkingSpace)
    : null;

  return NextResponse.json({ booking, space });
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(req);
  if (isErrorResponse(auth)) return auth;

  const { id } = await context.params;
  const db = getAdminDb();
  const bRef = db.collection("parkingBookings").doc(id);
  const bSnap = await bRef.get();
  if (!bSnap.exists) {
    return apiError("Booking not found", "not_found", 404);
  }

  const booking = { ...(bSnap.data() as ParkingBooking), id: bSnap.id };
  if (booking.userId !== auth.uid && !auth.isOperator) {
    return apiError("Forbidden", "forbidden", 403);
  }

  let body: { status?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return apiError("Invalid JSON body", "bad_request", 400);
  }

  if (body.status !== "paid" && body.status !== "cancelled") {
    return apiError("status must be 'paid' or 'cancelled'", "bad_request", 400);
  }

  await bRef.update({
    status: body.status,
  });

  return NextResponse.json({
    booking: { ...booking, status: body.status },
  });
}
