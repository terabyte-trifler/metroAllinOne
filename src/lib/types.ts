export type Language = "English" | "Hindi" | "Marathi";
export type UiLocale = "en" | "hi" | "mr";
export type TripDirection = "from_station" | "to_station";
export type TripStatus = "waiting" | "pooled" | "solo" | "cancelled";
export type PoolStatus = "open" | "booked" | "in_trip" | "completed" | "cancelled";
export type DecisionKind = "formed" | "rejected" | "booked" | "alert";
export type VehicleType = "two_wheeler" | "car";
export type DemandLevel = "low" | "medium" | "high";
export type MetroLine = "Pink" | "Purple" | "Aqua";
export type StationStatus = "open" | "under_construction";
export type ParkingKind = "driveway" | "society" | "operator";
export type ReportLevel = "free" | "filling" | "full";

export interface LatLng {
  lat: number;
  lng: number;
}

export interface Station extends LatLng {
  id: string;
  name: string;
  line: MetroLine;
  lines?: MetroLine[];
  status?: StationStatus;
  opened?: string;
  aliases?: string[];
  geohash: string;
}

export interface Driver {
  id: string;
  userId: string;
  name: string;
  plate: string;
  stationId: string;
  available: boolean;
}

export interface TripRequest {
  id: string;
  riderId: string;
  firstName: string;
  stationId: string;
  direction: TripDirection;
  destinationName: string;
  locality?: string;
  lat: number;
  lng: number;
  directKm: number;
  readyAt: number;
  flexMinutes: number;
  luggage: "none" | "small" | "large";
  preferences: string[];
  language: Language;
  confirmationText: string;
  status: TripStatus;
  poolId?: string | null;
  expired?: boolean;
  rawInput: string;
  isSimulated: boolean;
  onTrain?: boolean;
  createdAt: number;
}

export interface PoolMember {
  requestId: string;
  riderId: string;
  firstName: string;
  destinationName: string;
  lat: number;
  lng: number;
  dropOrder: number;
  rideKm: number;
  directKm: number;
  detourRatio: number;
  soloFare: number;
  share: number;
  savingPct: number;
  language: Language;
  explanation: string;
}

export interface Pool {
  id: string;
  stationId: string;
  direction: TripDirection;
  status: PoolStatus;
  driverId: string | null;
  driverPlate?: string | null;
  driverName?: string | null;
  routeKm: number;
  estFare: number;
  meterFare: number | null;
  platePhotoPath: string | null;
  plateVerified: boolean | null;
  meterPhotoPath: string | null;
  riderIds: string[];
  members: PoolMember[];
  reviewReason: string;
  confirmations: number;
  isSimulated: boolean;
  createdAt: number;
  bookedAt: number | null;
  updatedAt: number;
}

export interface DecisionLog {
  id: string;
  stationId: string;
  poolId: string | null;
  kind: DecisionKind;
  requestIds: string[];
  riderNames: string[];
  reason: string;
  numbers: Record<string, number | string | boolean>;
  isSimulated: boolean;
  createdAt: number;
}

export interface ParkingSpace extends LatLng {
  id: string;
  ownerId: string;
  stationId: string;
  geohash: string;
  address: string;
  twoWheelerSlots: number;
  carSlots: number;
  covered: boolean;
  gated: boolean;
  securityNotes: string;
  concerns: string[];
  listingTitle: string;
  listingText: string;
  price2wHr: number;
  priceCarHr: number;
  photoPath: string | null;
  mapsUrl?: string;
  kind?: ParkingKind;
  operator?: string;
  usualOccupancy?: number[];
  permissionConfirmed: boolean;
  published: boolean;
  isSimulated: boolean;
  createdAt: number;
}

export interface ParkingBooking {
  id: string;
  spaceId: string;
  stationId: string;
  userId: string;
  vehicleType: VehicleType;
  startsAt: number;
  endsAt: number;
  status: "confirmed" | "checked_in" | "paid" | "cancelled";
  checkinPhotoPath: string | null;
  plateRead: string | null;
  checkinSummary: string | null;
  visibleDamage: string[];
  total: number;
  isSimulated: boolean;
  createdAt: number;
}

export interface CrowdSnapshot {
  id: string;
  stationId: string;
  photoPath: string | null;
  peopleMin: number;
  peopleMax: number;
  autosPresent: number;
  demandLevel: DemandLevel;
  notes: string;
  acknowledgedAt: number | null;
  notifyDrivers: boolean;
  isSimulated: boolean;
  createdAt: number;
}

export interface ParkingReport {
  id: string;
  spaceId: string;
  stationId: string;
  vehicleType: VehicleType;
  level: ReportLevel;
  freeSlots: number | null;
  userId: string;
  byOwner: boolean;
  isSimulated: boolean;
  createdAt: number;
}
