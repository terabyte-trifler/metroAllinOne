import test from "node:test";
import assert from "node:assert/strict";
import { haversineM } from "../geo";
import { roadRoute } from "../road-route";
import {
  createStreetGraphFromEdges,
  getDriveGraph,
  snapPoint,
  walkRoute,
} from "../walk";

// L-shaped street network around Shivaji Chowk Hinjawadi
const N0 = { lat: 18.59, lng: 73.735 };
const N1 = { lat: 18.59, lng: 73.74 }; // ~528 m east
const N2 = { lat: 18.595, lng: 73.74 }; // ~553 m north

const TEST_GRAPH = createStreetGraphFromEdges(
  [N0, N1, N2],
  [
    [0, 1],
    [1, 2],
  ]
);

test("walkRoute follows street segments rather than cutting diagonally", () => {
  const res = walkRoute(TEST_GRAPH, N0, N2, 3000);
  assert.ok(res !== null);
  assert.equal(res.onStreets, true);
  const straightM = haversineM(N0, N2);
  // L-shape (~1081 m) is strictly longer than diagonal (~764 m)
  assert.ok(res.m > straightM * 1.25);
  assert.ok(res.coords.length >= 4);
});

test("walkRoute uses same-segment shortcut along a single street", () => {
  const a = { lat: 18.59, lng: 73.736 };
  const b = { lat: 18.59, lng: 73.739 };
  const res = walkRoute(TEST_GRAPH, a, b, 2000);
  assert.ok(res !== null);
  const direct = haversineM(a, b);
  assert.ok(Math.abs(res.m - direct) < 15);
});

test("snapPoint returns null when point is > 350 m from any street", () => {
  const farPoint = { lat: 18.62, lng: 73.78 };
  assert.equal(snapPoint(TEST_GRAPH, farPoint), null);
  assert.equal(walkRoute(TEST_GRAPH, farPoint, N0, 5000), null);
});

test("roadRoute follows drive graph roads (and real Pune drive.bin when built)", () => {
  const realDrive = getDriveGraph();
  if (realDrive) {
    const r = roadRoute([
      { lat: 18.59239, lng: 73.73736 }, // Wipro Circle
      { lat: 18.5962, lng: 73.7637 }, // Datta Mandir, Wakad
    ]);
    assert.equal(r.onRoads, true);
    assert.ok(r.km > 2.4 && r.km < 8.0);
    assert.ok(r.legs[0]!.length > 2);
  } else {
    const r = roadRoute([N0, N2], TEST_GRAPH);
    assert.equal(r.onRoads, true);
    assert.ok(r.km >= 1.0 && r.km <= 1.2);
    assert.ok(r.legs[0]!.length >= 4);
  }
});
