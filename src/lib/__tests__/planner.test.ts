import test from "node:test";
import assert from "node:assert/strict";
import { getStationById } from "../metro-stations";
import { planJourney } from "../planner";

// 10:00 IST on 5 Dec 2026 = 04:30 UTC
const MORNING_EPOCH_S = Math.floor(Date.UTC(2026, 11, 5, 4, 30, 0) / 1000);
// 23:30 IST on 5 Dec 2026 = 18:00 UTC
const LATE_NIGHT_EPOCH_S = Math.floor(Date.UTC(2026, 11, 5, 18, 0, 0) / 1000);

test("Hinjawadi (Wipro Circle) → Vanaz produces connected multi-leg itineraries", async () => {
  process.env.LIVE_BUS_FEED_URL = "off";
  process.env.LIVE_TRAFFIC_BASE_URL = "off";

  const wipro = getStationById("wipro-circle")!;
  const vanaz = getStationById("vanaz")!;

  const res = await planJourney({
    from: { lat: wipro.lat, lng: wipro.lng, name: wipro.name },
    to: { lat: vanaz.lat, lng: vanaz.lng, name: vanaz.name },
    atEpochSec: MORNING_EPOCH_S,
  });

  assert.ok(res.itineraries.length > 0, "Expected at least one itinerary");
  const first = res.itineraries[0]!;
  assert.ok(first.legs.length >= 2);
  // Check chronological continuity across legs
  for (let i = 1; i < first.legs.length; i++) {
    assert.ok(first.legs[i]!.startTime >= first.legs[i - 1]!.endTime);
  }
});

test("station-to-station on one line rides the Pune Metro", async () => {
  process.env.LIVE_BUS_FEED_URL = "off";
  process.env.LIVE_TRAFFIC_BASE_URL = "off";

  const vanaz = getStationById("vanaz")!;
  const deccan = getStationById("deccan-gymkhana")!;

  const res = await planJourney({
    from: { lat: vanaz.lat, lng: vanaz.lng, name: vanaz.name },
    to: { lat: deccan.lat, lng: deccan.lng, name: deccan.name },
    atEpochSec: MORNING_EPOCH_S,
  });

  assert.ok(
    res.itineraries.some((it) => it.legs.some((l) => l.mode === "metro")),
    "Expected a metro leg between Vanaz and Deccan Gymkhana"
  );
});

test("late-night plan at 23:30 IST includes an out-of-hours transit warning", async () => {
  process.env.LIVE_BUS_FEED_URL = "off";
  process.env.LIVE_TRAFFIC_BASE_URL = "off";

  const wipro = getStationById("wipro-circle")!;
  const vanaz = getStationById("vanaz")!;

  const res = await planJourney({
    from: { lat: wipro.lat, lng: wipro.lng, name: wipro.name },
    to: { lat: vanaz.lat, lng: vanaz.lng, name: vanaz.name },
    atEpochSec: LATE_NIGHT_EPOCH_S,
  });

  assert.ok(
    res.notes.some((n) => /outside operating hours|warning/i.test(n)),
    "Expected transit operating-hours warning at 23:30 IST"
  );
});
