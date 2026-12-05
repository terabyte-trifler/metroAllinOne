export const CONFIG = {
  BATCH_SECONDS: 30, // matching tick interval (also runs on every new request)
  TIME_WINDOW_MIN: 10, // max gap between two riders' ready times
  BEARING_MAX_DEG: 30, // max heading gap from the station, every pair
  DETOUR_MAX: 1.3, // max detour ratio per rider
  MIN_SAVING: 0.15, // each rider's share ≤ 85% of their solo fare
  POOL_MAX: 3, // riders per auto
  WAIT_AT_TWO_MIN: 3, // a 2-rider pool books after this wait
  ARRIVAL_SURGE_EXTRA_MIN: 3, // extra wait while a train surge is active
  MAX_TO_STATION_WAIT_MIN: 5, // to_station: max pickup leg
  AVG_AUTO_SPEED_KMPH: 22,
  ROAD_FACTOR: 1.35, // straight-line fallback: road ≈ haversine × this
  TARIFF_BASE: 30, // ₹ (illustrative)
  TARIFF_PER_KM: 15, // ₹/km (illustrative)
  POOL_SURCHARGE: 15, // ₹ per extra pooled rider
  PARK_RADIUS_M: 500,
  LOCK_TTL_MS: 20_000, // per-station matching lock
  DUPLICATE_WINDOW_MS: 120_000, // duplicate request / decision suppression
  CROWD_ALERT_COOLDOWN_MS: 300_000,
  GEMINI_TIMEOUT_MS: 15_000, // per model attempt
  GATE_AUTO_SHARE: 0.15, // share of people leaving who take an auto
} as const;

export const PRICE_BANDS = {
  TWO_WHEELER_MIN_HR: 5,
  TWO_WHEELER_MAX_HR: 15,
  CAR_MIN_HR: 15,
  CAR_MAX_HR: 45,
} as const;

export const DEFAULT_STATION_ID = "wipro-circle";

export const PUNE_CENTER = { lat: 18.5204, lng: 73.8567 } as const;
export const MAX_SERVICE_RADIUS_KM = 45;

export const PUNE_BBOX = {
  south: 18.4,
  west: 73.68,
  north: 18.74,
  east: 74.05,
} as const;
