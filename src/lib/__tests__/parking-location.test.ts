import test from "node:test";
import assert from "node:assert/strict";
import { destinationPoint } from "../geo";
import { coordsFromText, isGoogleMapsLink } from "../maps-links";
import { checkSpaceLocation, clampHourlyPrice } from "../parking";

const STATION = { lat: 18.59239, lng: 73.73736 };

test("coordsFromText extracts coordinates from Google Maps URLs and plain text", () => {
  const p1 = coordsFromText(
    "https://www.google.com/maps/place/Spot/@18.5910,73.7350,17z/data=!3d18.5924!4d73.7399"
  );
  // Priority 1: !3d!4d beats @lat,lng
  assert.deepEqual(p1, { lat: 18.5924, lng: 73.7399 });

  const p2 = coordsFromText("https://maps.google.com/?q=18.5335,73.8501");
  assert.deepEqual(p2, { lat: 18.5335, lng: 73.8501 });

  const p3 = coordsFromText("18.5072, 73.8052");
  assert.deepEqual(p3, { lat: 18.5072, lng: 73.8052 });

  // Rejects (0, 0) and out-of-range
  assert.equal(coordsFromText("0, 0"), null);
  assert.equal(coordsFromText("120.5, 73.8"), null);
});

test("isGoogleMapsLink accepts only https Google Maps short and full hosts", () => {
  assert.equal(isGoogleMapsLink("https://maps.app.goo.gl/abc123"), true);
  assert.equal(isGoogleMapsLink("https://www.google.com/maps/place/Pune"), true);
  assert.equal(isGoogleMapsLink("http://maps.app.goo.gl/abc123"), false);
  assert.equal(isGoogleMapsLink("https://evil.example.com/maps"), false);
});

test("checkSpaceLocation enforces 500 m radius and clampHourlyPrice clamps bands", () => {
  const inside = destinationPoint(STATION, 320, 45);
  const outside = destinationPoint(STATION, 600, 45);

  assert.equal(checkSpaceLocation(STATION, inside.lat, inside.lng).ok, true);
  const bad = checkSpaceLocation(STATION, outside.lat, outside.lng);
  assert.equal(bad.ok, false);
  assert.match(bad.error || "", /within 500 m/);
  assert.equal(checkSpaceLocation(STATION, null, null).ok, false);

  assert.equal(clampHourlyPrice("two_wheeler", 2), 5);
  assert.equal(clampHourlyPrice("two_wheeler", 50), 15);
  assert.equal(clampHourlyPrice("car", 10), 15);
  assert.equal(clampHourlyPrice("car", 90), 45);
});
