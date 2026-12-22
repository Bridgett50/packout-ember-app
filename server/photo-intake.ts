// Resumable photo intake queue. Pure state logic, no I/O, no network, no model
// calls, no spending. Originals are never altered: bytes are hashed, never
// rewritten, and the hash in must equal the hash out. SHA256 dedupe means the
// same photo is never counted twice. State serializes to plain JSON, so a run
// interrupted mid queue resumes exactly where it stopped.
// Owner claim mode: local intake is uncapped. Paid AI describes stay capped,
// separate, and finite, and nothing in this file can run one. The only
// identification here is a clearly labeled $0 local mock stub that identifies
// nothing. Synthetic fixtures only in tests.
import { createHash } from "node:crypto";

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

// ---- EXIF DateTimeOriginal, basic and tested ----

/**
 * Read EXIF DateTimeOriginal (tag 0x9003) from JPEG bytes. Handles both TIFF
 * byte orders, the Exif sub IFD pointer (0x8769), and inline or offset ASCII.
 * Returns "YYYY-MM-DDTHH:MM:SS" with no timezone, because EXIF carries none
 * here and inventing one would be a guess. Null when absent or unreadable.
 */
export function parseExifDateTimeOriginal(bytes: Uint8Array): string | null {
  const b = bytes;
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null; // not a JPEG
  let off = 2;
  while (off + 4 <= b.length) {
    if (b[off] !== 0xff) return null;
    const marker = b[off + 1];
    if (marker === 0xd9 || marker === 0xda) return null;            // end, or scan data begins
    const len = (b[off + 2] << 8) | b[off + 3];                     // includes the length bytes
    if (len < 2 || off + 2 + len > b.length) return null;
    const seg = off + 4, segEnd = off + 2 + len;
    if (marker === 0xe1 && seg + 6 <= segEnd &&
        String.fromCharCode(...b.slice(seg, seg + 4)) === "Exif" && b[seg + 4] === 0 && b[seg + 5] === 0) {
      return readTiffDateTimeOriginal(b, seg + 6, segEnd);
    }
    off = segEnd;
  }
  return null;
}

function readTiffDateTimeOriginal(b: Uint8Array, tiff: number, end: number): string | null {
  if (tiff + 8 > end) return null;
  const order = String.fromCharCode(b[tiff], b[tiff + 1]);
  const little = order === "II";
  if (!little && order !== "MM") return null;
  const u16 = (o: number) => little ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1];
  const u32 = (o: number) => little
    ? (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0
    : ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
  if (u16(tiff + 2) !== 42) return null;

  type Entry = { tag: number; type: number; count: number; valueOff: number };
  const readIfd = (rel: number): Entry[] => {
    const at = tiff + rel;
    if (rel <= 0 || at + 2 > end) return [];
    const n = u16(at), out: Entry[] = [];
    for (let i = 0; i < n; i++) {
      const e = at + 2 + i * 12;
      if (e + 12 > end) break;
      out.push({ tag: u16(e), type: u16(e + 2), count: u32(e + 4), valueOff: e + 8 });
    }
    return out;
  };
  const ascii = (e: Entry): string | null => {
    if (e.type !== 2 || e.count === 0 || e.count > 64) return null;
    const at = e.count <= 4 ? e.valueOff : tiff + u32(e.valueOff);
    if (at < tiff || at + e.count > end) return null;
    return String.fromCharCode(...b.slice(at, at + e.count)).replace(/\0.*$/, "").trim();
  };

  const ifd0 = readIfd(u32(tiff + 4));
  const exifPtr = ifd0.find((e) => e.tag === 0x8769);
  const entries = [...(exifPtr ? readIfd(u32(exifPtr.valueOff)) : []), ...ifd0];
  const found = entries.find((e) => e.tag === 0x9003);
  const raw = found ? ascii(found) : null;
  if (!raw) return null;
  const m = raw.match(/^(\d{4}):(\d{2}):(\d{2})[ ](\d{2}):(\d{2}):(\d{2})$/);
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m;
  const n = [y, mo, d, h, mi, s].map(Number);
  if (n[1] < 1 || n[1] > 12 || n[2] < 1 || n[2] > 31 || n[3] > 23 || n[4] > 59 || n[5] > 59) return null;
  if (n[0] < 1900 || n[0] > 2100) return null;
  // Real calendar date only, so 2024:02:31 never passes as evidence.
  const probe = new Date(Date.UTC(n[0], n[1] - 1, n[2]));
  if (probe.getUTCMonth() !== n[1] - 1 || probe.getUTCDate() !== n[2]) return null;
  return `${y}-${mo}-${d}T${h}:${mi}:${s}`;
}

// ---- Queue ----

export interface IntakeCaps {
  ownerClaimMode: boolean;
  /** Local intake cap. Null means uncapped, which owner claim mode sets. */
  maxPhotos: number | null;
  maxBytesPerFile: number | null;
  /** Paid AI describes. Always a finite number, in every mode. Never run here. */
  paidDescribeCap: number;
}

export const DEFAULT_PAID_DESCRIBE_CAP = 30;

/**
 * Hard ceiling on paid describes, 500, intended as the owner daily ceiling.
 * Bridgett can rule a different number later. Nothing in this file runs a
 * paid call, $0 is spent here, and no daily reset logic exists yet, so this
 * ceiling bounds one intake state until a ruled reset is built. A requested
 * cap above the ceiling is held at the ceiling, never accepted as asked. A
 * restored state carrying a cap or a reserved count above the ceiling is
 * refused as tampered, not quietly repaired.
 */
export const MAX_PAID_DESCRIBE_CAP = 500;

/** Owner private claim work is not throttled locally. Paid work always is. */
export function resolveIntakeCaps(input: Partial<IntakeCaps> = {}): IntakeCaps {
  const owner = input.ownerClaimMode === true;
  const finiteCap = (v: number | undefined, fallback: number) =>
    typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : fallback;
  return {
    ownerClaimMode: owner,
    maxPhotos: input.maxPhotos !== undefined ? input.maxPhotos : owner ? null : 500,
    maxBytesPerFile: input.maxBytesPerFile !== undefined ? input.maxBytesPerFile : owner ? null : 25 * 1024 * 1024,
    // No mode makes paid describes unbounded. A bad or infinite value falls
    // back to the small default instead of opening the door.
    paidDescribeCap: Math.min(finiteCap(input.paidDescribeCap, DEFAULT_PAID_DESCRIBE_CAP), MAX_PAID_DESCRIBE_CAP),
  };
}

export interface MockIdentification {
  kind: "local_mock";
  label: string;
  description: null;                    // the mock identifies nothing
  confidence: null;
  costUsd: 0;
}

export const localMockIdentify = (_record: IntakeRecord): MockIdentification => ({
  kind: "local_mock",
  label: "LOCAL MOCK, $0, not an identification. A person or an approved paid run still has to identify this photo.",
  description: null, confidence: null, costUsd: 0,
});

export interface IntakeRecord {
  id: string;                           // stable: intake sequence, never reused
  seq: number;
  name: string;
  sha256: string;
  sizeBytes: number;
  capturedAt: string | null;
  dateSource: "exif" | "file" | "unknown";
  status: "queued" | "processing" | "done" | "duplicate" | "failed";
  duplicateOf?: string;                 // record id holding the same hash
  attempts: number;
  result?: MockIdentification;
  error?: string;
}

export interface IntakeState {
  version: 1;
  caps: IntakeCaps;
  paused: boolean;
  nextSeq: number;
  records: IntakeRecord[];
  paidDescribesReserved: number;        // separate counter, capped, never executed here
}

export interface IntakeFileInput {
  name: string;
  bytes: Uint8Array;
  fileDate?: string;                    // ISO date or time, used only when EXIF is absent
}

export function createIntake(caps: Partial<IntakeCaps> = {}): IntakeState {
  return { version: 1, caps: resolveIntakeCaps(caps), paused: false, nextSeq: 1, records: [], paidDescribesReserved: 0 };
}

/** Originals unaltered: the bytes handed back must hash to the bytes taken in. */
export function verifyOriginal(record: IntakeRecord, bytes: Uint8Array): boolean {
  return sha256Hex(bytes) === record.sha256 && bytes.length === record.sizeBytes;
}

export interface EnqueueResult {
  state: IntakeState;
  added: number;                        // new unique photos queued
  duplicates: number;                   // same hash already held, counted once, never twice
  rejected: { name: string; reason: string }[];
}

/**
 * Hash, date, and queue photos. Bytes are read only, never mutated and never
 * stored in state, so state stays small and serializable at claim scale.
 * A cap rejection is named in the result, never a silent loss.
 */
export function enqueuePhotos(state: IntakeState, files: IntakeFileInput[]): EnqueueResult {
  const records = [...state.records];
  const byHash = new Map(records.filter((r) => r.status !== "duplicate").map((r) => [r.sha256, r]));
  let unique = byHash.size, nextSeq = state.nextSeq, added = 0, duplicates = 0;
  const rejected: { name: string; reason: string }[] = [];
  for (const f of files) {
    if (state.caps.maxBytesPerFile !== null && f.bytes.length > state.caps.maxBytesPerFile) {
      rejected.push({ name: f.name, reason: `File is ${f.bytes.length} bytes, over the ${state.caps.maxBytesPerFile} byte local cap.` });
      continue;
    }
    if (f.bytes.length === 0) { rejected.push({ name: f.name, reason: "File is empty." }); continue; }
    const hash = sha256Hex(f.bytes);
    const held = byHash.get(hash);
    const exif = parseExifDateTimeOriginal(f.bytes);
    const fileDate = f.fileDate && !Number.isNaN(Date.parse(f.fileDate)) ? f.fileDate : null;
    const record: IntakeRecord = {
      id: `ph-${nextSeq}`, seq: nextSeq, name: f.name, sha256: hash, sizeBytes: f.bytes.length,
      capturedAt: exif ?? fileDate, dateSource: exif ? "exif" : fileDate ? "file" : "unknown",
      status: "queued", attempts: 0,
    };
    if (held) {
      record.status = "duplicate";
      record.duplicateOf = held.id;
      records.push(record); nextSeq++; duplicates++;
      continue;
    }
    if (state.caps.maxPhotos !== null && unique >= state.caps.maxPhotos) {
      rejected.push({ name: f.name, reason: `Local intake cap of ${state.caps.maxPhotos} photos reached. Owner claim mode removes this local cap; paid describes stay capped.` });
      continue;
    }
    records.push(record);
    byHash.set(hash, record);
    unique++; nextSeq++; added++;
  }
  return { state: { ...state, records, nextSeq }, added, duplicates, rejected };
}

export const pauseIntake = (s: IntakeState): IntakeState => ({ ...s, paused: true });
export const resumeIntake = (s: IntakeState): IntakeState => ({ ...s, paused: false });

/**
 * Process up to limit queued photos with the $0 local mock stub, or a caller
 * supplied local handler. Paused means nothing moves. A handler that throws
 * marks that one photo failed with the reason; the queue keeps going and no
 * photo is lost. Done photos are never processed again, so resume after an
 * interruption cannot double count.
 */
export function processIntake(
  state: IntakeState,
  opts: { limit?: number; identify?: (r: IntakeRecord) => MockIdentification } = {},
): { state: IntakeState; processed: number } {
  if (state.paused) return { state, processed: 0 };
  const identify = opts.identify ?? localMockIdentify;
  let left = opts.limit ?? Number.POSITIVE_INFINITY, processed = 0;
  const records = state.records.map((r) => {
    if (r.status !== "queued" || left <= 0) return r;
    left--; processed++;
    try {
      return { ...r, status: "done" as const, attempts: r.attempts + 1, result: identify(r), error: undefined };
    } catch (e) {
      return { ...r, status: "failed" as const, attempts: r.attempts + 1, error: e instanceof Error ? e.message : String(e) };
    }
  });
  return { state: { ...state, records }, processed };
}

/** Failed photos go back to the queue on purpose, never by accident. */
export function requeueFailed(state: IntakeState): IntakeState {
  return { ...state, records: state.records.map((r) => r.status === "failed" ? { ...r, status: "queued" as const } : r) };
}

export interface IntakeProgress {
  totalRecords: number; uniquePhotos: number; queued: number; processing: number;
  done: number; duplicates: number; failed: number; exifDated: number;
  fileDated: number; undated: number; paused: boolean; complete: boolean;
}

export function intakeProgress(state: IntakeState): IntakeProgress {
  const c = { queued: 0, processing: 0, done: 0, duplicates: 0, failed: 0, exifDated: 0, fileDated: 0, undated: 0 };
  for (const r of state.records) {
    if (r.status === "duplicate") { c.duplicates++; continue; }
    c[r.status]++;
    if (r.dateSource === "exif") c.exifDated++; else if (r.dateSource === "file") c.fileDated++; else c.undated++;
  }
  const uniquePhotos = state.records.length - c.duplicates;
  return {
    totalRecords: state.records.length, uniquePhotos, ...c, paused: state.paused,
    complete: uniquePhotos > 0 && c.queued === 0 && c.processing === 0 && c.failed === 0,
  };
}

// ---- Paid describes: capped, separate, not run here ----

/**
 * Reserve one paid AI describe against the finite cap. This only counts. The
 * actual paid call lives behind the app spend hard stop and her authorization,
 * and local intake finishing never implies a paid run was approved.
 */
export function reservePaidDescribe(state: IntakeState): { state: IntakeState; ok: boolean; reason?: string } {
  if (state.paidDescribesReserved >= state.caps.paidDescribeCap)
    return { state, ok: false, reason: `Paid describe cap of ${state.caps.paidDescribeCap} reached. Local intake is unaffected. Raising paid spend needs her explicit authorization and the app spend hard stop.` };
  return { state: { ...state, paidDescribesReserved: state.paidDescribesReserved + 1 }, ok: true };
}

// ---- Serialize and restore ----

export const serializeIntake = (s: IntakeState): string => JSON.stringify(s);

/**
 * Restore after an interruption. A photo caught mid processing goes back to
 * queued, because nobody can prove it finished. Done stays done, duplicates
 * stay duplicates, hashes are checked for shape, and a corrupt state is
 * refused plainly instead of half loaded.
 */
export function restoreIntake(json: string): IntakeState {
  let raw: any;
  try { raw = JSON.parse(json); } catch { throw new Error("Intake state is not valid JSON. Nothing was loaded."); }
  if (!raw || raw.version !== 1 || !Array.isArray(raw.records) || !Number.isSafeInteger(raw.nextSeq))
    throw new Error("Intake state is not version 1 intake state. Nothing was loaded.");
  // Tamper check before anything loads: a restored paid cap or reserved
  // count above the hard ceiling is refused plainly. Clamping it here would
  // hide that the saved state was changed.
  if (raw.caps?.paidDescribeCap !== undefined &&
      (!Number.isSafeInteger(raw.caps.paidDescribeCap) || raw.caps.paidDescribeCap < 0 ||
       raw.caps.paidDescribeCap > MAX_PAID_DESCRIBE_CAP))
    throw new Error(`Intake state paid describe cap is above the hard ceiling of ${MAX_PAID_DESCRIBE_CAP} or is not a whole number. Nothing was loaded.`);
  if (raw.paidDescribesReserved !== undefined &&
      (!Number.isSafeInteger(raw.paidDescribesReserved) || raw.paidDescribesReserved < 0 ||
       raw.paidDescribesReserved > MAX_PAID_DESCRIBE_CAP))
    throw new Error(`Intake state paid describes reserved is above the hard ceiling of ${MAX_PAID_DESCRIBE_CAP} or is not a whole number. Nothing was loaded.`);
  const ids = new Set<string>(), liveHashes = new Set<string>();
  const records: IntakeRecord[] = raw.records.map((r: any) => {
    if (!r || typeof r.id !== "string" || typeof r.name !== "string" ||
        !/^[0-9a-f]{64}$/.test(r.sha256 ?? "") || !Number.isSafeInteger(r.seq) ||
        !["queued", "processing", "done", "duplicate", "failed"].includes(r.status))
      throw new Error(`Intake record is corrupt (${r?.id ?? "no id"}). Nothing was loaded.`);
    if (ids.has(r.id)) throw new Error(`Intake state holds ${r.id} twice. Nothing was loaded.`);
    ids.add(r.id);
    if (r.status !== "duplicate") {
      if (liveHashes.has(r.sha256)) throw new Error(`Intake state counts one photo hash twice (${r.id}). Nothing was loaded.`);
      liveHashes.add(r.sha256);
    }
    return r.status === "processing" ? { ...r, status: "queued" } : r;
  });
  return {
    version: 1,
    caps: resolveIntakeCaps(raw.caps ?? {}),
    paused: raw.paused === true,
    nextSeq: Math.max(raw.nextSeq, ...records.map((r) => r.seq + 1), 1),
    records,
    paidDescribesReserved: Number.isSafeInteger(raw.paidDescribesReserved) && raw.paidDescribesReserved >= 0
      ? raw.paidDescribesReserved : 0,
  };
}
