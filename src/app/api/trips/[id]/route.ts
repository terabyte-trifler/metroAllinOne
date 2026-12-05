import { NextResponse } from "next/server";
import { apiError, isErrorResponse, requireAuth } from "@/lib/auth";
import { getAdminDb } from "@/lib/firebase-admin";
import type { Pool, TripRequest } from "@/lib/types";

export const runtime = "nodejs";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(req);
  if (isErrorResponse(auth)) return auth;

  const { id } = await context.params;
  const db = getAdminDb();
  const doc = await db.collection("tripRequests").doc(id).get();
  if (!doc.exists) {
    return apiError("Trip request not found", "not_found", 404);
  }

  const trip = { ...(doc.data() as TripRequest), id: doc.id };
  if (trip.riderId !== auth.uid && !auth.isOperator) {
    return apiError("Forbidden", "forbidden", 403);
  }

  let pool: Pool | null = null;
  if (trip.poolId) {
    const pDoc = await db.collection("pools").doc(trip.poolId).get();
    if (pDoc.exists) {
      pool = { ...(pDoc.data() as Pool), id: pDoc.id };
    }
  }

  return NextResponse.json({ request: trip, pool });
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(req);
  if (isErrorResponse(auth)) return auth;

  const { id } = await context.params;
  const db = getAdminDb();
  const docRef = db.collection("tripRequests").doc(id);
  const doc = await docRef.get();
  if (!doc.exists) {
    return apiError("Trip request not found", "not_found", 404);
  }

  const trip = doc.data() as TripRequest;
  if (trip.riderId !== auth.uid && !auth.isOperator) {
    return apiError("Forbidden", "forbidden", 403);
  }

  let body: { status?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return apiError("Invalid JSON body", "bad_request", 400);
  }

  if (body.status !== "solo" && body.status !== "cancelled") {
    return apiError("status must be 'solo' or 'cancelled'", "bad_request", 400);
  }

  await docRef.update({
    status: body.status,
    poolId: null,
  });

  return NextResponse.json({ ok: true, id, status: body.status });
}
