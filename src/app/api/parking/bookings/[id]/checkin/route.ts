import { NextResponse } from "next/server";
import { apiError, isErrorResponse, requireAuth } from "@/lib/auth";
import { getAdminDb } from "@/lib/firebase-admin";
import { checkinPhotoWithGemini } from "@/lib/gemini";
import { readPhotoFromStorage, validatePhotoPath } from "@/lib/storage";
import type { ParkingBooking } from "@/lib/types";

export const runtime = "nodejs";

export async function POST(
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

  let body: { photo_path?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return apiError("Invalid JSON body", "bad_request", 400);
  }

  const photoPath =
    typeof body.photo_path === "string" ? body.photo_path.trim() : "";
  if (!photoPath || !validatePhotoPath(photoPath)) {
    return apiError("Valid photo_path is required", "bad_request", 400);
  }

  let inspection: {
    plate_read: string;
    vehicle_type: string;
    colour: string;
    visible_damage: string[];
    summary: string;
  } = {
    plate_read: "",
    vehicle_type: booking.vehicleType,
    colour: "",
    visible_damage: [],
    summary: "Photo saved as check-in proof (AI inspection skipped).",
  };

  try {
    const img = await readPhotoFromStorage(photoPath);
    inspection = await checkinPhotoWithGemini({
      imageBase64: img.base64,
      mimeType: img.mimeType,
    });
  } catch {
    // Graceful fallback if storage download fails
  }

  await bRef.update({
    checkinPhotoPath: photoPath,
    plateRead: inspection.plate_read || null,
    checkinSummary: inspection.summary,
    visibleDamage: inspection.visible_damage || [],
    status: "checked_in",
  });

  return NextResponse.json({
    booking: {
      ...booking,
      checkinPhotoPath: photoPath,
      plateRead: inspection.plate_read || null,
      checkinSummary: inspection.summary,
      visibleDamage: inspection.visible_damage || [],
      status: "checked_in",
    },
    inspection,
  });
}
