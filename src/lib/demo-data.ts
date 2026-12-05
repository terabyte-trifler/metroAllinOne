import { CONFIG } from "./config";
import { getAdminDb } from "./firebase-admin";
import { bearingDeg, destinationPoint, geohashFor } from "./geo";
import { runMatching } from "./matching-runner";
import { OPEN_STATIONS } from "./metro-stations";
import { landmarksNear } from "./places";
import { roadRoute } from "./road-route";
import { ensureSeedData } from "./seed";
import type {
  Language,
  ParkingBooking,
  ParkingKind,
  ParkingReport,
  ParkingSpace,
  Pool,
  Station,
  TripRequest,
} from "./types";

const BUSY_STATIONS = new Set([
  "district-court",
  "pune-railway-station",
  "shivajinagar",
  "swargate",
  "pcmc",
  "wipro-circle",
  "hinjawadi-phase-1",
  "kalyani-nagar",
  "ruby-hall-clinic",
  "deccan-gymkhana",
  "pmc",
  "nashik-phata",
]);

const BASE_USAGE: Record<ParkingKind, number[]> = {
  operator: [
    0.08, 0.06, 0.05, 0.05, 0.06, 0.12, 0.3, 0.55, 0.78, 0.9, 0.93, 0.92,
    0.88, 0.86, 0.85, 0.84, 0.8, 0.72, 0.55, 0.38, 0.26, 0.18, 0.12, 0.1,
  ],
  driveway: [
    0.35, 0.35, 0.35, 0.35, 0.35, 0.36, 0.42, 0.58, 0.72, 0.8, 0.82, 0.8,
    0.76, 0.74, 0.73, 0.72, 0.7, 0.66, 0.55, 0.45, 0.4, 0.38, 0.36, 0.35,
  ],
  society: [
    0.2, 0.2, 0.2, 0.2, 0.2, 0.22, 0.3, 0.45, 0.6, 0.68, 0.7, 0.68, 0.64,
    0.62, 0.6, 0.6, 0.58, 0.52, 0.42, 0.32, 0.26, 0.24, 0.22, 0.2,
  ],
};

const FIRST_NAMES = [
  "Aarav",
  "Bhavna",
  "Chetan",
  "Deepa",
  "Omkar",
  "Sneha",
  "Pratik",
  "Tanvi",
  "Nikhil",
  "Gauri",
  "Siddharth",
  "Rutuja",
];

function deterministicNoise(seed: number): number {
  const x = Math.sin(seed * 12.9898) * 43758.5453;
  return (x - Math.floor(x)) * 0.08 - 0.04; // [-0.04, +0.04]
}

function buildUsualOccupancy(
  stationId: string,
  kind: ParkingKind,
  slotIdx: number
): number[] {
  const base = BASE_USAGE[kind];
  const isBusy = BUSY_STATIONS.has(stationId);
  return base.map((val, h) => {
    const isDaytime = h >= 7 && h <= 19;
    const shift = isDaytime ? (isBusy ? 0.08 : -0.06) : 0;
    const noise = deterministicNoise(stationId.length * 97 + slotIdx * 31 + h);
    return Number(Math.max(0.02, Math.min(0.99, val + shift + noise)).toFixed(2));
  });
}

function buildStationRiders(
  station: Station,
  stIdx: number,
  now: number
): Array<Omit<TripRequest, "id">> {
  const landmarks = landmarksNear(station, 1.3, 5.2, 1.5);
  // Three well-separated sector headings (e.g. 30°, 120°, 210°) + 2 loner headings (280°, 335°)
  const baseAngle = (stIdx * 23) % 360;
  const groupAngles = [
    (baseAngle + 25) % 360,
    (baseAngle + 115) % 360,
    (baseAngle + 205) % 360,
  ];
  const lonerAngles = [(baseAngle + 275) % 360, (baseAngle + 325) % 360];

  // For Vanaz, ensure group 0 heads toward Deccan (~75°) per FR-D4
  if (station.id === "vanaz") {
    groupAngles[0] = 74;
  }

  const pickDest = (targetAngle: number, distM: number, labelFallback: string) => {
    for (const lm of landmarks) {
      const b = bearingDeg(station, lm);
      const diff = Math.min(
        Math.abs(b - targetAngle) % 360,
        360 - (Math.abs(b - targetAngle) % 360)
      );
      if (diff <= 10) {
        return { name: lm.name, lat: lm.lat, lng: lm.lng };
      }
    }
    const pt = destinationPoint(station, distM, targetAngle);
    return { name: labelFallback, lat: pt.lat, lng: pt.lng };
  };

  // Group sizes: 3, 3, 2 + 2 loners = 10 riders (11 at Vanaz)
  const specs: Array<{ angle: number; distM: number; label: string }> = [
    // Group 1 (size 3 -> books into completed / driver assigned)
    {
      angle: groupAngles[0]!,
      distM: 1800,
      label: station.id === "vanaz" ? "Deccan Gymkhana" : `${station.name} Sector A1`,
    },
    {
      angle: (groupAngles[0]! + 6) % 360,
      distM: 2500,
      label: station.id === "vanaz" ? "FC Road Gate" : `${station.name} Sector A2`,
    },
    {
      angle: (groupAngles[0]! - 5 + 360) % 360,
      distM: 3100,
      label: station.id === "vanaz" ? "JM Road Corner" : `${station.name} Sector A3`,
    },
    // Group 2 (size 3 -> booked awaiting driver)
    {
      angle: groupAngles[1]!,
      distM: 1900,
      label: `${station.name} East Enclave`,
    },
    {
      angle: (groupAngles[1]! + 7) % 360,
      distM: 2600,
      label: `${station.name} Market Chowk`,
    },
    {
      angle: (groupAngles[1]! - 6 + 360) % 360,
      distM: 3200,
      label: `${station.name} Garden Colony`,
    },
    // Group 3 (size 2 -> stays open)
    {
      angle: groupAngles[2]!,
      distM: 2000,
      label: `${station.name} North Avenue`,
    },
    {
      angle: (groupAngles[2]! + 8) % 360,
      distM: 2800,
      label: `${station.name} Residency Gate`,
    },
    // 2 Loners (incompatible headings -> stay waiting + log heading rejections)
    {
      angle: lonerAngles[0]!,
      distM: 2300,
      label: `${station.name} Industrial Estate`,
    },
    {
      angle: lonerAngles[1]!,
      distM: 2700,
      label: `${station.name} Hill View`,
    },
  ];

  if (station.id === "vanaz") {
    specs.push({
      angle: 165,
      distM: 2200,
      label: "Karve Nagar Chowk",
    });
  }

  const langs: Language[] = ["Marathi", "Hindi", "English"];

  return specs.map((sp, i) => {
    const dest = pickDest(sp.angle, sp.distM, sp.label);
    const rRoute = roadRoute([station, dest]);
    const directKm = Number(
      Math.max(0.6, rRoute.km || (sp.distM / 1000) * CONFIG.ROAD_FACTOR).toFixed(2)
    );
    const firstName = FIRST_NAMES[(stIdx + i) % FIRST_NAMES.length]!;
    const language = langs[(stIdx + i) % langs.length]!;

    return {
      riderId: `sim-sample-${station.id}-${i}`,
      firstName,
      stationId: station.id,
      direction: "from_station",
      destinationName: dest.name,
      locality: station.name,
      lat: Number(dest.lat.toFixed(5)),
      lng: Number(dest.lng.toFixed(5)),
      directKm,
      readyAt: now + (i % 3) * 60_000,
      flexMinutes: 12,
      luggage: i % 4 === 1 ? "small" : "none",
      preferences: [],
      language,
      confirmationText: `Simulated trip to ${dest.name}`,
      status: "waiting",
      poolId: null,
      rawInput: `Sample ride to ${dest.name}`,
      isSimulated: true,
      onTrain: i === 2,
      createdAt: now + i,
    };
  });
}

function buildStationSampleParking(
  station: Station,
  stIdx: number,
  now: number
): {
  spaces: ParkingSpace[];
  bookings: Array<Omit<ParkingBooking, "id">>;
  reports: Array<Omit<ParkingReport, "id">>;
} {
  const templates: Array<{
    kind: ParkingKind;
    operator?: string;
    distM: number;
    bearing: number;
    twoW: number;
    car: number;
    covered: boolean;
    gated: boolean;
    p2w: number;
    pCar: number;
    title: string;
    notes: string;
  }> = [
    {
      kind: "operator",
      operator: "Maha-Metro",
      distM: 135,
      bearing: 35,
      twoW: 36,
      car: 10,
      covered: false,
      gated: true,
      p2w: 8,
      pCar: 25,
      title: `Maha-Metro Official Pay & Park — ${station.name}`,
      notes: "Official station lot with boom barrier and attendant.",
    },
    {
      kind: "driveway",
      distM: 225,
      bearing: 125,
      twoW: 4,
      car: 1,
      covered: true,
      gated: true,
      p2w: 7,
      pCar: 22,
      title: `Covered Bunglow Driveway near ${station.name}`,
      notes: "Shaded porch inside locked residential gate.",
    },
    {
      kind: "driveway",
      distM: 320,
      bearing: 215,
      twoW: 6,
      car: 0,
      covered: false,
      gated: true,
      p2w: 6,
      pCar: 18,
      title: `Two-Wheeler Forecourt — 4 min walk to ${station.name}`,
      notes: "Compound bay watched by shopkeeper 7 AM–10 PM.",
    },
    {
      kind: "society",
      distM: 410,
      bearing: 305,
      twoW: 8,
      car: 3,
      covered: true,
      gated: true,
      p2w: 10,
      pCar: 32,
      title: `Society Stilt Basement Visitor Slots — ${station.name}`,
      notes: "24×7 security guard, CCTV, and dry basement slots.",
    },
  ];

  const spaces: ParkingSpace[] = [];
  const bookings: Array<Omit<ParkingBooking, "id">> = [];
  const reports: Array<Omit<ParkingReport, "id">> = [];

  templates.forEach((tpl, idx) => {
    const pt = destinationPoint(
      station,
      tpl.distM,
      (tpl.bearing + stIdx * 11) % 360
    );
    const id = `sim-park-${station.id}-${idx + 1}`;
    spaces.push({
      id,
      ownerId: `sim-owner-${id}`,
      stationId: station.id,
      lat: Number(pt.lat.toFixed(5)),
      lng: Number(pt.lng.toFixed(5)),
      geohash: geohashFor(pt.lat, pt.lng),
      address: `${tpl.distM} m from ${station.name} Metro`,
      twoWheelerSlots: tpl.twoW,
      carSlots: tpl.car,
      covered: tpl.covered,
      gated: tpl.gated,
      securityNotes: tpl.notes,
      concerns: [],
      listingTitle: tpl.title,
      listingText: `${tpl.title}. ${tpl.notes}`,
      price2wHr: tpl.p2w,
      priceCarHr: tpl.pCar,
      photoPath: null,
      mapsUrl: `https://www.google.com/maps/search/?api=1&query=${pt.lat.toFixed(5)},${pt.lng.toFixed(5)}`,
      kind: tpl.kind,
      ...(tpl.operator ? { operator: tpl.operator } : {}),
      usualOccupancy: buildUsualOccupancy(station.id, tpl.kind, idx),
      permissionConfirmed: true,
      published: true,
      isSimulated: true,
      createdAt: now,
    });

    // Active booking in progress on slot 0 and slot 1
    if (idx === 0 || idx === 1) {
      bookings.push({
        spaceId: id,
        stationId: station.id,
        userId: `sim-parker-${station.id}-${idx}`,
        vehicleType: "two_wheeler",
        startsAt: now - 45 * 60_000,
        endsAt: now + 3 * 3_600_000,
        status: "confirmed",
        checkinPhotoPath: null,
        plateRead: null,
        checkinSummary: null,
        visibleDamage: [],
        total: tpl.p2w * 4,
        isSimulated: true,
        createdAt: now - 45 * 60_000,
      });
    }

    // Fresh, aging, stale, and conflicting crowd reports (FR-D6)
    if (idx === 0) {
      // Fresh agreeing reports (High confidence)
      reports.push(
        {
          spaceId: id,
          stationId: station.id,
          vehicleType: "two_wheeler",
          level: "filling",
          freeSlots: 9,
          userId: `sim-rep-${station.id}-a`,
          byOwner: true,
          isSimulated: true,
          createdAt: now - 4 * 60_000,
        },
        {
          spaceId: id,
          stationId: station.id,
          vehicleType: "two_wheeler",
          level: "filling",
          freeSlots: 8,
          userId: `sim-rep-${station.id}-b`,
          byOwner: false,
          isSimulated: true,
          createdAt: now - 9 * 60_000,
        }
      );
    } else if (idx === 1) {
      // Fresh "free" report
      reports.push({
        spaceId: id,
        stationId: station.id,
        vehicleType: "two_wheeler",
        level: "free",
        freeSlots: 3,
        userId: `sim-rep-${station.id}-c`,
        byOwner: true,
        isSimulated: true,
        createdAt: now - 12 * 60_000,
      });
    } else if (idx === 2) {
      // Stale report (> 60 min old)
      reports.push({
        spaceId: id,
        stationId: station.id,
        vehicleType: "two_wheeler",
        level: "free",
        freeSlots: 4,
        userId: `sim-rep-${station.id}-d`,
        byOwner: false,
        isSimulated: true,
        createdAt: now - 85 * 60_000,
      });
    } else if (idx === 3) {
      // Conflicting reports ("free" and "full" within 30 min)
      reports.push(
        {
          spaceId: id,
          stationId: station.id,
          vehicleType: "two_wheeler",
          level: "free",
          freeSlots: 5,
          userId: `sim-rep-${station.id}-e`,
          byOwner: false,
          isSimulated: true,
          createdAt: now - 6 * 60_000,
        },
        {
          spaceId: id,
          stationId: station.id,
          vehicleType: "two_wheeler",
          level: "full",
          freeSlots: 0,
          userId: `sim-rep-${station.id}-f`,
          byOwner: false,
          isSimulated: true,
          createdAt: now - 14 * 60_000,
        }
      );
    }
  });

  return { spaces, bookings, reports };
}

export async function loadSampleData(): Promise<{
  stationsSeeded: number;
  ridersCreated: number;
  parkingSpacesCreated: number;
}> {
  await ensureSeedData();
  const db = getAdminDb();
  const now = Date.now();

  let ridersCreated = 0;
  let parkingSpacesCreated = 0;

  // Prepare all rider requests + parking records across 46 open stations
  const pendingWrites: Array<(batch: FirebaseFirestore.WriteBatch) => void> = [];

  OPEN_STATIONS.forEach((station, stIdx) => {
    const riders = buildStationRiders(station, stIdx, now);
    ridersCreated += riders.length;
    for (const r of riders) {
      pendingWrites.push((b) => b.set(db.collection("tripRequests").doc(), r));
    }

    const park = buildStationSampleParking(station, stIdx, now);
    parkingSpacesCreated += park.spaces.length;
    for (const sp of park.spaces) {
      pendingWrites.push((b) =>
        b.set(db.collection("parkingSpaces").doc(sp.id), sp)
      );
    }
    for (const bk of park.bookings) {
      pendingWrites.push((b) =>
        b.set(db.collection("parkingBookings").doc(), bk)
      );
    }
    for (const rp of park.reports) {
      pendingWrites.push((b) =>
        b.set(db.collection("parkingReports").doc(), rp)
      );
    }
  });

  // Add crowd surge snapshots on wipro-circle and vanaz (FR-D4)
  for (const stId of ["wipro-circle", "vanaz"]) {
    pendingWrites.push((b) =>
      b.set(db.collection("crowdSnapshots").doc(), {
        stationId: stId,
        photoPath: null,
        peopleMin: 14,
        peopleMax: 20,
        autosPresent: 2,
        demandLevel: "high",
        notes: "Simulated peak train arrival crowd at exit stand.",
        acknowledgedAt: null,
        notifyDrivers: false,
        isSimulated: true,
        createdAt: now,
      })
    );
  }

  // Commit in chunks of 400
  for (let i = 0; i < pendingWrites.length; i += 400) {
    const batch = db.batch();
    for (const fn of pendingWrites.slice(i, i + 400)) {
      fn(batch);
    }
    await batch.commit();
  }

  // Run real matcher per open station with aiReview: false (concurrency 6), then advance states
  const queue = [...OPEN_STATIONS];
  const workers = Array.from({ length: 6 }, async () => {
    while (queue.length > 0) {
      const station = queue.shift();
      if (!station) break;

      // Pass 1: forms pools (2 three-rider pools + 1 two-rider pool)
      await runMatching(station.id, { aiReview: false });

      // Advance the two 3-rider pools so each station shows pools in every state:
      // pool[0] -> completed (with meterFare), pool[1] -> booked (awaiting driver) or in_trip, pool[2] -> stays open!
      const openSnap = await db
        .collection("pools")
        .where("stationId", "==", station.id)
        .where("status", "==", "open")
        .orderBy("createdAt", "asc")
        .get();

      if (openSnap.size >= 2) {
        const batch = db.batch();
        const p0Doc = openSnap.docs[0]!;
        const p0 = p0Doc.data() as Pool;
        batch.update(p0Doc.ref, {
          status: "completed",
          confirmations: 2,
          bookedAt: now,
          driverId: `sim-drv-${station.id}-1`,
          driverName: "Santosh Jadhav",
          driverPlate: "MH12PQ4512",
          plateVerified: true,
          meterFare: p0.estFare,
          updatedAt: now,
        });
        for (const m of p0.members) {
          batch.update(db.collection("tripRequests").doc(m.requestId), {
            status: "pooled",
            poolId: p0Doc.id,
          });
        }

        const p1Doc = openSnap.docs[1]!;
        const p1 = p1Doc.data() as Pool;
        const makeInTrip = station.id.length % 2 === 0;
        batch.update(p1Doc.ref, {
          status: makeInTrip ? "in_trip" : "booked",
          confirmations: 2,
          bookedAt: now,
          ...(makeInTrip
            ? {
                driverId: `sim-drv-${station.id}-2`,
                driverName: "Vikas More",
                driverPlate: "MH14RS8821",
                plateVerified: true,
              }
            : {}),
          updatedAt: now,
        });
        for (const m of p1.members) {
          batch.update(db.collection("tripRequests").doc(m.requestId), {
            status: "pooled",
            poolId: p1Doc.id,
          });
        }
        await batch.commit();
      }
    }
  });

  await Promise.all(workers);

  return {
    stationsSeeded: OPEN_STATIONS.length,
    ridersCreated,
    parkingSpacesCreated,
  };
}
