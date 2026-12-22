// Synthetic photos only. No real photos, no claim data, no network, $0.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createIntake, enqueuePhotos, processIntake } from "../server/photo-intake.ts";
import {
  buildIdentificationQueue, localMockDescriber, REVIEW_CONFIDENCE_FLOOR,
  type Describer,
} from "../server/identify-queue.ts";
// @ts-ignore plain mjs test fixture builder
import { syntheticJpeg } from "../scripts/synthetic-jpeg.mjs";

const file = (id: string) => ({ name: `synthetic-${id}.jpg`, bytes: syntheticJpeg(id) as Uint8Array });

function intakeWith(ids: string[]) {
  let { state } = enqueuePhotos(createIntake({ ownerClaimMode: true }), ids.map(file));
  ({ state } = processIntake(state));
  return state;
}

test("local $0 path identifies nothing: every draft goes to review, fields stay Unknown", () => {
  const run = buildIdentificationQueue(intakeWith(["a", "b", "c"]).records);
  assert.equal(run.costUsd, 0);
  assert.equal(run.readyCount, 0);
  assert.equal(run.reviewCount, 3);
  assert.equal(run.reviewQueue.length, 3);
  for (const d of run.drafts) {
    assert.equal(d.status, "needs_review");
    assert.equal(d.description, null);
    assert.equal(d.brand, null);
    assert.equal(d.confidence, null);
    assert.match(d.reviewReasons.join(" "), /free local path does not identify/);
  }
});

test("injected describer: high confidence with a description is ready, low confidence goes to review", () => {
  const describer: Describer = (r) => r.name.includes("-a")
    ? { description: "Synthetic chair, wood", room: "Synthetic room", category: "Furniture",
        brand: null, model: null, condition: "Good", damage: "Water",
        confidence: 0.95, source: "injected" }
    : { description: "Synthetic blur, maybe a lamp", room: null, category: null,
        brand: null, model: null, condition: null, damage: null,
        confidence: 0.4, source: "injected" };
  const run = buildIdentificationQueue(intakeWith(["a", "b"]).records, describer);
  assert.equal(run.readyCount, 1);
  assert.equal(run.reviewCount, 1);
  const ready = run.drafts.find((d) => d.status === "draft_ready")!;
  assert.equal(ready.description, "Synthetic chair, wood");
  assert.equal(ready.brand, null, "a field the describer did not supply stays Unknown, never filled in");
  const low = run.reviewQueue[0];
  assert.ok(low.confidence! < REVIEW_CONFIDENCE_FLOOR);
  assert.match(low.reviewReasons.join(" "), /below the review floor/);
});

test("confidence exactly at the floor is ready, just below it is not", () => {
  const at: Describer = () => ({ description: "Synthetic item", room: null, category: null,
    brand: null, model: null, condition: null, damage: null,
    confidence: REVIEW_CONFIDENCE_FLOOR, source: "injected" });
  const below: Describer = () => ({ description: "Synthetic item", room: null, category: null,
    brand: null, model: null, condition: null, damage: null,
    confidence: REVIEW_CONFIDENCE_FLOOR - 0.01, source: "injected" });
  const state = intakeWith(["x"]);
  assert.equal(buildIdentificationQueue(state.records, at).readyCount, 1);
  assert.equal(buildIdentificationQueue(state.records, below).reviewCount, 1);
});

test("duplicates never produce a second draft, failed photos go to review with the reason", () => {
  const a = file("dup");
  let { state } = enqueuePhotos(createIntake({ ownerClaimMode: true }),
    [a, { name: "copy.jpg", bytes: Uint8Array.from(a.bytes) }, file("ok")]);
  // Force one failure through a throwing handler, then run the queue.
  ({ state } = processIntake(state, { identify: (r) => {
    if (r.name.includes("ok")) throw new Error("synthetic handler failure");
    return { kind: "local_mock", label: "mock", description: null, confidence: null, costUsd: 0 };
  } }));
  const run = buildIdentificationQueue(state.records);
  assert.equal(run.duplicatesSkipped, 1);
  assert.equal(run.drafts.length, 2);
  const failed = run.drafts.find((d) => d.photoName.includes("ok"))!;
  assert.equal(failed.status, "needs_review");
  assert.match(failed.reviewReasons.join(" "), /did not finish intake/);
});

test("running the queue twice over the same records gives the same drafts, no double count", () => {
  const state = intakeWith(["a", "b"]);
  const one = buildIdentificationQueue(state.records);
  const two = buildIdentificationQueue(state.records);
  assert.deepEqual(two, one);
  assert.deepEqual(one.drafts.map((d) => d.id), ["item-from-ph-1", "item-from-ph-2"]);
});

test("photo evidence stays linked: every draft carries the photo name, hash, and date", () => {
  const run = buildIdentificationQueue(intakeWith(["linked"]).records, localMockDescriber);
  const d = run.drafts[0];
  assert.equal(d.photoName, "synthetic-linked.jpg");
  assert.match(d.photoSha256, /^[0-9a-f]{64}$/);
  assert.equal(d.capturedAt, "2024-03-15T10:30:00");
});
