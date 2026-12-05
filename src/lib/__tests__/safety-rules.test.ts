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

test("person on track is always critical and clear platform is clear", () => {
  const onTrack = evaluateFrameHazards(makeObs({ onTrack: 1 }));
  assert.equal(onTrack.risk, "critical");
  assert.deepEqual(onTrack.hazards, ["person_on_track"]);

  const clear = evaluateFrameHazards(makeObs());
  assert.equal(clear.risk, "clear");
  assert.deepEqual(clear.hazards, []);
});
