// Storage adapter for photo originals and backup chunks. $0, local only.
// One interface, two implementations: memory (tests) and disk (this machine).
// Objects are keyed by their SHA256. Bytes are verified against the key on
// the way in and on the way out, so a stored object can never silently
// become a different photo. Disk writes are atomic: a temp file in the same
// folder, then a rename, so an interrupted write never leaves a half object
// under a good hash name. Originals are never altered, only copied.
// A future object storage service (held spending decision) implements this
// same interface; nothing above this layer changes when that day comes.
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

const HASH_RE = /^[0-9a-f]{64}$/;
export function assertHash(sha256: string): void {
  if (!HASH_RE.test(sha256)) throw new Error(`Storage key is not a SHA256 hash: ${sha256}`);
}

export class StorageCorruptionError extends Error {}

export interface PutResult { stored: boolean; duplicate: boolean; sizeBytes: number }

export interface StorageAdapter {
  /** Store bytes under their hash. Same bytes again is a duplicate, not a second copy. */
  put(sha256: string, bytes: Uint8Array): Promise<PutResult>;
  /** Bytes for a hash, verified. Null when absent. Throws when stored bytes no longer match the hash. */
  get(sha256: string): Promise<Uint8Array | null>;
  has(sha256: string): Promise<boolean>;
  list(): Promise<string[]>;
  remove(sha256: string): Promise<boolean>;
  totalBytes(): Promise<number>;
}

function verifyKey(sha256: string, bytes: Uint8Array): void {
  assertHash(sha256);
  const actual = sha256Hex(bytes);
  if (actual !== sha256)
    throw new StorageCorruptionError(`Bytes hash to ${actual}, not the storage key ${sha256}. Refused, nothing stored or returned under the wrong name.`);
}

export class MemoryStorageAdapter implements StorageAdapter {
  private objects = new Map<string, Uint8Array>();
  async put(sha256: string, bytes: Uint8Array): Promise<PutResult> {
    verifyKey(sha256, bytes);
    if (this.objects.has(sha256)) return { stored: false, duplicate: true, sizeBytes: bytes.length };
    this.objects.set(sha256, Uint8Array.from(bytes));
    return { stored: true, duplicate: false, sizeBytes: bytes.length };
  }
  async get(sha256: string): Promise<Uint8Array | null> {
    assertHash(sha256);
    const held = this.objects.get(sha256);
    if (!held) return null;
    verifyKey(sha256, held);
    return Uint8Array.from(held);
  }
  async has(sha256: string): Promise<boolean> { assertHash(sha256); return this.objects.has(sha256); }
  async list(): Promise<string[]> { return [...this.objects.keys()].sort(); }
  async remove(sha256: string): Promise<boolean> { assertHash(sha256); return this.objects.delete(sha256); }
  async totalBytes(): Promise<number> {
    let n = 0; for (const b of this.objects.values()) n += b.length; return n;
  }
}

export class DiskStorageAdapter implements StorageAdapter {
  private rootDir: string;
  constructor(rootDir: string) { this.rootDir = rootDir; }
  private pathFor(sha256: string): string {
    assertHash(sha256);
    // Sharded by the first four hash characters so one folder never holds
    // thousands of files.
    return join(this.rootDir, sha256.slice(0, 2), sha256.slice(2, 4), `${sha256}.bin`);
  }
  async put(sha256: string, bytes: Uint8Array): Promise<PutResult> {
    verifyKey(sha256, bytes);
    const target = this.pathFor(sha256);
    const held = await this.get(sha256).catch(() => null);
    if (held) return { stored: false, duplicate: true, sizeBytes: held.length };
    await mkdir(join(this.rootDir, sha256.slice(0, 2), sha256.slice(2, 4)), { recursive: true });
    const tmp = `${target}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    await writeFile(tmp, bytes);
    await rename(tmp, target);
    return { stored: true, duplicate: false, sizeBytes: bytes.length };
  }
  async get(sha256: string): Promise<Uint8Array | null> {
    let bytes: Buffer;
    try { bytes = await readFile(this.pathFor(sha256)); }
    catch { return null; }
    verifyKey(sha256, bytes);
    return Uint8Array.from(bytes);
  }
  async has(sha256: string): Promise<boolean> {
    try { await readFile(this.pathFor(sha256)); return true; } catch { return false; }
  }
  async list(): Promise<string[]> {
    const out: string[] = [];
    const walk = async (dir: string): Promise<void> => {
      let entries;
      try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        if (e.isDirectory()) await walk(join(dir, e.name));
        else if (e.name.endsWith(".bin")) {
          const hash = e.name.slice(0, -4);
          if (HASH_RE.test(hash)) out.push(hash);
        }
      }
    };
    await walk(this.rootDir);
    return out.sort();
  }
  async remove(sha256: string): Promise<boolean> {
    try { await rm(this.pathFor(sha256)); return true; } catch { return false; }
  }
  async totalBytes(): Promise<number> {
    let n = 0;
    for (const hash of await this.list()) {
      const b = await this.get(hash);
      if (b) n += b.length;
    }
    return n;
  }
}
