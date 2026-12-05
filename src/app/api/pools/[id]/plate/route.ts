import { NextResponse } from "next/server";
import { apiError, isErrorResponse, requireAuth } from "@/lib/auth";
import { getAdminDb } from "@/lib/firebase-admin";
import { normalizePlate, verifyPlateWithGemini } from "@/lib/gemini";
import { readPhotoFromStorage, validatePhotoPath } from "@/lib/storage";
import type { Pool } from "@/lib/types";

export const runtime = "nodejs";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(req);
  if (isErrorResponse(auth)) return auth;

  const { id } = await context.params;
  const db = getAdminDb();
  const poolRef = db.collection("pools").doc(id);
  const poolSnap = await poolRef.get();

  if (!poolSnap.exists) {
    return apiError("Pool not found", "not_found", 404);
  }

  const pool = { ...(poolSnap.data() as Pool), id: poolSnap.id };
  const isMember =
    auth.isOperator ||
    pool.driverId === auth.uid ||
    (Array.isArray(pool.riderIds) && pool.riderIds.includes(auth.uid));

  if (!isMember) {
    return apiError("Only pool members or driver can verify plate", "forbidden", 403);
  }

  const expectedPlate = pool.driverPlate || "MH12AB1234";

  let body: { photo_path?: unknown; manual_plate?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return apiError("Invalid JSON body", "bad_request", 400);
  }

  const manualPlate =
    typeof body.manual_plate === "string" ? body.manual_plate.trim() : "";
  const photoPath =
    typeof body.photo_path === "string" ? body.photo_path.trim() : "";

  if (manualPlate) {
    const normEntered = normalizePlate(manualPlate);
    const normExpected = normalizePlate(expectedPlate);
    const matches = normEntered.length >= 4 && normEntered === normExpected;
    await poolRef.update({
      plateVerified: matches,
      status: matches && pool.status === "booked" ? "in_trip" : pool.status,
      updatedAt: Date.now(),
    });
    return NextResponse.json({
      plate_read: normEntered,
      expected_plate: normExpected,
      matches,
      confidence: 1,
      message: matches
        ? `Plate ${normEntered} matches assigned auto.`
        : `Entered ${normEntered} does not match assigned auto ${normExpected}.`,
    });
  }

  if (!photoPath || !validatePhotoPath(photoPath)) {
    return apiError("Provide photo_path or manual_plate", "bad_request", 400);
  }

  let img: { base64: string; mimeType: string };
  try {
    img = await readPhotoFromStorage(photoPath);
  } catch (err) {
    return apiError(
      err instanceof Error ? err.message : "Failed to read plate photo",
      "storage_error",
      500
    );
  }

  const result = await verifyPlateWithGemini({
    imageBase64: img.base64,
    mimeType: img.mimeType,
    expectedPlate,
  });

  if (!result) {
    return apiError(
      "Could not read the number plate automatically. Type the plate below.",
      "ai_fallback",
      502
    );
  }

  await poolRef.update({
    platePhotoPath: photoPath,
    plateVerified: result.matches,
    status: result.matches && pool.status === "booked" ? "in_trip" : pool.status,
    updatedAt: Date.now(),
  });

  return NextResponse.json({
    ...result,
    expected_plate: normalizePlate(expectedPlate),
  });
}
