import { NextResponse } from "next/server";
import { apiError, isErrorResponse, requireAuth } from "@/lib/auth";
import { CONFIG, DEFAULT_STATION_ID } from "@/lib/config";
import { getAdminDb } from "@/lib/firebase-admin";
import {
  locateWithMapsGemini,
  normalizeLanguage,
  parseTripWithGemini,
} from "@/lib/gemini";
import { haversineKm, istHm } from "@/lib/geo";
import { addCoRiders, runMatchingRetryingLock } from "@/lib/co-riders";
import { getStationById, PRESET_DESTINATIONS } from "@/lib/metro-stations";
import { resolveDestination } from "@/lib/places";
import { roadRoute } from "@/lib/road-route";
import { ensureSeedData } from "@/lib/seed";
import type { Language, TripDirection, TripRequest } from "@/lib/types";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if (isErrorResponse(auth)) return auth;

  await ensureSeedData();

  let body: {
    station_id?: unknown;
    text?: unknown;
    audio?: { mimeType?: string; data?: string };
    manual_destination?: {
      name?: string;
      locality?: string;
      lat?: number;
      lng?: number;
    };
    direction?: unknown;
    on_train?: unknown;
    women_only?: unknown;
    first_name?: unknown;
    language?: unknown;
  } = {};

  try {
    body = await req.json();
  } catch {
    return apiError("Invalid JSON body", "bad_request", 400);
  }

  const stationId =
    typeof body.station_id === "string" && body.station_id.trim()
      ? body.station_id.trim()
      : DEFAULT_STATION_ID;
  const station = getStationById(stationId);
  if (!station) {
    return apiError(`Unknown station_id: ${stationId}`, "not_found", 404);
  }

  const directionHint: TripDirection =
    body.direction === "to_station" ? "to_station" : "from_station";
  const onTrain = Boolean(body.on_train);
  const womenOnly = Boolean(body.women_only);
  const firstName =
    typeof body.first_name === "string" && body.first_name.trim()
      ? body.first_name.trim().slice(0, 40)
      : "Commuter";

  const now = Date.now();

  let destinationName = "";
  let locality = "";
  let lat = station.lat;
  let lng = station.lng;
  let direction: TripDirection = directionHint;
  let readyAtMs = onTrain ? now + 6 * 60_000 : now;
  let flexMinutes = 10;
  let luggage: "none" | "small" | "large" = "none";
  let preferences: string[] = womenOnly ? ["women-only"] : [];
  let language: Language = normalizeLanguage(
    typeof body.language === "string" ? body.language : "English"
  );
  let confirmationText = "";
  let rawInput = "";

  if (
    body.manual_destination &&
    typeof body.manual_destination.name === "string" &&
    typeof body.manual_destination.lat === "number" &&
    typeof body.manual_destination.lng === "number"
  ) {
    destinationName = body.manual_destination.name.trim();
    locality = (body.manual_destination.locality || "").trim();
    lat = body.manual_destination.lat;
    lng = body.manual_destination.lng;
    rawInput = destinationName;
    confirmationText =
      language === "Marathi"
        ? `${destinationName} साठी शेअर ऑटो शोधत आहोत.`
        : language === "Hindi"
          ? `${destinationName} के लिए शेयर ऑटो खोज रहे हैं।`
          : `Looking for a shared auto for ${destinationName}.`;
  } else {
    const text = typeof body.text === "string" ? body.text.trim() : "";
    const hasAudio = Boolean(body.audio?.data);
    if (!text && !hasAudio) {
      return apiError(
        "Provide text, audio, or manual_destination",
        "bad_request",
        400
      );
    }
    rawInput = text || "[Voice message]";

    const parsed = await parseTripWithGemini({
      text: text || undefined,
      audio: hasAudio
        ? {
            mimeType: body.audio?.mimeType || "audio/wav",
            data: body.audio!.data!,
          }
        : undefined,
      station,
      directionHint,
      onTrain,
      womenOnly,
      now,
    });

    if (!parsed) {
      return apiError(
        "Gemini could not parse the trip right now. Choose a destination preset below.",
        "ai_fallback",
        502,
        { presets: PRESET_DESTINATIONS }
      );
    }

    destinationName = parsed.destination_name;
    locality = parsed.locality;
    lat = parsed.lat;
    lng = parsed.lng;
    direction = parsed.direction;
    readyAtMs = parsed.readyAtMs;
    flexMinutes = parsed.flex_minutes;
    luggage = parsed.luggage;
    preferences = parsed.preferences;
    language = parsed.language;
    confirmationText = parsed.confirmation_text;

    // FR-P3: Re-pin destination to nearest matching place in local gazetteer
    // Most specific first, so "Dutt Mandir, Wakad" beats a same-named temple elsewhere.
    const candidateNames = [
      locality ? `${destinationName}, ${locality}` : "",
      destinationName,
      locality,
    ].filter(Boolean);

    // Gemini's coordinates can drift to a same-named place across the city. When the
    // locality it named (e.g. "Wakad") is in our gazetteer and the guess is > 3 km
    // from it, search around the locality instead.
    let guess = { lat, lng };
    const localityHit = locality ? resolveDestination([locality], null, station) : null;
    if (localityHit && haversineKm(guess, localityHit) > 3) {
      guess = { lat: localityHit.lat, lng: localityHit.lng };
    }

    const pinned = resolveDestination(candidateNames, guess, station);
    if (pinned) {
      lat = pinned.lat;
      lng = pinned.lng;
    }

    // FR-P14: Optional Grounding with Google Maps refinement
    const grounded = await locateWithMapsGemini({
      destination: locality ? `${destinationName}, ${locality}` : destinationName,
      station,
    });
    if (grounded) {
      lat = grounded.lat;
      lng = grounded.lng;
    }
  }

  // Compute directKm by road (min 0.4 km per §3.4A)
  const routePts =
    direction === "from_station"
      ? [station, { lat, lng }]
      : [{ lat, lng }, station];
  const directRoute = roadRoute(routePts);
  const directKm = Number(Math.max(0.4, directRoute.km).toFixed(2));

  const db = getAdminDb();

  // Duplicate suppression (§3.4A & §6.6): waiting request by same rider in last 2 min is updated
  const existingWaiting = await db
    .collection("tripRequests")
    .where("stationId", "==", station.id)
    .where("status", "==", "waiting")
    .orderBy("readyAt", "asc")
    .get();

  let requestId: string | null = null;
  for (const doc of existingWaiting.docs) {
    const data = doc.data() as TripRequest;
    if (
      data.riderId === auth.uid &&
      !data.isSimulated &&
      now - data.createdAt <= CONFIG.DUPLICATE_WINDOW_MS
    ) {
      requestId = doc.id;
      break;
    }
  }

  const tripDoc: Omit<TripRequest, "id"> = {
    riderId: auth.uid,
    firstName,
    stationId: station.id,
    direction,
    destinationName,
    locality,
    lat: Number(lat.toFixed(5)),
    lng: Number(lng.toFixed(5)),
    directKm,
    readyAt: readyAtMs,
    flexMinutes,
    luggage,
    preferences,
    language,
    confirmationText,
    status: "waiting",
    poolId: null,
    rawInput,
    isSimulated: false,
    onTrain,
    createdAt: now,
  };

  if (requestId) {
    await db.collection("tripRequests").doc(requestId).set(tripDoc, { merge: true });
  } else {
    const created = await db.collection("tripRequests").add(tripDoc);
    requestId = created.id;

  }

  await runMatchingRetryingLock(station.id, true);

  // Demo co-riders on every route (opt out with DEMO_CO_RIDERS=false): if the matcher
  // found nobody heading this way, add simulated co-riders until a pool forms.
  if (process.env.DEMO_CO_RIDERS !== "false") {
    const afterMatch = await db.collection("tripRequests").doc(requestId).get();
    const current = afterMatch.data() as TripRequest | undefined;
    if (current && current.status === "waiting" && !current.poolId) {
      await addCoRiders(station, { ...current, id: requestId }, now);
    }
  }

  // Re-read request after immediate matching tick
  const freshSnap = await db.collection("tripRequests").doc(requestId).get();
  const freshData = (freshSnap.data() as TripRequest | undefined) || {
    ...tripDoc,
    id: requestId,
  };

  return NextResponse.json({
    request_id: requestId,
    status: freshData.status,
    pool_id: freshData.poolId ?? null,
    trip: {
      destination_name: destinationName,
      locality,
      lat: tripDoc.lat,
      lng: tripDoc.lng,
      direction,
      direct_km: directKm,
      ready_at: istHm(readyAtMs),
      flex_minutes: flexMinutes,
      luggage,
      preferences,
      language,
    },
    confirmation_text: confirmationText,
  });
}
