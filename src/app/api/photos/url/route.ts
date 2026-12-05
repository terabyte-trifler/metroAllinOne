import { NextResponse } from "next/server";
import { apiError, isErrorResponse, requireAuth } from "@/lib/auth";
import { getAdminDb } from "@/lib/firebase-admin";
import { createSignedPhotoUrl, validatePhotoPath } from "@/lib/storage";
import type { ParkingBooking, ParkingSpace, Pool } from "@/lib/types";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if (isErrorResponse(auth)) return auth;

  let body: { path?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return apiError("Invalid JSON body", "bad_request", 400);
  }

  const rawPath = typeof body.path === "string" ? body.path.trim() : "";
  const parsed = validatePhotoPath(rawPath);
  if (!parsed) {
    return apiError("Invalid photo path", "bad_request", 400);
  }

  const normalizedPath = `${parsed.folder}/${parsed.uid}/${parsed.fileName}`;
  let allowed = auth.isOperator || parsed.uid === auth.uid;

  if (!allowed) {
    const db = getAdminDb();
    if (parsed.folder === "plates" || parsed.folder === "meters") {
      const field =
        parsed.folder === "plates" ? "platePhotoPath" : "meterPhotoPath";
      const poolSnap = await db
        .collection("pools")
        .where(field, "==", normalizedPath)
        .limit(5)
        .get();
      for (const doc of poolSnap.docs) {
        const pool = doc.data() as Partial<Pool>;
        if (
          pool.driverId === auth.uid ||
          (Array.isArray(pool.riderIds) && pool.riderIds.includes(auth.uid))
        ) {
          allowed = true;
          break;
        }
      }
    } else if (parsed.folder === "spaces") {
      const spSnap = await db
        .collection("parkingSpaces")
        .where("photoPath", "==", normalizedPath)
        .limit(5)
        .get();
      for (const doc of spSnap.docs) {
        const sp = doc.data() as Partial<ParkingSpace>;
        if (sp.published === true || sp.ownerId === auth.uid) {
          allowed = true;
          break;
        }
      }
    } else if (parsed.folder === "checkins") {
      const bkSnap = await db
        .collection("parkingBookings")
        .where("checkinPhotoPath", "==", normalizedPath)
        .limit(5)
        .get();
      for (const doc of bkSnap.docs) {
        const bk = doc.data() as Partial<ParkingBooking>;
        if (bk.userId === auth.uid) {
          allowed = true;
          break;
        }
        if (bk.spaceId) {
          const spDoc = await db.collection("parkingSpaces").doc(bk.spaceId).get();
          if (spDoc.exists && spDoc.data()?.ownerId === auth.uid) {
            allowed = true;
            break;
          }
        }
      }
    }
  }

  if (!allowed) {
    return apiError("Forbidden photo access", "forbidden", 403);
  }

  try {
    const url = await createSignedPhotoUrl(normalizedPath);
    return NextResponse.json({ url });
  } catch (err) {
    return apiError(
      err instanceof Error ? err.message : "Could not generate photo URL",
      "storage_error",
      500
    );
  }
}
