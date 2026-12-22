// Synthetic photos only, built in memory. No real photo and no claim data.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createIntake, enqueuePhotos, processIntake, pauseIntake, resumeIntake,
  serializeIntake, restoreIntake, intakeProgress, parseExifDateTimeOriginal,
  sha256Hex, verifyOriginal, reservePaidDescribe, resolveIntakeCaps, requeueFailed,
} from "../server/photo-intake.ts";
// @ts-ignore plain mjs test fixture builder
import { syntheticJpeg } from "../scripts/synthetic-jpeg.mjs";

const file = (id: string, over: Record<string, unknown> = {}) =>
  ({ name: `synthetic-${id}.jpg`, bytes: syntheticJpeg(id, over), fileDate: "2025-01-02T00:00:00Z" });

test("EXIF DateTimeOriginal parses in both byte orders, with no invented timezone", () => {
  assert.equal(parseExifDateTimeOriginal(syntheticJpeg("a", { little: true })), "2024-03-15T10:30:00");
  assert.equal(parseExifDateTimeOriginal(syntheticJpeg("a", { little: false })), "2024-03-15T10:30:00");
  assert.equal(parseExifDateTimeOriginal(syntheticJpeg("a", { exif: "2019:12:31 23:59:58" })), "2019-12-31T23:59:58");
});
test("EXIF refuses non JPEGs, missing EXIF, and impossible dates", () => {
  assert.equal(parseExifDateTimeOriginal(new Uint8Array([1, 2, 3, 4])), null);
  assert.equal(parseExifDateTimeOriginal(syntheticJpeg("a", { exif: null })), null);
  assert.equal(parseExifDateTimeOriginal(syntheticJpeg("a", { exif: "2024:02:31 10:00:00" })), null);
  assert.equal(parseExifDateTimeOriginal(syntheticJpeg("a", { exif: "0000:00:00 00:00:00" })), null);
  assert.equal(parseExifDateTimeOriginal(syntheticJpeg("a").subarray(0, 20)), null);
});
test("date falls back EXIF, then file date, then unknown", () => {
  const { state } = enqueuePhotos(createIntake({ ownerClaimMode: true }), [
    file("exif"),
    { name: "noexif.jpg", bytes: syntheticJpeg("n", { exif: null }), fileDate: "2025-06-01T12:00:00Z" },
    { name: "nodate.jpg", bytes: syntheticJpeg("u", { exif: null }) },
  ]);
  assert.deepEqual(state.records.map((r) => r.dateSource), ["exif", "file", "unknown"]);
  assert.equal(state.records[2].capturedAt, null);
});
test("SHA256 dedupe: same bytes under a new name count once, duplicate named", () => {
  const a = file("a");
  const r = enqueuePhotos(createIntake({ ownerClaimMode: true }),
    [a, { name: "copy-of-a.jpg", bytes: Buffer.from(a.bytes) }, file("b")]);
  assert.deepEqual([r.added, r.duplicates], [2, 1]);
  const p = intakeProgress(r.state);
  assert.deepEqual([p.uniquePhotos, p.duplicates, p.queued], [2, 1, 2]);
  assert.equal(r.state.records[1].duplicateOf, r.state.records[0].id);
  // Re-enqueueing the same batch adds nothing new.
  const again = enqueuePhotos(r.state, [a, file("b")]);
  assert.deepEqual([again.added, again.duplicates], [0, 2]);
  assert.equal(intakeProgress(again.state).uniquePhotos, 2);
});
test("originals unaltered: bytes not mutated, hash in equals hash out", () => {
  const a = file("a");
  const before = Buffer.from(a.bytes);
  const { state } = enqueuePhotos(createIntake({ ownerClaimMode: true }), [a]);
  assert.deepEqual(Buffer.from(a.bytes), before);
  assert.equal(state.records[0].sha256, sha256Hex(before));
  assert.equal(verifyOriginal(state.records[0], a.bytes), true);
  const altered = Buffer.from(a.bytes); altered[altered.length - 3] ^= 1;
  assert.equal(verifyOriginal(state.records[0], altered), false);
});
test("pause stops the queue, resume finishes it, done never runs twice", () => {
  let { state } = enqueuePhotos(createIntake({ ownerClaimMode: true }),
    Array.from({ length: 10 }, (_, i) => file(`p${i}`)));
  state = processIntake(state, { limit: 4 }).state;
  state = pauseIntake(state);
  assert.equal(processIntake(state).processed, 0);
  assert.equal(intakeProgress(state).done, 4);
  state = processIntake(resumeIntake(state)).state;
  const p = intakeProgress(state);
  assert.deepEqual([p.done, p.queued, p.complete], [10, 0, true]);
  assert.equal(processIntake(state).processed, 0);
  assert.ok(state.records.every((r) => r.attempts === 1));
});
test("interruption: serialize mid run, restore, mid processing photo requeues, no loss, no double", () => {
  let { state } = enqueuePhotos(createIntake({ ownerClaimMode: true }),
    [...Array.from({ length: 20 }, (_, i) => file(`r${i}`)), file("r0")]);
  state = processIntake(state, { limit: 7 }).state;
  // Simulate a crash with one photo caught mid processing.
  const crashed = { ...state, records: state.records.map((r, i) => i === 7 ? { ...r, status: "processing" as const } : r) };
  const restored = restoreIntake(serializeIntake(crashed));
  assert.deepEqual(
    [intakeProgress(restored).done, intakeProgress(restored).queued, intakeProgress(restored).duplicates],
    [7, 13, 1]);
  const finished = processIntake(restored).state;
  const p = intakeProgress(finished);
  assert.deepEqual([p.uniquePhotos, p.done, p.duplicates, p.failed, p.complete], [20, 20, 1, 0, true]);
  assert.equal(new Set(finished.records.filter((r) => r.status === "done").map((r) => r.sha256)).size, 20);
});
test("corrupt or double counting state is refused plainly", () => {
  assert.throws(() => restoreIntake("not json"), /not valid JSON/);
  assert.throws(() => restoreIntake(JSON.stringify({ version: 2, records: [], nextSeq: 1 })), /not version 1/);
  const { state } = enqueuePhotos(createIntake({ ownerClaimMode: true }), [file("a")]);
  const doubled = { ...state, records: [state.records[0], { ...state.records[0], id: "ph-99", seq: 99 }] };
  assert.throws(() => restoreIntake(JSON.stringify(doubled)), /twice/);
});
test("a failing photo is named and kept, the queue keeps going, requeue is deliberate", () => {
  let { state } = enqueuePhotos(createIntake({ ownerClaimMode: true }), [file("a"), file("b"), file("c")]);
  state = processIntake(state, { identify: (r) => {
    if (r.name.includes("-b")) throw new Error("synthetic read failure");
    return { kind: "local_mock", label: "LOCAL MOCK", description: null, confidence: null, costUsd: 0 };
  } }).state;
  assert.deepEqual([intakeProgress(state).done, intakeProgress(state).failed], [2, 1]);
  assert.match(state.records[1].error ?? "", /synthetic read failure/);
  state = processIntake(requeueFailed(state)).state;
  assert.equal(intakeProgress(state).done, 3);
});
test("the $0 mock stub identifies nothing and says so", () => {
  let { state } = enqueuePhotos(createIntake({ ownerClaimMode: true }), [file("a")]);
  state = processIntake(state).state;
  const result = state.records[0].result;
  assert.equal(result?.costUsd, 0);
  assert.equal(result?.description, null);
  assert.match(result?.label ?? "", /LOCAL MOCK, \$0, not an identification/);
});
test("owner claim mode: local intake uncapped, paid describes finite and capped in every mode", () => {
  const owner = resolveIntakeCaps({ ownerClaimMode: true });
  assert.deepEqual([owner.maxPhotos, owner.maxBytesPerFile], [null, null]);
  assert.equal(owner.paidDescribeCap, 30);
  assert.equal(resolveIntakeCaps({ ownerClaimMode: true, paidDescribeCap: Infinity as any }).paidDescribeCap, 30);
  assert.equal(resolveIntakeCaps({ ownerClaimMode: true, paidDescribeCap: 500 }).paidDescribeCap, 500);
  assert.equal(resolveIntakeCaps({}).maxPhotos, 500);
  let state = createIntake({ ownerClaimMode: true, paidDescribeCap: 2 });
  assert.equal((state = reservePaidDescribe(state).state), state);
  state = reservePaidDescribe(state).state;
  const blocked = reservePaidDescribe(state);
  assert.equal(blocked.ok, false);
  assert.match(blocked.reason ?? "", /Paid describe cap of 2 reached/);
  assert.equal(blocked.state.paidDescribesReserved, 2);
});
test("non owner local cap rejects by name, never silently; empty files rejected", () => {
  const r = enqueuePhotos(createIntake({ maxPhotos: 2 }),
    [file("a"), file("b"), file("c"), { name: "empty.jpg", bytes: new Uint8Array(0) }]);
  assert.equal(r.added, 2);
  assert.equal(r.rejected.length, 2);
  assert.match(r.rejected[0].reason, /cap of 2/);
  assert.match(r.rejected[1].reason, /empty/);
});
test("progress counts are exact at every stage", () => {
  let { state } = enqueuePhotos(createIntake({ ownerClaimMode: true }),
    [...Array.from({ length: 5 }, (_, i) => file(`s${i}`)),
     { name: "nodate.jpg", bytes: syntheticJpeg("nd", { exif: null }) }, file("s0")]);
  let p = intakeProgress(state);
  assert.deepEqual([p.totalRecords, p.uniquePhotos, p.queued, p.duplicates, p.exifDated, p.undated], [7, 6, 6, 1, 5, 1]);
  state = processIntake(state, { limit: 6 }).state;
  p = intakeProgress(state);
  assert.deepEqual([p.done, p.queued, p.complete], [6, 0, true]);
});

// Independent checker FAIL fixes, 2026-12-21. Synthetic only.
test("paid describe cap has a hard ceiling and tampered restored state is refused", async () => {
  const { MAX_PAID_DESCRIBE_CAP } = await import("../server/photo-intake.ts");
  assert.equal(MAX_PAID_DESCRIBE_CAP, 500);
  assert.equal(resolveIntakeCaps({ ownerClaimMode: true, paidDescribeCap: 500 }).paidDescribeCap, 500);
  assert.equal(resolveIntakeCaps({ ownerClaimMode: true, paidDescribeCap: 501 }).paidDescribeCap, 500);
  assert.equal(resolveIntakeCaps({ ownerClaimMode: true, paidDescribeCap: Number.MAX_SAFE_INTEGER }).paidDescribeCap, 500);
  const { state } = enqueuePhotos(createIntake({ ownerClaimMode: true }), [file("a")]);
  const tamperedCap = { ...state, caps: { ...state.caps, paidDescribeCap: 100000 } };
  assert.throws(() => restoreIntake(JSON.stringify(tamperedCap)), /hard ceiling/);
  const tamperedCount = { ...state, paidDescribesReserved: 501 };
  assert.throws(() => restoreIntake(JSON.stringify(tamperedCount)), /hard ceiling/);
  // A clean state at the ceiling still restores.
  const atCeiling = { ...state, caps: { ...state.caps, paidDescribeCap: 500 }, paidDescribesReserved: 500 };
  assert.equal(restoreIntake(JSON.stringify(atCeiling)).caps.paidDescribeCap, 500);
  assert.equal(reservePaidDescribe(restoreIntake(JSON.stringify(atCeiling))).ok, false);
});
