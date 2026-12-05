import { NextResponse } from "next/server";
import { jsonResponse } from "@/lib/http";
import { apiError, isErrorResponse, requireAuth } from "@/lib/auth";
import { DEFAULT_STATION_ID } from "@/lib/config";
import { getAdminDb } from "@/lib/firebase-admin";
import {
  normalizeLanguage,
  parseParkingQueryWithGemini,
  recommendParkingWithGemini,
} from "@/lib/gemini";
import { istDateParts } from "@/lib/geo";
import { getStationById, OPEN_STATIONS } from "@/lib/metro-stations";
import { norm } from "@/lib/places";
import { rankParkingSpaces } from "@/lib/parking";
import { computeStationDemand } from "@/lib/parking-availability";
import { ensureSeedData } from "@/lib/seed";
import type {
  Language,
  ParkingBooking,
  ParkingReport,
  ParkingSpace,
  VehicleType,
} from "@/lib/types";

export const runtime = "nodejs";

function hmToEpochToday(hm: string | undefined, fallbackMs: number, now: number): number {
  if (!hm) return fallbackMs;
  const m = /^(\d{1,2}):(\d{2})$/.exec(hm.trim());
  if (!m) return fallbackMs;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return fallbackMs;
  const parts = istDateParts(now);
  const midnight =
    Date.UTC(parts.year, parts.month - 1, parts.day, 0, 0, 0) - 5.5 * 3_600_000;
  let ts = midnight + (h * 60 + min) * 60_000;
  if (ts < now - 6 * 3_600_000) ts += 24 * 3_600_000;
  return ts;
}

export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if (isErrorResponse(auth)) return auth;

  await ensureSeedData();

  let body: {
    station_id?: unknown;
    text?: unknown;
    audio?: { mimeType?: string; data?: string };
    manual_form?: boolean;
    vehicle_type?: unknown;
    from_time?: unknown;
    to_time?: unknown;
    needs_covered?: unknown;
    language?: unknown;
    /** true → return ranked results at once; client fetches the Gemini pick from /api/parking/recommend */
    defer_recommendation?: unknown;
  } = {};

  try {
    body = await req.json();
  } catch {
    return apiError("Invalid JSON body", "bad_request", 400);
  }

  const now = Date.now();
  let stationId =
    typeof body.station_id === "string" && body.station_id.trim()
      ? body.station_id.trim()
      : DEFAULT_STATION_ID;
  let station = getStationById(stationId) || OPEN_STATIONS[0]!;

  let vehicle: VehicleType =
    body.vehicle_type === "car" ? "car" : "two_wheeler";
  let fromTimeStr =
    typeof body.from_time === "string" ? body.from_time : "";
  let toTimeStr = typeof body.to_time === "string" ? body.to_time : "";
  let needsCovered = Boolean(body.needs_covered);
  let language: Language = normalizeLanguage(
    typeof body.language === "string" ? body.language : "English"
  );
  const rawText = typeof body.text === "string" ? body.text.trim() : "";

  if ((rawText || body.audio?.data) && !body.manual_form) {
    const parsed = await parseParkingQueryWithGemini({
      text: rawText || undefined,
      audio: body.audio?.data
        ? {
            mimeType: body.audio.mimeType || "audio/wav",
            data: body.audio.data,
          }
        : undefined,
      stationName: station.name,
    });

    if (parsed) {
      vehicle = parsed.vehicle;
      if (parsed.from) fromTimeStr = parsed.from;
      if (parsed.to) toTimeStr = parsed.to;
      needsCovered = Boolean(parsed.needs_covered) || needsCovered;
      language = parsed.language;

      // Match mentioned station if user named a different open station
      if (parsed.station) {
        const pNorm = norm(parsed.station);
        const matchedSt = OPEN_STATIONS.find(
          (st) =>
            norm(st.name) === pNorm ||
            st.aliases?.some((a) => norm(a) === pNorm)
        );
        if (matchedSt) {
          station = matchedSt;
          stationId = matchedSt.id;
        }
      }
    }
  }

  const startsAt = hmToEpochToday(fromTimeStr, now, now);
  // The end time is on the start's day (start may have rolled to tomorrow).
  // An end before the start within 12 h reads as PM ("8 to 7" = 08:00–19:00);
  // otherwise it runs past midnight (21:00 to 01:00).
  let endsAt = startsAt + 4 * 3_600_000;
  const endMatch = /^(\d{1,2}):(\d{2})$/.exec((toTimeStr || "").trim());
  if (endMatch && Number(endMatch[1]) <= 23 && Number(endMatch[2]) <= 59) {
    const startDayMidnight = startsAt - ((startsAt + 5.5 * 3_600_000) % 86_400_000);
    endsAt = startDayMidnight + (Number(endMatch[1]) * 60 + Number(endMatch[2])) * 60_000;
    if (endsAt <= startsAt) {
      endsAt += endsAt + 12 * 3_600_000 > startsAt ? 12 * 3_600_000 : 24 * 3_600_000;
    }
  }

  const db = getAdminDb();
  const [spacesSnap, reportsSnap] = await Promise.all([
    db.collection("parkingSpaces").where("stationId", "==", station.id).get(),
    db.collection("parkingReports").where("stationId", "==", station.id).get(),
  ]);

  const spaces: ParkingSpace[] = spacesSnap.docs.map((d) => ({
    ...(d.data() as ParkingSpace),
    id: d.id,
  }));
  const reports: ParkingReport[] = reportsSnap.docs
    .map((d) => ({ ...(d.data() as ParkingReport), id: d.id }))
    .filter((r) => now - r.createdAt <= 180 * 60_000);

  // Fetch bookings per space
  const bookingSnaps = await Promise.all(
    spaces.map((sp) =>
      db.collection("parkingBookings").where("spaceId", "==", sp.id).get()
    )
  );
  const bookings: ParkingBooking[] = [];
  for (const bSnap of bookingSnaps) {
    for (const doc of bSnap.docs) {
      bookings.push({ ...(doc.data() as ParkingBooking), id: doc.id });
    }
  }

  const ranked = rankParkingSpaces({
    station,
    spaces,
    bookings,
    reports,
    vehicle,
    startsAt,
    endsAt,
    needsCovered,
    limit: 5,
    now,
  });

  const recommendationInput =
    ranked.length > 0
      ? ({
          request: rawText || undefined,
          stationName: station.name,
          vehicle,
          language,
          options: ranked.map((r) => ({
            id: r.space.id,
            title: r.space.listingTitle,
            walk_m: r.walkM,
            rate_per_hr: r.ratePerHr,
            likely_free: r.availability.likelyFree,
            total_slots: r.availability.totalSlots,
            status: r.availability.status,
            confidence: r.availability.confidence,
            basis: r.availability.basis,
            covered: r.space.covered,
            gated: r.space.gated,
            official_lot: r.space.kind === "operator",
          })),
        })
      : null;
  const deferRecommendation = body.defer_recommendation === true;
  const recommendation =
    recommendationInput && !deferRecommendation
      ? await recommendParkingWithGemini(recommendationInput)
      : null;

  const demand = computeStationDemand(spaces, now);

  return jsonResponse(req, {
    station_id: station.id,
    station_name: station.name,
    vehicle,
    starts_at: startsAt,
    ends_at: endsAt,
    needs_covered: needsCovered,
    language,
    results: ranked,
    recommendation,
    ...(deferRecommendation ? { recommendation_input: recommendationInput } : {}),
    demand,
  });
}
