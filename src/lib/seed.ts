import { getAdminDb } from "./firebase-admin";
import { geohashFor } from "./geo";
import { OPEN_STATIONS, STATIONS_VERSION } from "./metro-stations";
import type { Driver, ParkingSpace } from "./types";

export const SEED_DRIVERS: Driver[] = [
  {
    id: "drv-wipro-1",
    userId: "seed-drv-wipro-1",
    name: "Ramesh Kadam",
    plate: "MH12AB1234",
    stationId: "wipro-circle",
    available: true,
  },
  {
    id: "drv-wipro-2",
    userId: "seed-drv-wipro-2",
    name: "Suresh Pawar",
    plate: "MH14CD5678",
    stationId: "wipro-circle",
    available: true,
  },
  {
    id: "drv-shivaji-1",
    userId: "seed-drv-shivaji-1",
    name: "Mahesh Shinde",
    plate: "MH12EF9012",
    stationId: "shivajinagar",
    available: true,
  },
];

export function buildSeedParkingSpaces(now = Date.now()): ParkingSpace[] {
  const specs: Array<{
    id: string;
    stationId: string;
    lat: number;
    lng: number;
    twoWheelerSlots: number;
    carSlots: number;
    covered: boolean;
    gated: boolean;
    price2wHr: number;
    priceCarHr: number;
    listingTitle: string;
    address: string;
    securityNotes: string;
    kind: "driveway" | "society";
  }> = [
    {
      id: "park-wipro-1",
      stationId: "wipro-circle",
      lat: 18.5924,
      lng: 73.7399,
      twoWheelerSlots: 4,
      carSlots: 1,
      covered: true,
      gated: true,
      price2wHr: 8,
      priceCarHr: 25,
      listingTitle: "Covered Gated Driveway — 2 min walk to Wipro Circle",
      address: "Near Shivaji Chowk Metro Exit Gate 1, Hinjawadi Phase 1",
      securityNotes: "Gated compound with watchman and CCTV.",
      kind: "driveway",
    },
    {
      id: "park-wipro-2",
      stationId: "wipro-circle",
      lat: 18.5898,
      lng: 73.7408,
      twoWheelerSlots: 6,
      carSlots: 0,
      covered: false,
      gated: true,
      price2wHr: 6,
      priceCarHr: 20,
      listingTitle: "Shop-Front Two-Wheeler Bay — 260m from Metro",
      address: "Hinjawadi Main Road, 260 m south-east of Wipro Circle",
      securityNotes: "Gated forecourt monitored during shop hours.",
      kind: "driveway",
    },
    {
      id: "park-wipro-3",
      stationId: "wipro-circle",
      lat: 18.5936,
      lng: 73.7365,
      twoWheelerSlots: 3,
      carSlots: 1,
      covered: true,
      gated: true,
      price2wHr: 10,
      priceCarHr: 30,
      listingTitle: "Stilt Covered Slot — Pinnacle Residency (360m)",
      address: "Pinnacle Residency, Shivaji Chowk North, Hinjawadi",
      securityNotes: "24×7 society guard at gate and stilt lighting.",
      kind: "society",
    },
    {
      id: "park-shivaji-1",
      stationId: "shivajinagar",
      lat: 18.5335,
      lng: 73.8501,
      twoWheelerSlots: 5,
      carSlots: 1,
      covered: true,
      gated: true,
      price2wHr: 9,
      priceCarHr: 28,
      listingTitle: "Gated Courtyard near Shivajinagar Interchange (190m)",
      address: "Wakdewadi / Shivajinagar Metro Gate 2",
      securityNotes: "Locked courtyard with caretaker on premises.",
      kind: "driveway",
    },
    {
      id: "park-shivaji-2",
      stationId: "shivajinagar",
      lat: 18.5306,
      lng: 73.8489,
      twoWheelerSlots: 8,
      carSlots: 0,
      covered: false,
      gated: false,
      price2wHr: 5,
      priceCarHr: 18,
      listingTitle: "Budget Two-Wheeler Stand — 340m Walk",
      address: "JM Road Connector, 340 m from Shivaji Nagar Metro",
      securityNotes: "Open paved bay on a busy lit lane; lock steering.",
      kind: "driveway",
    },
  ];

  return specs.map((s) => ({
    id: s.id,
    ownerId: `seed-owner-${s.id}`,
    stationId: s.stationId,
    lat: s.lat,
    lng: s.lng,
    geohash: geohashFor(s.lat, s.lng),
    address: s.address,
    twoWheelerSlots: s.twoWheelerSlots,
    carSlots: s.carSlots,
    covered: s.covered,
    gated: s.gated,
    securityNotes: s.securityNotes,
    concerns: [],
    listingTitle: s.listingTitle,
    listingText: `${s.listingTitle}. Easy walk to the metro concourse.`,
    price2wHr: s.price2wHr,
    priceCarHr: s.priceCarHr,
    photoPath: null,
    mapsUrl: `https://www.google.com/maps/search/?api=1&query=${s.lat},${s.lng}`,
    kind: s.kind,
    permissionConfirmed: true,
    published: true,
    isSimulated: false,
    createdAt: now,
  }));
}

let seedVerifiedVersion: string | null = null;
let seedPromise: Promise<void> | null = null;

export async function reseedDrivers(): Promise<void> {
  const db = getAdminDb();
  const batch = db.batch();
  for (const drv of SEED_DRIVERS) {
    batch.set(db.collection("drivers").doc(drv.id), drv, { merge: true });
  }
  await batch.commit();
}

export async function ensureSeedData(): Promise<void> {
  if (seedVerifiedVersion === STATIONS_VERSION) return;
  if (seedPromise) return seedPromise;

  seedPromise = (async () => {
    try {
      const db = getAdminDb();
      const [metaSnap, stationCheck] = await Promise.all([
        db.collection("meta").doc("seed").get(),
        db.collection("stations").limit(1).get(),
      ]);

      const currentVersion = metaSnap.exists
        ? (metaSnap.data()?.stationsVersion as string | undefined)
        : undefined;
      const isFreshProject = !metaSnap.exists && stationCheck.empty;

      if (stationCheck.empty || currentVersion !== STATIONS_VERSION) {
        const batch = db.batch();
        for (const st of OPEN_STATIONS) {
          batch.set(db.collection("stations").doc(st.id), st, { merge: true });
        }
        batch.set(
          db.collection("meta").doc("seed"),
          { stationsVersion: STATIONS_VERSION, updatedAt: Date.now() },
          { merge: true }
        );
        await batch.commit();
      }

      if (isFreshProject) {
        const batch = db.batch();
        for (const drv of SEED_DRIVERS) {
          batch.set(db.collection("drivers").doc(drv.id), drv);
        }
        for (const sp of buildSeedParkingSpaces()) {
          batch.set(db.collection("parkingSpaces").doc(sp.id), sp);
        }
        await batch.commit();
      } else {
        // Self-heal: recreate any Appendix C seed space that has gone missing
        // (never overwrites an existing row, so owner edits are kept).
        const seedSpaces = buildSeedParkingSpaces();
        const snaps = await db.getAll(
          ...seedSpaces.map((sp) => db.collection("parkingSpaces").doc(sp.id))
        );
        const missing = seedSpaces.filter((_, i) => !snaps[i].exists);
        if (missing.length > 0) {
          const batch = db.batch();
          for (const sp of missing) {
            batch.create(db.collection("parkingSpaces").doc(sp.id), sp);
          }
          await batch.commit();
        }
      }

      seedVerifiedVersion = STATIONS_VERSION;
    } finally {
      seedPromise = null;
    }
  })();

  return seedPromise;
}
