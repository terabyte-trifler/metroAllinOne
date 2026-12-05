import { NextResponse } from "next/server";
import { apiError, isErrorResponse, requireAuth } from "@/lib/auth";
import { DEFAULT_STATION_ID } from "@/lib/config";
import { getAdminDb } from "@/lib/firebase-admin";
import { assessSpaceWithGemini } from "@/lib/gemini";
import { geohashFor } from "@/lib/geo";
import { googleMapsPlaceUrl } from "@/lib/maps-links";
import { getStationById } from "@/lib/metro-stations";
import { checkSpaceLocation, clampHourlyPrice } from "@/lib/parking";
import { ensureSeedData } from "@/lib/seed";
import { readPhotoFromStorage, validatePhotoPath } from "@/lib/storage";
import type { ParkingSpace } from "@/lib/types";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if (isErrorResponse(auth)) return auth;

  await ensureSeedData();

  let body: {
    station_id?: unknown;
    lat?: unknown;
    lng?: unknown;
    maps_url?: unknown;
    address?: unknown;
    permission_confirmed?: unknown;
    photo_path?: unknown;
    published?: unknown;
    manual?: {
      two_wheeler_slots?: number;
      car_slots?: number;
      covered?: boolean;
      gated?: boolean;
      security_notes?: string;
      listing_title?: string;
      listing_text?: string;
      price_2w_hr?: number;
      price_car_hr?: number;
    };
  } = {};

  try {
    body = await req.json();
  } catch {
    return apiError("Invalid JSON body", "bad_request", 400);
  }

  if (body.permission_confirmed !== true) {
    return apiError(
      "You must confirm you have permission to rent this space (society / landlord approved).",
      "bad_request",
      400
    );
  }

  const stationId =
    typeof body.station_id === "string" && body.station_id.trim()
      ? body.station_id.trim()
      : DEFAULT_STATION_ID;
  const station = getStationById(stationId);
  if (!station) {
    return apiError(`Unknown station_id: ${stationId}`, "not_found", 404);
  }

  const lat = Number(body.lat);
  const lng = Number(body.lng);
  const locCheck = checkSpaceLocation(station, lat, lng);
  if (!locCheck.ok) {
    return apiError(
      locCheck.error || "Invalid parking location",
      "location_invalid",
      400,
      { distanceM: locCheck.distanceM }
    );
  }

  let twoWheelerSlots = 2;
  let carSlots = 0;
  let covered = false;
  let gated = false;
  let securityNotes = "";
  let concerns: string[] = [];
  let listingTitle = `Private Parking near ${station.name}`;
  let listingText = `Convenient parking ${locCheck.distanceM} m from ${station.name} Metro.`;
  let price2wHr = 8;
  let priceCarHr = 25;
  let photoPath: string | null = null;

  const rawPhotoPath =
    typeof body.photo_path === "string" ? body.photo_path.trim() : "";

  if (rawPhotoPath) {
    if (!validatePhotoPath(rawPhotoPath)) {
      return apiError("Invalid photo_path", "bad_request", 400);
    }
    photoPath = rawPhotoPath;
    try {
      const img = await readPhotoFromStorage(photoPath);
      const assessed = await assessSpaceWithGemini({
        imageBase64: img.base64,
        mimeType: img.mimeType,
        stationName: station.name,
      });
      if (!assessed && !body.manual) {
        return apiError(
          "Gemini could not assess the space photo right now. Complete the manual form below.",
          "ai_fallback",
          502
        );
      }
      if (assessed) {
        twoWheelerSlots = Math.max(0, Math.round(assessed.two_wheeler_slots));
        carSlots = Math.max(0, Math.round(assessed.car_slots));
        covered = Boolean(assessed.covered);
        gated = Boolean(assessed.gated);
        securityNotes = assessed.security_notes || "";
        concerns = Array.isArray(assessed.concerns) ? assessed.concerns : [];
        listingTitle = assessed.listing_title?.trim() || listingTitle;
        listingText = assessed.listing_text?.trim() || listingText;
        price2wHr = assessed.price_2w_hr;
        priceCarHr = assessed.price_car_hr;
      }
    } catch (err) {
      if (!body.manual) {
        return apiError(
          err instanceof Error ? err.message : "Failed to read space photo",
          "storage_error",
          500
        );
      }
    }
  } else if (body.manual) {
    twoWheelerSlots = Math.max(
      0,
      Math.round(Number(body.manual.two_wheeler_slots ?? 2))
    );
    carSlots = Math.max(0, Math.round(Number(body.manual.car_slots ?? 0)));
    covered = Boolean(body.manual.covered);
    gated = Boolean(body.manual.gated);
    securityNotes = (body.manual.security_notes || "").trim();
    listingTitle = body.manual.listing_title?.trim() || listingTitle;
    listingText = body.manual.listing_text?.trim() || listingText;
    price2wHr = Number(body.manual.price_2w_hr ?? 8);
    priceCarHr = Number(body.manual.price_car_hr ?? 25);
  } else {
    return apiError("Provide photo_path or manual space details", "bad_request", 400);
  }

  if (twoWheelerSlots + carSlots <= 0) {
    twoWheelerSlots = 1;
  }

  const clamped2w = clampHourlyPrice("two_wheeler", price2wHr);
  const clampedCar = clampHourlyPrice("car", priceCarHr);
  const address =
    typeof body.address === "string" && body.address.trim()
      ? body.address.trim()
      : `${locCheck.distanceM} m from ${station.name} Metro`;
  const mapsUrl =
    typeof body.maps_url === "string" && body.maps_url.trim()
      ? body.maps_url.trim()
      : googleMapsPlaceUrl({ lat, lng });

  const now = Date.now();
  const spaceDoc: Omit<ParkingSpace, "id"> = {
    ownerId: auth.uid,
    stationId: station.id,
    lat: Number(lat.toFixed(6)),
    lng: Number(lng.toFixed(6)),
    geohash: geohashFor(lat, lng),
    address,
    twoWheelerSlots,
    carSlots,
    covered,
    gated,
    securityNotes,
    concerns,
    listingTitle,
    listingText,
    price2wHr: clamped2w,
    priceCarHr: clampedCar,
    photoPath,
    mapsUrl,
    kind: "driveway",
    permissionConfirmed: true,
    published: Boolean(body.published),
    isSimulated: false,
    createdAt: now,
  };

  const db = getAdminDb();
  const created = await db.collection("parkingSpaces").add(spaceDoc);

  return NextResponse.json({
    space: { ...spaceDoc, id: created.id },
    distance_m: locCheck.distanceM,
  });
}
