import test from "node:test";
import assert from "node:assert/strict";
import {
  activeIncidentsFromGeoJson,
  citySpeedFromFeed,
  istHour,
  segmentSpeedFromFeed,
  type SpeedsFeed,
} from "../traffic";

const FEED_EPOCH = Math.floor(Date.UTC(2026, 11, 5, 4, 30, 0) / 1000); // 10:00 IST

const MOCK_FEED: SpeedsFeed = {
  t: FEED_EPOCH,
  city: {
    now: 21.4,
    h: new Array<number>(24).fill(20).map((v, idx) => (idx === 10 || idx === 11 ? 16 : v)),
  },
  s: {
    "101|102": [14.5, 4, ...new Array<number>(24).fill(22)], // enough samples (>=2) -> live
    "102|103": [12.0, 1, ...new Array<number>(24).fill(18)], // only 1 sample -> typical
  },
};

test("istHour converts UTC epoch ms to Asia/Kolkata hour", () => {
  assert.equal(istHour(FEED_EPOCH * 1000), 10);
});

test("segmentSpeedFromFeed prefers live with >= 2 samples and falls back to typical IST hour", () => {
  const liveSeg = segmentSpeedFromFeed(MOCK_FEED, "101", "102", FEED_EPOCH + 300);
  assert.deepEqual(liveSeg, { kmh: 14.5, live: true });

  const lowSampleSeg = segmentSpeedFromFeed(MOCK_FEED, "102", "103", FEED_EPOCH + 300);
  assert.deepEqual(lowSampleSeg, { kmh: 18, live: false });

  // Stale (> 45 min after feed) uses typical
  const staleSeg = segmentSpeedFromFeed(MOCK_FEED, "101", "102", FEED_EPOCH + 3600);
  assert.deepEqual(staleSeg, { kmh: 22, live: false });
});

test("citySpeedFromFeed returns live city speed when fresh and typical when older", () => {
  const fresh = citySpeedFromFeed(MOCK_FEED, FEED_EPOCH);
  assert.equal(fresh.source, "live");
  assert.equal(fresh.cityKmh, 21.4);

  const older = citySpeedFromFeed(MOCK_FEED, FEED_EPOCH + 4000);
  assert.equal(older.source, "typical");
  assert.equal(older.cityKmh, 16);
});

test("activeIncidentsFromGeoJson merges point + :line features and drops ended ones", () => {
  const incidents = activeIncidentsFromGeoJson(
    {
      features: [
        {
          properties: {
            id: "inc-1",
            type: "diversion",
            start: FEED_EPOCH - 600,
            end: FEED_EPOCH + 3600,
            text_en: "Ganeshkhind Road diversion",
          },
          geometry: { type: "Point", coordinates: [73.83, 18.54] },
        },
        {
          properties: {
            id: "inc-1:line",
            type: "diversion",
            start: FEED_EPOCH - 600,
            end: FEED_EPOCH + 3600,
            text_en: "Ganeshkhind Road diversion",
          },
          geometry: {
            type: "LineString",
            coordinates: [
              [73.83, 18.54],
              [73.84, 18.535],
            ],
          },
        },
        {
          properties: {
            id: "inc-expired",
            start: FEED_EPOCH - 7200,
            end: FEED_EPOCH - 100,
            text_en: "Old closure",
          },
          geometry: { type: "Point", coordinates: [73.85, 18.52] },
        },
      ],
    },
    FEED_EPOCH
  );

  assert.equal(incidents.length, 1);
  assert.equal(incidents[0]!.id, "inc-1");
  assert.ok(incidents[0]!.point !== null);
  assert.ok(incidents[0]!.lineCoords !== null);
});
