import { NextResponse } from "next/server";
import { apiError, isErrorResponse, requireOperator } from "@/lib/auth";
import { DEFAULT_STATION_ID } from "@/lib/config";
import { getAdminDb } from "@/lib/firebase-admin";
import { parseTripWithGemini } from "@/lib/gemini";
import { runMatching } from "@/lib/matching-runner";
import { getStationById } from "@/lib/metro-stations";
import { resolveDestination } from "@/lib/places";
import { roadRoute } from "@/lib/road-route";
import { ensureSeedData } from "@/lib/seed";
import type { Language, TripRequest } from "@/lib/types";

export const runtime = "nodejs";

/** Appendix F — Demo scenario sentences (DEMO_SPAWN_SENTENCES) */
export const DEMO_SPAWN_SENTENCES: Array<{
  firstName: string;
  language: Language;
  text: string;
  onTrain: boolean;
  fallback: {
    destinationName: string;
    locality: string;
    lat: number;
    lng: number;
    luggage: "none" | "small" | "large";
  };
}> = [
  {
    firstName: "Aarav",
    language: "Marathi",
    text: "मला वाकडच्या दत्त मंदिराजवळ जायचं आहे",
    onTrain: false,
    fallback: {
      destinationName: "Datta Mandir, Wakad",
      locality: "Wakad",
      lat: 18.5962,
      lng: 73.7637,
      luggage: "none",
    },
  },
  {
    firstName: "Bhavna",
    language: "Hindi",
    text: "मुझे कस्पटे वस्ती जाना है, एक छोटा बैग है",
    onTrain: false,
    fallback: {
      destinationName: "Kaspate Vasti, Wakad",
      locality: "Wakad",
      lat: 18.59302,
      lng: 73.77287,
      luggage: "small",
    },
  },
  {
    firstName: "Chetan",
    language: "English",
    text: "Need an auto to Jagtap Dairy, I am still on the train",
    onTrain: true,
    fallback: {
      destinationName: "Jagtap Dairy, Pimple Saudagar",
      locality: "Pimple Saudagar",
      lat: 18.59448,
      lng: 73.78374,
      luggage: "none",
    },
  },
  {
    firstName: "Deepa",
    language: "English",
    text: "Drop me at Blue Ridge, Hinjewadi Phase 1",
    onTrain: false,
    fallback: {
      destinationName: "Blue Ridge Township",
      locality: "Hinjawadi Phase 1",
      lat: 18.57825,
      lng: 73.73746,
      luggage: "none",
    },
  },
];

export async function POST(req: Request) {
  const auth = await requireOperator(req);
  if (isErrorResponse(auth)) return auth;

  await ensureSeedData();

  let body: { station_id?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const stationId =
    typeof body.station_id === "string" && body.station_id.trim()
      ? body.station_id.trim()
      : DEFAULT_STATION_ID;
  const station = getStationById(stationId);
  if (!station) {
    return apiError(`Unknown station_id: ${stationId}`, "not_found", 404);
  }

  const now = Date.now();
  const db = getAdminDb();

  const parsedRiders = await Promise.all(
    DEMO_SPAWN_SENTENCES.map(async (item, idx) => {
      const parsed = await parseTripWithGemini({
        text: item.text,
        station,
        directionHint: "from_station",
        onTrain: item.onTrain,
        now,
      });

      let destinationName = item.fallback.destinationName;
      let locality = item.fallback.locality;
      let lat = item.fallback.lat;
      let lng = item.fallback.lng;
      let readyAt = item.onTrain ? now + 6 * 60_000 : now;
      let flexMinutes = 10;
      let luggage = item.fallback.luggage;
      let preferences: string[] = [];
      let language = item.language;
      let confirmationText = `Simulated request for ${destinationName}`;

      if (parsed) {
        destinationName = parsed.destination_name;
        locality = parsed.locality;
        lat = parsed.lat;
        lng = parsed.lng;
        readyAt = parsed.readyAtMs;
        flexMinutes = parsed.flex_minutes;
        luggage = parsed.luggage;
        preferences = parsed.preferences;
        language = parsed.language;
        confirmationText = parsed.confirmation_text;

        const pinned = resolveDestination(
          [destinationName, `${destinationName}, ${locality}`, item.fallback.destinationName],
          { lat, lng },
          station
        );
        if (pinned) {
          lat = pinned.lat;
          lng = pinned.lng;
        } else if (station.id === "wipro-circle") {
          // Ensure demo coordinates at Shivaji Chowk Hinjawadi stay accurate if gazetteer had no hit
          lat = item.fallback.lat;
          lng = item.fallback.lng;
        }
      }

      const rRoute = roadRoute([station, { lat, lng }]);
      const directKm = Number(Math.max(0.4, rRoute.km).toFixed(2));

      const reqDoc: Omit<TripRequest, "id"> = {
        riderId: `sim-demo-${now}-${idx}`,
        firstName: item.firstName,
        stationId: station.id,
        direction: "from_station",
        destinationName,
        locality,
        lat: Number(lat.toFixed(5)),
        lng: Number(lng.toFixed(5)),
        directKm,
        readyAt,
        flexMinutes,
        luggage,
        preferences,
        language,
        confirmationText,
        status: "waiting",
        poolId: null,
        rawInput: item.text,
        isSimulated: true,
        onTrain: item.onTrain,
        createdAt: now + idx,
      };
      return reqDoc;
    })
  );

  const batch = db.batch();
  const spawnedIds: string[] = [];
  for (const r of parsedRiders) {
    const ref = db.collection("tripRequests").doc();
    spawnedIds.push(ref.id);
    batch.set(ref, r);
  }
  await batch.commit();

  const matchResult = await runMatching(station.id);

  return NextResponse.json({
    ok: true,
    station_id: station.id,
    spawned_request_ids: spawnedIds,
    match: matchResult,
  });
}
