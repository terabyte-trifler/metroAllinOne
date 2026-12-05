import { NextResponse } from "next/server";
import { apiError, isErrorResponse, requireAuth } from "@/lib/auth";
import { getAdminDb } from "@/lib/firebase-admin";
import { normalizePlate } from "@/lib/gemini";
import { getStationById } from "@/lib/metro-stations";
import type { Pool } from "@/lib/types";

export const runtime = "nodejs";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(req);
  if (isErrorResponse(auth)) return auth;

  const { id } = await context.params;
  const driverId = id === "me" ? auth.uid : id;

  let body: { pool_id?: unknown; plate?: unknown; name?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return apiError("Invalid JSON body", "bad_request", 400);
  }

  const poolId = typeof body.pool_id === "string" ? body.pool_id.trim() : "";
  if (!poolId) {
    return apiError("pool_id is required", "bad_request", 400);
  }

  const driverName =
    typeof body.name === "string" && body.name.trim()
      ? body.name.trim().slice(0, 48)
      : "Auto Driver";
  const driverPlate =
    typeof body.plate === "string" && body.plate.trim()
      ? normalizePlate(body.plate)
      : "MH12AB1234";

  const db = getAdminDb();
  const poolRef = db.collection("pools").doc(poolId);
  const now = Date.now();

  let updatedPool: Pool | null = null;
  try {
    updatedPool = await db.runTransaction(async (tx) => {
      const snap = await tx.get(poolRef);
      if (!snap.exists) {
        throw new Error("NOT_FOUND");
      }
      const pool = { ...(snap.data() as Pool), id: snap.id };
      if (pool.driverId && pool.driverId !== driverId) {
        throw new Error("CONFLICT");
      }
      if (pool.status === "cancelled" || pool.status === "completed") {
        throw new Error("CONFLICT");
      }

      const nextPool: Pool = {
        ...pool,
        status: "booked",
        driverId,
        driverName,
        driverPlate,
        bookedAt: pool.bookedAt || now,
        updatedAt: now,
      };

      tx.update(poolRef, {
        status: "booked",
        driverId,
        driverName,
        driverPlate,
        bookedAt: nextPool.bookedAt,
        updatedAt: now,
      });

      for (const m of pool.members) {
        tx.update(db.collection("tripRequests").doc(m.requestId), {
          status: "pooled",
          poolId: pool.id,
        });
      }

      tx.set(
        db.collection("drivers").doc(driverId),
        {
          id: driverId,
          userId: auth.uid,
          name: driverName,
          plate: driverPlate,
          stationId: pool.stationId,
          available: false,
        },
        { merge: true }
      );

      const avgSavingPct = Math.round(
        pool.members.reduce((sum, m) => sum + m.savingPct, 0) /
          Math.max(1, pool.members.length)
      );
      const decRef = db.collection("decisions").doc();
      tx.set(decRef, {
        stationId: pool.stationId,
        poolId: pool.id,
        kind: "booked",
        requestIds: pool.members.map((m) => m.requestId),
        riderNames: pool.members.map((m) => m.firstName),
        reason: `Driver ${driverName} (${driverPlate}) accepted pool`,
        numbers: {
          routeKm: pool.routeKm,
          estFare: pool.estFare,
          avgSavingPct,
          driverRsPerKm: Number(
            (pool.estFare / Math.max(0.2, pool.routeKm)).toFixed(2)
          ),
        },
        isSimulated: Boolean(pool.isSimulated),
        createdAt: now,
      });

      return nextPool;
    });
  } catch (err) {
    const code = err instanceof Error ? err.message : "";
    if (code === "NOT_FOUND") {
      return apiError("Pool not found", "not_found", 404);
    }
    if (code === "CONFLICT") {
      return apiError(
        "This pool has already been accepted by another driver",
        "conflict",
        409
      );
    }
    throw err;
  }

  const station = getStationById(updatedPool.stationId);
  const stopsText = [...updatedPool.members]
    .sort((a, b) => a.dropOrder - b.dropOrder)
    .map((m) => m.destinationName)
    .join(", then ");
  const briefing = `Pool accepted at ${
    station?.name || updatedPool.stationId
  }: ${updatedPool.members.length} riders to ${stopsText}. Estimated fare ₹${
    updatedPool.estFare
  }.`;

  return NextResponse.json({
    ok: true,
    pool: updatedPool,
    briefing_text: briefing,
  });
}
