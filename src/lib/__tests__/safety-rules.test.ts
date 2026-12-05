import test from "node:test";
import assert from "node:assert/strict";
import { evaluateFrameHazards, type SafetyObservation } from "../safety";

function makeObs(overrides: Partial<SafetyObservation> = {}): SafetyObservation {
  return {
    peopleCount: 8,
    beyondLine: 0,
    onTrack: 0,
    trainPresent: false,
    trainConfidence: 0,
    objectOnTrack: false,
    fall: false,
    overcrowded: false,
    description: "Normal platform scene.",
    ...overrides,
  };
}

test("person past yellow line is high without a train and critical when train is present", () => {
  const noTrain = evaluateFrameHazards(makeObs({ beyondLine: 1 }));
  assert.equal(noTrain.risk, "high");
  assert.deepEqual(noTrain.hazards, ["edge_breach"]);

  const withTrain = evaluateFrameHazards(
    makeObs({ beyondLine: 1, trainPresent: true, trainConfidence: 0.85 })
  );
  assert.equal(withTrain.risk, "critical");
  assert.deepEqual(withTrain.hazards, ["edge_breach_train"]);

  const rememberedTrain = evaluateFrameHazards(makeObs({ beyondLine: 1 }), {
    trainFromMemory: true,
  });
  assert.equal(rememberedTrain.risk, "critical");
});

test("person on track is critical with no train and clear platform is clear", () => {
  const onTrack = evaluateFrameHazards(makeObs({ onTrack: 1 }));
  assert.equal(onTrack.risk, "critical");
  assert.deepEqual(onTrack.hazards, ["person_on_track"]);

  const clear = evaluateFrameHazards(makeObs());
  assert.equal(clear.risk, "clear");
  assert.deepEqual(clear.hazards, []);
});

// Full matrix: train state × where the person is. A stopped train (doors open) means
// boarding: edge crossings and "on track" readings are not hazards. A moving train
// (arriving / departing) makes both critical.
const TRAIN = {
  none: {},
  approaching: { trainPresent: true, trainConfidence: 0.95, trainState: "approaching" as const },
  stopped: { trainPresent: true, trainConfidence: 0.95, trainState: "stopped" as const },
  departing: { trainPresent: true, trainConfidence: 0.95, trainState: "departing" as const },
};

const MATRIX: Array<[keyof typeof TRAIN, Partial<SafetyObservation>, string[], string, boolean]> = [
  //  train          person                   hazards                 risk        boarding
  ["none",        {},                         [],                     "clear",    false],
  ["approaching", {},                         [],                     "clear",    false],
  ["stopped",     {},                         [],                     "clear",    false],
  ["departing",   {},                         [],                     "clear",    false],
  ["none",        { beyondLine: 1 },          ["edge_breach"],        "high",     false],
  ["approaching", { beyondLine: 1 },          ["edge_breach_train"],  "critical", false],
  ["stopped",     { beyondLine: 3 },          [],                     "clear",    true],
  ["departing",   { beyondLine: 1 },          ["edge_breach_train"],  "critical", false],
  ["none",        { onTrack: 1 },             ["person_on_track"],    "critical", false],
  ["approaching", { onTrack: 1 },             ["person_on_track"],    "critical", false],
  ["stopped",     { onTrack: 1 },             [],                     "clear",    true],
  ["departing",   { onTrack: 1 },             ["person_on_track"],    "critical", false],
  ["approaching", { onTrack: 1, beyondLine: 1 }, ["person_on_track", "edge_breach_train"], "critical", false],
  ["stopped",     { onTrack: 1, beyondLine: 2 }, [],                  "clear",    true],
];

for (const [train, person, hazards, risk, boarding] of MATRIX) {
  test(`matrix: train ${train} + ${JSON.stringify(person)} → ${risk}${boarding ? " (boarding)" : ""}`, () => {
    const r = evaluateFrameHazards(makeObs({ ...TRAIN[train], ...person }));
    assert.deepEqual(r.hazards, hazards);
    assert.equal(r.risk, risk);
    assert.equal(r.boarding, boarding);
    assert.equal(r.trainState, train);
  });
}

test("during boarding, a bag on the track, a fall and overcrowding are still flagged", () => {
  const bag = evaluateFrameHazards(makeObs({ ...TRAIN.stopped, beyondLine: 2, objectOnTrack: true }));
  assert.deepEqual(bag.hazards, ["object_on_track"]);
  assert.equal(bag.risk, "high");
  assert.equal(bag.boarding, true);
  assert.deepEqual(evaluateFrameHazards(makeObs({ ...TRAIN.stopped, fall: true })).hazards, ["fall"]);
  assert.deepEqual(evaluateFrameHazards(makeObs({ ...TRAIN.stopped, overcrowded: true })).hazards, ["overcrowding"]);
});

test("a train with no reported state is treated as arriving (safer default)", () => {
  const r = evaluateFrameHazards(makeObs({ trainPresent: true, trainConfidence: 0.9, beyondLine: 1 }));
  assert.equal(r.trainState, "approaching");
  assert.equal(r.risk, "critical");
});

test("operator 'train approaching' overrides a stopped reading", () => {
  const r = evaluateFrameHazards(makeObs({ ...TRAIN.stopped, beyondLine: 1 }), { trainForced: true });
  assert.equal(r.trainState, "approaching");
  assert.deepEqual(r.hazards, ["edge_breach_train"]);
});

test("a train that just left the frame counts as departing (critical at the edge)", () => {
  const r = evaluateFrameHazards(makeObs({ beyondLine: 1 }), { trainFromMemory: true });
  assert.equal(r.trainState, "departing");
  assert.equal(r.risk, "critical");
});

test("a low-confidence 'stopped' train is ignored: edge crossing stays a breach", () => {
  const r = evaluateFrameHazards(makeObs({ trainPresent: true, trainConfidence: 0.3, trainState: "stopped", beyondLine: 1 }));
  assert.equal(r.trainState, "none");
  assert.deepEqual(r.hazards, ["edge_breach"]);
});

// Person slipped into the platform–train gap: critical in every train state.
for (const train of ["none", "approaching", "stopped", "departing"] as const) {
  test(`gap: person in the platform–train gap with train ${train} → critical`, () => {
    const r = evaluateFrameHazards(makeObs({ ...TRAIN[train], inGap: 1 }));
    assert.ok(r.hazards.includes("person_in_gap"));
    assert.equal(r.risk, "critical");
  });
}

test("stopped train: a doorway 'on track' misread is ignored but a real gap fall is critical", () => {
  const misread = evaluateFrameHazards(makeObs({ ...TRAIN.stopped, onTrack: 1, beyondLine: 3 }));
  assert.equal(misread.risk, "clear");
  assert.equal(misread.boarding, true);
  const gap = evaluateFrameHazards(makeObs({ ...TRAIN.stopped, beyondLine: 3, inGap: 1 }));
  assert.deepEqual(gap.hazards, ["person_in_gap"]);
  assert.equal(gap.risk, "critical");
});
