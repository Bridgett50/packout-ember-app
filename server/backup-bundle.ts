// Backup bundle: the $0 sync and storage path between the phone app and
// this machine. A bundle is a plain manifest plus content addressed chunks.
// Photo bytes are split into chunks of at most 1 MiB. Every chunk is keyed
// by its own SHA256, and every file entry carries the whole file SHA256, so
// a transfer can be checked at both levels and a corrupt chunk is named,
// never silently assembled into a photo.
//
// Resume works like this: the receiving side lists the chunk hashes it
// already holds, missingChunks says exactly which chunks still have to
// travel, and only those move. Sending the same bundle twice stores nothing
// twice, because chunks and files dedupe by hash. The manifest is JSON and
// carries no photo bytes, so it can be inspected safely. No network, no
// provider, no spending in this file: the caller decides how chunks travel
// (file download and upload, cable, or a future paid service).
import { sha256Hex, type StorageAdapter } from "./storage-adapter.ts";

export const BUNDLE_VERSION = 1;
export const CHUNK_BYTES = 1024 * 1024; // 1 MiB

export interface BundleFileInput {
  name: string;
  bytes: Uint8Array;
  capturedAt?: string | null;
  dateSource?: "exif" | "file" | "unknown";
}

export interface BundleFileEntry {
  name: string;
  sha256: string;              // whole file hash
  sizeBytes: number;
  capturedAt: string | null;
  dateSource: "exif" | "file" | "unknown";
  chunks: string[];            // chunk hashes, in order
}

export interface BundleManifest {
  version: typeof BUNDLE_VERSION;
  kind: "packout-backup-bundle";
  createdAt: string;
  chunkBytes: number;
  files: BundleFileEntry[];
  uniqueFiles: number;
  duplicateFiles: number;      // same bytes under another name, counted once
  totalBytes: number;          // unique files only
  uniqueChunks: number;
}

export interface BuiltBundle {
  manifest: BundleManifest;
  chunks: Map<string, Uint8Array>;   // chunk hash to bytes, unique chunks only
}

/** Split bytes into hash keyed chunks. Empty input is refused, never bundled as a photo. */
export function chunkBytes(bytes: Uint8Array): { fileSha256: string; chunks: { sha256: string; bytes: Uint8Array }[] } {
  if (bytes.length === 0) throw new Error("Empty file cannot be bundled. Nothing was chunked.");
  const chunks: { sha256: string; bytes: Uint8Array }[] = [];
  for (let off = 0; off < bytes.length; off += CHUNK_BYTES) {
    const part = bytes.subarray(off, Math.min(off + CHUNK_BYTES, bytes.length));
    chunks.push({ sha256: sha256Hex(part), bytes: Uint8Array.from(part) });
  }
  return { fileSha256: sha256Hex(bytes), chunks };
}

export function createBundle(files: BundleFileInput[], createdAt = new Date().toISOString()): BuiltBundle {
  const chunks = new Map<string, Uint8Array>();
  const entries: BundleFileEntry[] = [];
  const seenFiles = new Set<string>();
  let duplicates = 0, totalBytes = 0;
  for (const f of files) {
    const { fileSha256, chunks: parts } = chunkBytes(f.bytes);
    if (seenFiles.has(fileSha256)) {
      // Same photo under another name: recorded as a duplicate count, its
      // bytes and chunks are not carried a second time.
      duplicates++;
      continue;
    }
    seenFiles.add(fileSha256);
    for (const p of parts) if (!chunks.has(p.sha256)) chunks.set(p.sha256, p.bytes);
    entries.push({
      name: f.name, sha256: fileSha256, sizeBytes: f.bytes.length,
      capturedAt: f.capturedAt ?? null, dateSource: f.dateSource ?? "unknown",
      chunks: parts.map((p) => p.sha256),
    });
    totalBytes += f.bytes.length;
  }
  return {
    manifest: {
      version: BUNDLE_VERSION, kind: "packout-backup-bundle", createdAt,
      chunkBytes: CHUNK_BYTES, files: entries,
      uniqueFiles: entries.length, duplicateFiles: duplicates,
      totalBytes, uniqueChunks: chunks.size,
    },
    chunks,
  };
}

export function serializeManifest(m: BundleManifest): string { return JSON.stringify(m); }

export function parseManifest(json: string): BundleManifest {
  let raw: any;
  try { raw = JSON.parse(json); } catch { throw new Error("Bundle manifest is not valid JSON. Nothing was loaded."); }
  if (!raw || raw.version !== BUNDLE_VERSION || raw.kind !== "packout-backup-bundle" || !Array.isArray(raw.files))
    throw new Error("Bundle manifest is not a version 1 PackOut backup bundle. Nothing was loaded.");
  for (const e of raw.files) {
    if (!e || typeof e.name !== "string" || !/^[0-9a-f]{64}$/.test(e.sha256 ?? "") ||
        !Array.isArray(e.chunks) || e.chunks.some((c: unknown) => typeof c !== "string" || !/^[0-9a-f]{64}$/.test(c)))
      throw new Error(`Bundle file entry is corrupt (${e?.name ?? "no name"}). Nothing was loaded.`);
  }
  return raw as BundleManifest;
}

/** Every chunk hash the manifest needs, unique and sorted. */
export function allChunkHashes(m: BundleManifest): string[] {
  const set = new Set<string>();
  for (const e of m.files) for (const c of e.chunks) set.add(c);
  return [...set].sort();
}

/** The resume list: exactly the chunks the receiver does not hold yet. */
export function missingChunks(m: BundleManifest, have: Iterable<string>): string[] {
  const held = new Set(have);
  return allChunkHashes(m).filter((h) => !held.has(h));
}

/**
 * Reassemble one file from a chunk source. Every chunk is hash checked and
 * the finished file is hash checked against the manifest. A missing or
 * corrupt chunk throws a plain error naming the file; no partial photo is
 * ever returned as if it were whole.
 */
export function assembleFile(
  entry: BundleFileEntry,
  getChunk: (sha256: string) => Uint8Array | null,
): Uint8Array {
  const parts: Uint8Array[] = [];
  let total = 0;
  for (const hash of entry.chunks) {
    const chunk = getChunk(hash);
    if (!chunk) throw new Error(`Chunk ${hash} for ${entry.name} is missing. The file was not assembled.`);
    if (sha256Hex(chunk) !== hash)
      throw new Error(`Chunk for ${entry.name} does not match its hash ${hash}. The file was not assembled.`);
    parts.push(chunk); total += chunk.length;
  }
  if (total !== entry.sizeBytes)
    throw new Error(`${entry.name} assembled to ${total} bytes, manifest says ${entry.sizeBytes}. The file was not accepted.`);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  if (sha256Hex(out) !== entry.sha256)
    throw new Error(`${entry.name} assembled bytes do not match the file hash in the manifest. The file was not accepted.`);
  return out;
}

/** Store every chunk of a bundle the storage does not already hold. */
export async function importBundleChunks(
  bundle: BuiltBundle,
  storage: StorageAdapter,
): Promise<{ storedChunks: number; duplicateChunks: number; storedBytes: number }> {
  let storedChunks = 0, duplicateChunks = 0, storedBytes = 0;
  for (const [hash, bytes] of bundle.chunks) {
    const r = await storage.put(hash, bytes);
    if (r.stored) { storedChunks++; storedBytes += bytes.length; } else duplicateChunks++;
  }
  return { storedChunks, duplicateChunks, storedBytes };
}

/** Read one whole file back out of storage through the manifest, verified. */
export async function exportFileFromStorage(
  entry: BundleFileEntry,
  storage: StorageAdapter,
): Promise<Uint8Array> {
  const cache = new Map<string, Uint8Array | null>();
  for (const hash of entry.chunks) cache.set(hash, await storage.get(hash));
  return assembleFile(entry, (h) => cache.get(h) ?? null);
}
