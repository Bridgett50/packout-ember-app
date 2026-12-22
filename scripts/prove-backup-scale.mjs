// Backup bundle and identification queue scale proof. Synthetic photos only.
// No claim photo, no claim data, no network, no model call, $0.
//
// Exact plan: 600 unique synthetic JPEGs plus 60 duplicate files (copies of
// the first 60 under new names) = 660 files.
// 1. Intake: enqueue all 660, process, expect 600 unique done, 60 duplicates.
// 2. Bundle: chunk the 600 unique photos, expect duplicate files carried once.
// 3. Resume: give the receiver every chunk except 25 named ones, expect
//    missingChunks to name exactly those 25, then deliver only those and
//    assemble every file byte exact from a disk storage adapter.
// 4. Reimport the same bundle, expect 0 new chunks stored.
// 5. Identification queue on the $0 local path: expect 600 drafts, 0 ready,
//    600 in review, nothing invented. With a synthetic high confidence
//    describer for half the photos: expect 300 ready, 300 in review.
// Pass means every count matches and every assembled file hash matches.
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { syntheticJpeg } from "./synthetic-jpeg.mjs";
import { createIntake, enqueuePhotos, processIntake, intakeProgress } from "../server/photo-intake.ts";
import { DiskStorageAdapter, MemoryStorageAdapter, sha256Hex } from "../server/storage-adapter.ts";
import { createBundle, missingChunks, importBundleChunks, exportFileFromStorage } from "../server/backup-bundle.ts";
import { buildIdentificationQueue } from "../server/identify-queue.ts";

const UNIQUE = 600, DUPLICATES = 60, WITHHELD = 25;
const lines = [];
const log = (s = "") => { lines.push(s); console.log(s); };
let failures = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  log(`${ok ? "PASS" : "FAIL"} ${label}: ${JSON.stringify(actual)}${ok ? "" : ` expected ${JSON.stringify(expected)}`}`);
};

log("PackOut backup bundle and identification scale proof");
log(`Run at ${new Date().toISOString()} on Node ${process.version}. Synthetic only, $0, no network, no model call.`);
log(`Plan: ${UNIQUE} unique + ${DUPLICATES} duplicates = ${UNIQUE + DUPLICATES} files, ${WITHHELD} chunks withheld for the resume test.`);
log("");
const started = performance.now();

// 1. Intake
const files = [];
for (let i = 0; i < UNIQUE; i++) files.push({ name: `synthetic-${i}.jpg`, bytes: syntheticJpeg(`s${i}`) });
for (let i = 0; i < DUPLICATES; i++) files.push({ name: `copy-of-${i}.jpg`, bytes: Buffer.from(files[i].bytes) });
let { state } = enqueuePhotos(createIntake({ ownerClaimMode: true }), files);
({ state } = processIntake(state));
const p = intakeProgress(state);
check("intake unique photos", p.uniquePhotos, UNIQUE);
check("intake duplicates", p.duplicates, DUPLICATES);
check("intake done", p.done, UNIQUE);
check("intake failed", p.failed, 0);

// 2. Bundle the unique photos only, as the phone export would after dedupe.
const uniqueRecords = state.records.filter((r) => r.status === "done");
const byteByName = new Map(files.map((f) => [f.name, f.bytes]));
const bundle = createBundle(uniqueRecords.map((r) => ({
  name: r.name, bytes: byteByName.get(r.name), capturedAt: r.capturedAt, dateSource: r.dateSource,
})));
check("bundle unique files", bundle.manifest.uniqueFiles, UNIQUE);
check("bundle duplicate files", bundle.manifest.duplicateFiles, 0);

// 3. Resume: receiver holds all chunks except the first WITHHELD chunk hashes.
const dir = mkdtempSync(join(tmpdir(), "packout-backup-scale-"));
try {
  const storage = new DiskStorageAdapter(dir);
  const allHashes = [...bundle.chunks.keys()].sort();
  const withheld = allHashes.slice(0, WITHHELD);
  const partial = { manifest: bundle.manifest, chunks: new Map(bundle.chunks) };
  for (const h of withheld) partial.chunks.delete(h);
  const firstImport = await importBundleChunks(partial, storage);
  check("first import stored chunks", firstImport.storedChunks, bundle.chunks.size - WITHHELD);
  const missing = missingChunks(bundle.manifest, await storage.list());
  check("missing chunks named exactly", missing, withheld);
  // Deliver only the missing chunks, then every file must assemble byte exact.
  const rest = { manifest: bundle.manifest, chunks: new Map(withheld.map((h) => [h, bundle.chunks.get(h)])) };
  const secondImport = await importBundleChunks(rest, storage);
  check("resume import stored only the missing chunks", secondImport.storedChunks, WITHHELD);
  let exact = 0;
  for (const entry of bundle.manifest.files) {
    const out = await exportFileFromStorage(entry, storage);
    if (sha256Hex(out) === entry.sha256) exact++;
  }
  check("files assembled byte exact from disk storage", exact, UNIQUE);

  // 4. Reimport: nothing stored twice.
  const again = await importBundleChunks(bundle, storage);
  check("reimport stored chunks", again.storedChunks, 0);
  check("reimport duplicate chunks", again.duplicateChunks, bundle.chunks.size);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
check("temp storage folder deleted", existsSync(dir), false);

// 5. Identification queue
const local = buildIdentificationQueue(state.records);
check("local path drafts", local.drafts.length, UNIQUE);
check("local path ready", local.readyCount, 0);
check("local path review", local.reviewCount, UNIQUE);
check("local path duplicates skipped", local.duplicatesSkipped, DUPLICATES);
check("local path cost", local.costUsd, 0);
const half = buildIdentificationQueue(state.records, (r) =>
  Number(r.name.match(/synthetic-(\d+)\.jpg/)?.[1] ?? 0) % 2 === 0
    ? { description: "Synthetic described item", room: "Synthetic room", category: null, brand: null,
        model: null, condition: null, damage: null, confidence: 0.9, source: "injected" }
    : { description: null, room: null, category: null, brand: null, model: null, condition: null,
        damage: null, confidence: null, source: "local_mock" });
check("synthetic describer ready", half.readyCount, UNIQUE / 2);
check("synthetic describer review", half.reviewCount, UNIQUE / 2);

log("");
log(`Elapsed: ${((performance.now() - started) / 1000).toFixed(1)} seconds.`);
log(failures === 0 ? "RESULT: PASS, every count matched." : `RESULT: FAIL, ${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
