import test from "node:test";
import assert from "node:assert/strict";
import { buildGateAlertMessages, computeGateDemand } from "../gate-flow";

test("computeGateDemand compares expected auto riders against room in waiting autos", () => {
  // Train burst: 16 exits/min -> 16 * 10 * 0.15 = 24 expected riders, 0 autos -> HIGH
  const high = computeGateDemand({
    exitsPerMin: 16,
    standQueue: 2,
    poolWaiting: 0,
    autosWaiting: 0,
  });
  assert.equal(high.demand, "high");
  assert.equal(high.expectedRiders10, 26);

  // Moderate flow: 4 expected riders, 2 autos (capacity 4 -> 4 >= 0.8 * 4) -> MEDIUM
  const med = computeGateDemand({
    exitsPerMin: 2,
    standQueue: 1,
    poolWaiting: 0,
    autosWaiting: 2,
  });
  assert.equal(med.demand, "medium");

  // Plenty of autos waiting: 8 expected riders, 6 autos (capacity 12 -> 8 < 0.8 * 12) -> LOW
  const low = computeGateDemand({
    exitsPerMin: 4,
    standQueue: 2,
    poolWaiting: 0,
    autosWaiting: 6,
  });
  assert.equal(low.demand, "low");

  const msgs = buildGateAlertMessages("Shivaji Chowk Hinjawadi", "high", 12, 1);
  assert.match(msgs.English, /Rush at Shivaji Chowk Hinjawadi metro/);
  assert.match(msgs.Marathi, /पुढच्या 10 मिनिटांत/);
});
