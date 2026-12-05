import { NextResponse } from "next/server";
import { apiError, isErrorResponse, requireAuth } from "@/lib/auth";
import { getAdminDb } from "@/lib/firebase-admin";
import { geohashFor } from "@/lib/geo";
import { googleMapsPlaceUrl } from "@/lib/maps-links";
import { getStationById } from "@/lib/metro-stations";
import { checkSpaceLocation, clampHourlyPrice } from "@/lib/parking";
import type { ParkingSpace } from "@/lib/types";

export const runtime = "nodejs";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(req);
  if (isErrorResponse(auth)) return auth;

  const { id } = await context.params;
  const db = getAdminDb();
  const docRef = db.collection("parkingSpaces").doc(id);
  const snap = await docRef.get();
  if (!snap.exists) {
    return apiError("Parking space not found", "not_found", 404);
  }

  const existing = { ...(snap.data() as ParkingSpace), id: snap.id };
  if (existing.ownerId !== auth.uid && !auth.isOperator) {
    return apiError("Only the owner can edit this parking space", "forbidden", 403);
  }

  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    return apiError("Invalid JSON body", "bad_request", 400);
  }

  const station = getStationById(existing.stationId);
  if (!station) {
    return apiError("Unknown station on space", "not_found", 404);
  }

  const lat = body.lat !== undefined ? Number(body.lat) : existing.lat;
  const lng = body.lng !== undefined ? Number(body.lng) : existing.lng;

  const locCheck = checkSpaceLocation(station, lat, lng);
  if (!locCheck.ok) {
    return apiError(
      locCheck.error || "Invalid parking location",
      "location_invalid",
      400,
      { distanceM: locCheck.distanceM }
    );
  }

  const updates: Partial<ParkingSpace> = {
    lat: Number(lat.toFixed(6)),
    lng: Number(lng.toFixed(6)),
    geohash: geohashFor(lat, lng),
  };

  if (typeof body.maps_url === "string" && body.maps_url.trim()) {
    updates.mapsUrl = body.maps_url.trim();
  } else if (body.lat !== undefined || body.lng !== undefined) {
    updates.mapsUrl = googleMapsPlaceUrl({ lat, lng });
  }

  if (typeof body.address === "string") updates.address = body.address.trim();
  if (typeof body.listingTitle === "string" || typeof body.listing_title === "string") {
    updates.listingTitle = String(body.listingTitle ?? body.listing_title).trim();
  }
  if (typeof body.listingText === "string" || typeof body.listing_text === "string") {
    updates.listingText = String(body.listingText ?? body.listing_text).trim();
  }
  if (typeof body.securityNotes === "string" || typeof body.security_notes === "string") {
    updates.securityNotes = String(body.securityNotes ?? body.security_notes).trim();
  }
  if (body.twoWheelerSlots !== undefined || body.two_wheeler_slots !== undefined) {
    updates.twoWheelerSlots = Math.max(
      0,
      Math.round(Number(body.twoWheelerSlots ?? body.two_wheeler_slots))
    );
  }
  if (body.carSlots !== undefined || body.car_slots !== undefined) {
    updates.carSlots = Math.max(
      0,
      Math.round(Number(body.carSlots ?? body.car_slots))
    );
  }
  if (body.covered !== undefined) updates.covered = Boolean(body.covered);
  if (body.gated !== undefined) updates.gated = Boolean(body.gated);

  if (body.price2wHr !== undefined || body.price_2w_hr !== undefined) {
    updates.price2wHr = clampHourlyPrice(
      "two_wheeler",
      Number(body.price2wHr ?? body.price_2w_hr)
    );
  }
  if (body.priceCarHr !== undefined || body.price_car_hr !== undefined) {
    updates.priceCarHr = clampHourlyPrice(
      "car",
      Number(body.priceCarHr ?? body.price_car_hr)
    );
  }

  if (body.published !== undefined) {
    updates.published = Boolean(body.published);
  }

  await docRef.update(updates);
  const updated = { ...existing, ...updates };

  return NextResponse.json({ space: updated, distance_m: locCheck.distanceM });
}
