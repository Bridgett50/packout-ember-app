// Holdout scoring: overall, per-label, macro, and secondary any-correct-label. No live calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { scoreItemLabels, scoreRoomDamage } from "../server/score.ts";

test("perfect predictions score 1 overall and 1 macro", () => {
  const gold = [
    { image_id: "a", label: "Chair" },
    { image_id: "b", label: "Piano" },
  ];
  const report = scoreItemLabels(gold, [
    { image_id: "a", predicted_label: "Chair" },
    { image_id: "b", predicted_label: "Piano" },
  ]);
  assert.equal(report.n, 2);
  assert.equal(report.correct, 2);
  assert.equal(report.overall, 1);
  assert.equal(report.macro, 1);
  assert.equal(report.anyCorrect, 2);
  assert.equal(report.anyCorrectOverall, 1);
  assert.deepEqual(report.anyCorrectHits, []);
  assert.deepEqual(report.misses, []);
  assert.deepEqual(report.missingPredictions, []);
  assert.deepEqual(report.perLabel, [
    { label: "Chair", n: 1, correct: 1, accuracy: 1 },
    { label: "Piano", n: 1, correct: 1, accuracy: 1 },
  ]);
});

test("overall can hide a missed rare label that macro reports", () => {
  const gold = [
    ...["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((id) => ({ image_id: id, label: "Piano" })),
    { image_id: "k", label: "Kettle" },
  ];
  const predictions = gold.map((g) => ({
    image_id: g.image_id,
    predicted_label: g.label === "Kettle" ? "Piano" : "Piano",
  }));
  const report = scoreItemLabels(gold, predictions);
  assert.equal(report.n, 10);
  assert.equal(report.correct, 9);
  assert.equal(report.overall, 0.9);
  assert.equal(report.macro, 0.5);
  assert.equal(report.anyCorrect, 9);
  assert.equal(report.anyCorrectOverall, 0.9);
  assert.deepEqual(report.perLabel, [
    { label: "Kettle", n: 1, correct: 0, accuracy: 0 },
    { label: "Piano", n: 9, correct: 9, accuracy: 1 },
  ]);
  assert.deepEqual(report.misses, [{ image_id: "k", label: "Kettle", predicted_label: "Piano" }]);
});

test("a missing prediction counts as incorrect and extra predictions are ignored", () => {
  const gold = [
    { image_id: "a", label: "Chair" },
    { image_id: "b", label: "Chair" },
    { image_id: "c", label: "Bed" },
  ];
  const report = scoreItemLabels(gold, [
    { image_id: "a", predicted_label: "Chair" },
    { image_id: "extra", predicted_label: "Bed" },
  ]);
  assert.equal(report.correct, 1);
  assert.equal(report.overall, 1 / 3);
  assert.equal(report.macro, (0.5 + 0) / 2);
  assert.equal(report.anyCorrect, 1);
  assert.equal(report.anyCorrectOverall, 1 / 3);
  assert.deepEqual(report.missingPredictions, ["b", "c"]);
  assert.deepEqual(report.misses, [
    { image_id: "b", label: "Chair", predicted_label: null },
    { image_id: "c", label: "Bed", predicted_label: null },
  ]);
  assert.deepEqual(report.perLabel, [
    { label: "Bed", n: 1, correct: 0, accuracy: 0 },
    { label: "Chair", n: 2, correct: 1, accuracy: 0.5 },
  ]);
});

test("empty gold scores 0 overall and 0 macro", () => {
  const report = scoreItemLabels([], [{ image_id: "a", predicted_label: "Chair" }]);
  assert.equal(report.n, 0);
  assert.equal(report.correct, 0);
  assert.equal(report.overall, 0);
  assert.equal(report.macro, 0);
  assert.equal(report.anyCorrect, 0);
  assert.equal(report.anyCorrectOverall, 0);
  assert.deepEqual(report.perLabel, []);
});

test("a secondary all_labels hit does not change the primary headline score", () => {
  const gold = [
    { image_id: "bed-guitar", label: "Bed", all_labels: ["Bed", "Guitar"] },
    { image_id: "chair", label: "Chair", all_labels: ["Chair"] },
  ];
  const report = scoreItemLabels(gold, [
    { image_id: "bed-guitar", predicted_label: "Guitar" },
    { image_id: "chair", predicted_label: "Chair" },
  ]);
  assert.equal(report.correct, 1);
  assert.equal(report.overall, 0.5);
  assert.equal(report.anyCorrect, 2);
  assert.equal(report.anyCorrectOverall, 1);
  assert.deepEqual(report.misses, [{ image_id: "bed-guitar", label: "Bed", predicted_label: "Guitar" }]);
  assert.deepEqual(report.anyCorrectHits, [
    {
      image_id: "bed-guitar",
      label: "Bed",
      predicted_label: "Guitar",
      all_labels: ["Bed", "Guitar"],
    },
  ]);
});

test("a prediction that is not in all_labels is a miss on both scores", () => {
  const gold = [{ image_id: "a", label: "Chest of drawers", all_labels: ["Chest of drawers"] }];
  const report = scoreItemLabels(gold, [{ image_id: "a", predicted_label: "Cabinetry" }]);
  assert.equal(report.correct, 0);
  assert.equal(report.anyCorrect, 0);
  assert.deepEqual(report.anyCorrectHits, []);
  assert.deepEqual(report.misses, [
    { image_id: "a", label: "Chest of drawers", predicted_label: "Cabinetry" },
  ]);
});

test("merging water and flood raises the match count and is a rescore, not a new run", () => {
  const gold = [
    { image_id: "w1", label: "Water damage" },
    { image_id: "f1", label: "Flood damage" },
    { image_id: "f2", label: "Flood damage" },
    { image_id: "fire", label: "Fire damage" },
  ];
  const predictions = [
    { image_id: "w1", predicted_label: "Flood damage" },
    { image_id: "f1", predicted_label: "Water damage" },
    { image_id: "f2", predicted_label: "Fire damage" },
    { image_id: "fire", predicted_label: "Fire damage" },
  ];
  const fourType = scoreItemLabels(gold, predictions);
  assert.equal(fourType.correct, 1);
  const merged = scoreRoomDamage(gold, predictions);
  assert.equal(merged.correct, 3);
  assert.equal(merged.n, 4);
  assert.deepEqual(merged.misses, [{ image_id: "f2", label: "Water or flood damage", predicted_label: "Fire damage" }]);
});
