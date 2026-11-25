// Holdout scoring: overall, per-label, and macro (per-label-averaged) accuracy. No live calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { scoreItemLabels } from "../server/score.ts";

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
  assert.deepEqual(report.perLabel, []);
});
