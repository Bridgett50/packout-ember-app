// Synthetic bytes only. No real photos, no claim data, no network, $0.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  MemoryStorageAdapter, DiskStorageAdapter, sha256Hex, StorageCorruptionError,
} from "../server/storage-adapter.ts";
import {
  CHUNK_BYTES, createBundle, parseManifest, serializeManifest, allChunkHashes,
  missingChunks, assembleFile, importBundleChunks, exportFileFromStorage, chunkBytes,
} from "../server/backup-bundle.ts";
// @ts-ignore plain mjs test fixture builder
import { syntheticJpeg } from "../scripts/synthetic-jpeg.mjs";

const photo = (id: string) => syntheticJpeg(id) as Uint8Array;
const sameBytes = (a: Uint8Array | null, b: Uint8Array) =>
  !!a && a.length === b.length && sha256Hex(a) === sha256Hex(b);
// A file bigger than one chunk, built from repeated synthetic photos.
const bigFile = (id: string) => {
  const parts: Uint8Array[] = [];
  let total = 0;
  while (total <= CHUNK_BYTES) { const p = photo(`${id}-${parts.length}`); parts.push(p); total += p.length; }
  const out = new Uint8Array(total);
  let off = 0; for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
};

test("storage adapter: put, get, has, list, remove, hash verified both ways", async () => {
  const s = new MemoryStorageAdapter();
  const bytes = photo("a");
  const hash = sha256Hex(bytes);
  assert.deepEqual(await s.put(hash, bytes), { stored: true, duplicate: false, sizeBytes: bytes.length });
  assert.deepEqual(await s.put(hash, bytes), { stored: false, duplicate: true, sizeBytes: bytes.length });
  assert.equal(await s.has(hash), true);
  assert.deepEqual(await s.list(), [hash]);
  assert.ok(sameBytes(await s.get(hash), bytes));
  assert.equal(await s.totalBytes(), bytes.length);
  await assert.rejects(() => s.put(hash, photo("different")), StorageCorruptionError);
  assert.equal(await s.get(sha256Hex(photo("absent"))), null);
  assert.equal(await s.remove(hash), true);
  assert.equal(await s.has(hash), false);
});

test("disk adapter: atomic round trip on disk, duplicate stores nothing twice", async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-storage-"));
  try {
    const s = new DiskStorageAdapter(dir);
    const bytes = bigFile("disk");
    const hash = sha256Hex(bytes);
    assert.equal((await s.put(hash, bytes)).stored, true);
    assert.equal((await s.put(hash, bytes)).duplicate, true);
    assert.ok(sameBytes(await s.get(hash), bytes));
    assert.deepEqual(await s.list(), [hash]);
    assert.equal(await s.totalBytes(), bytes.length);
    // A fresh adapter over the same folder sees the same object: restart safe.
    const again = new DiskStorageAdapter(dir);
    assert.ok(sameBytes(await again.get(hash), bytes));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("bundle: chunking splits at 1 MiB, hashes line up, manifest survives JSON", () => {
  const big = bigFile("big");
  const { manifest, chunks } = createBundle([
    { name: "big.jpg", bytes: big, capturedAt: "2024-03-15T10:30:00", dateSource: "exif" },
    { name: "small.jpg", bytes: photo("small") },
  ], "2026-12-22T00:00:00Z");
  assert.equal(manifest.uniqueFiles, 2);
  assert.ok(manifest.files[0].chunks.length >= 2, "big file spans more than one chunk");
  assert.equal(manifest.uniqueChunks, chunks.size);
  const round = parseManifest(serializeManifest(manifest));
  assert.deepEqual(round, manifest);
  assert.equal(chunkBytes(big).fileSha256, manifest.files[0].sha256);
});

test("bundle: same photo under two names is carried once and counted as a duplicate", () => {
  const bytes = photo("same");
  const { manifest, chunks } = createBundle([
    { name: "first.jpg", bytes }, { name: "copy.jpg", bytes },
  ]);
  assert.equal(manifest.uniqueFiles, 1);
  assert.equal(manifest.duplicateFiles, 1);
  assert.equal(manifest.totalBytes, bytes.length);
  assert.equal(allChunkHashes(manifest).length, chunks.size);
});

test("bundle resume: missingChunks names only what the receiver lacks, then assembly is exact", () => {
  const big = bigFile("resume");
  const { manifest, chunks } = createBundle([{ name: "big.jpg", bytes: big }]);
  const held = new Map(chunks);
  const firstHash = manifest.files[0].chunks[0];
  held.delete(firstHash);
  // Receiver holds every chunk except the first: only that one must travel.
  assert.deepEqual(missingChunks(manifest, held.keys()), [firstHash]);
  assert.throws(() => assembleFile(manifest.files[0], (h) => held.get(h) ?? null), /missing/);
  held.set(firstHash, chunks.get(firstHash)!);
  assert.deepEqual(missingChunks(manifest, held.keys()), []);
  assert.ok(sameBytes(assembleFile(manifest.files[0], (h) => held.get(h) ?? null), big));
});

test("bundle: a corrupt chunk is refused by hash, never assembled into a photo", () => {
  const bytes = photo("corrupt");
  const { manifest, chunks } = createBundle([{ name: "c.jpg", bytes }]);
  const bad = new Map(chunks);
  const hash = manifest.files[0].chunks[0];
  const altered = Uint8Array.from(bad.get(hash)!); altered[0] ^= 1;
  bad.set(hash, altered);
  assert.throws(() => assembleFile(manifest.files[0], (h) => bad.get(h) ?? null), /does not match its hash/);
});

test("bundle to storage and back: import dedupes on reimport, export is byte exact", async () => {
  const s = new MemoryStorageAdapter();
  const a = photo("ea"), b = bigFile("eb");
  const bundle = createBundle([{ name: "a.jpg", bytes: a }, { name: "b.jpg", bytes: b }]);
  const first = await importBundleChunks(bundle, s);
  assert.equal(first.storedChunks, bundle.chunks.size);
  assert.equal(first.duplicateChunks, 0);
  const second = await importBundleChunks(bundle, s);
  assert.equal(second.storedChunks, 0);
  assert.equal(second.duplicateChunks, bundle.chunks.size);
  assert.ok(sameBytes(await exportFileFromStorage(bundle.manifest.files[0], s), a));
  assert.ok(sameBytes(await exportFileFromStorage(bundle.manifest.files[1], s), b));
  assert.equal(await s.totalBytes(), first.storedBytes);
});

test("empty files are refused at chunking, corrupt manifests are refused plainly", () => {
  assert.throws(() => chunkBytes(new Uint8Array(0)), /Empty file/);
  assert.throws(() => parseManifest("not json"), /not valid JSON/);
  assert.throws(() => parseManifest(JSON.stringify({ version: 99 })), /not a version 1/);
});
