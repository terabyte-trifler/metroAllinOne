import { NextResponse } from "next/server";
import { apiError, isErrorResponse, requireOperator } from "@/lib/auth";
import { DEFAULT_STATION_ID } from "@/lib/config";
import { getAdminDb } from "@/lib/firebase-admin";
import { istDateParts, istHour } from "@/lib/geo";
import { getStationById } from "@/lib/metro-stations";
import { ensureSeedData } from "@/lib/seed";
import type {
  CrowdSnapshot,
  DemandLevel,
  ParkingBooking,
  ParkingSpace,
  Pool,
} from "@/lib/types";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const auth = await requireOperator(req);
  if (isErrorResponse(auth)) return auth;

  await ensureSeedData();

  const { searchParams } = new URL(req.url);
  const stationId = searchParams.get("station_id")?.trim() || DEFAULT_STATION_ID;
  if (!getStationById(stationId)) {
    return apiError(`Unknown station_id: ${stationId}`, "not_found", 404);
  }

  const now = Date.now();
  const parts = istDateParts(now);
  const istMidnightMs =
    Date.UTC(parts.year, parts.month - 1, parts.day, 0, 0, 0) - 5.5 * 3_600_000;
  const hourNow = istHour(now);

  const db = getAdminDb();

  const [waitingSnap, poolsSnap, crowdSnap, driversSnap, spacesSnap] =
    await Promise.all([
      db
        .collection("tripRequests")
        .where("stationId", "==", stationId)
        .where("status", "==", "waiting")
        .get(),
      db
        .collection("pools")
        .where("stationId", "==", stationId)
        .orderBy("createdAt", "desc")
        .limit(150)
        .get(),
      db
        .collection("crowdSnapshots")
        .where("stationId", "==", stationId)
        .orderBy("createdAt", "desc")
        .limit(1)
        .get()
        .catch(() => null),
      db
        .collection("drivers")
        .where("stationId", "==", stationId)
        .get()
        .catch(() => null),
      db
        .collection("parkingSpaces")
        .where("stationId", "==", stationId)
        .get()
        .catch(() => null),
    ]);

  const waitingCount = waitingSnap.size;
  const latestCrowd =
    crowdSnap && !crowdSnap.empty
      ? (crowdSnap.docs[0]!.data() as CrowdSnapshot)
      : null;

  let demandLevel: DemandLevel =
    waitingCount >= 6 ? "high" : waitingCount >= 2 ? "medium" : "low";
  let autosAvailable = driversSnap
    ? driversSnap.docs.filter((d) => d.data().available !== false).length
    : 0;

  if (latestCrowd && now - latestCrowd.createdAt < 15 * 60_000) {
    demandLevel = latestCrowd.demandLevel;
    autosAvailable = latestCrowd.autosPresent;
  }

  let openPools = 0;
  let poolsToday = 0;
  let rupeesSaved = 0;
  let soloAutosAvoided = 0;

  for (const doc of poolsSnap.docs) {
    const p = doc.data() as Pool;
    if (p.status === "open" || p.status === "booked") {
      openPools += 1;
    }
    if (
      p.createdAt >= istMidnightMs &&
      p.status !== "cancelled"
    ) {
      poolsToday += 1;
      if (
        p.status === "booked" ||
        p.status === "in_trip" ||
        p.status === "completed"
      ) {
        soloAutosAvoided += Math.max(0, (p.members?.length || 1) - 1);
        for (const m of p.members || []) {
          rupeesSaved += Math.max(0, (m.soloFare || 0) - (m.share || 0));
        }
      }
    }
  }

  // Nearby parking occupancy %
  let totalCap = 0;
  let estTaken = 0;
  const publishedSpaces: ParkingSpace[] = spacesSnap
    ? spacesSnap.docs
        .map((d) => ({ ...(d.data() as ParkingSpace), id: d.id }))
        .filter((s) => s.published)
    : [];

  if (publishedSpaces.length > 0) {
    const spaceBookings = await Promise.all(
      publishedSpaces.map((sp) =>
        db
          .collection("parkingBookings")
          .where("spaceId", "==", sp.id)
          .get()
          .catch(() => null)
      )
    );
    publishedSpaces.forEach((sp, i) => {
      const cap = (sp.twoWheelerSlots || 0) + (sp.carSlots || 0);
      totalCap += cap;
      const bSnap = spaceBookings[i];
      let activeBooked = 0;
      if (bSnap) {
        for (const bDoc of bSnap.docs) {
          const b = bDoc.data() as ParkingBooking;
          if (
            b.status !== "cancelled" &&
            b.startsAt <= now &&
            b.endsAt > now
          ) {
            activeBooked += 1;
          }
        }
      }
      const usual =
        Array.isArray(sp.usualOccupancy) && sp.usualOccupancy.length === 24
          ? sp.usualOccupancy[hourNow] ?? 0.5
          : 0.45;
      estTaken += Math.max(activeBooked, Math.round(cap * usual));
    });
  }

  const parkingOccupancyPct =
    totalCap > 0 ? Math.min(100, Math.round((estTaken / totalCap) * 100)) : 0;

  return NextResponse.json({
    lamps: {
      demandLevel,
      autosAvailable,
      openPools,
      parkingOccupancyPct,
    },
    counters: {
      poolsToday,
      rupeesSaved: Math.round(rupeesSaved),
      soloAutosAvoided,
      waitingCount,
    },
  });
}
