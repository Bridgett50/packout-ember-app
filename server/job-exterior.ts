// Per-job exterior gate state (in memory). A blank job can attach licensed stand-in
// stills and confirm the address so the Job screen gate can complete.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { REQUIRED_EXTERIOR_STILLS, SAMPLE_FICTIONAL_GPS } from "../web/src/exterior-stills.ts";
import { validateExteriorGate, verificationStatus, type AddressVerificationRecord, type ExteriorPhotoRecord } from "./exterior-gate.ts";
import { getJob, isDemoJob } from "./jobs.ts";
import { bannedSampleName } from "./assignment-intake.ts";

const ISO_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?[+-]\d{2}:\d{2}$/;

export class ExteriorError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export type StoredExterior = { verification: AddressVerificationRecord; photos: ExteriorPhotoRecord[] };

const store = new Map<string, StoredExterior>();

export function clearJobExterior(jobId: string): void {
  store.delete(jobId);
}


function emptyVerification(): AddressVerificationRecord {
  return {
    status: "not_started",
    address_confirmed: false,
    confirmed_by: "",
    confirmed_at: "",
    property_type: "single_family",
    crew_arrival_at: "",
    gps_lat: SAMPLE_FICTIONAL_GPS.lat,
    gps_lng: SAMPLE_FICTIONAL_GPS.lng,
    gps_accuracy: SAMPLE_FICTIONAL_GPS.accuracy,
    gps_captured_at: "",
    gps_is_fictional: true,
    unit_number: null,
    notes: "No exterior photos yet. Capture for this job starts here.",
    discrepancy_flag: false,
  };
}

function requireBlankJob(jobId: string): void {
  if (isDemoJob(jobId)) {
    throw new ExteriorError("The seeded demo job cannot be edited. Create a job to capture exterior photos.", 409);
  }
  if (!getJob(jobId)) throw new ExteriorError("Unknown job.", 404);
}

export function licensedExteriorPath(photo: string, root = process.cwd()): boolean {
  if (typeof photo !== "string" || !photo.startsWith("photos/exterior/") || photo.includes("..") || photo.includes("\\")) return false;
  return existsSync(join(root, photo));
}

export function exteriorOptions() {
  return {
    property_type: "single_family",
    required: REQUIRED_EXTERIOR_STILLS.map((r) => ({ type: r.type, label: r.label, sample_photo: r.photo })),
    note: "Licensed CC BY 2.0 stand-in stills remain available for demo and replay and are clearly labeled. They are not photos of the fictional loss address. Device photos can be stored on the server after type, size, and fingerprint checks.",
  };
}

export function applyStoredExterior<T extends { exterior?: { address_verification: unknown; photos: unknown } }>(ops: T, jobId: string): T {
  const stored = store.get(jobId);
  if (!stored) return ops;
  return { ...ops, exterior: { address_verification: stored.verification, photos: stored.photos } };
}

export function exteriorSnapshot(jobId: string) {
  const stored = store.get(jobId) ?? { verification: emptyVerification(), photos: [] as ExteriorPhotoRecord[] };
  const required = REQUIRED_EXTERIOR_STILLS.map((r) => ({ type: r.type }));
  const status = verificationStatus(
    stored.verification.confirmed_by ? stored.verification : null,
    stored.photos,
    required,
  );
  return { exterior: { address_verification: stored.verification, photos: stored.photos }, complete: status.complete, status: status.label };
}

export function addExteriorPhoto(jobId: string, input: Record<string, unknown>, root = process.cwd()) {
  requireBlankJob(jobId);
  const photo_type = String(input.photo_type ?? "").trim();
  const meta = REQUIRED_EXTERIOR_STILLS.find((r) => r.type === photo_type);
  if (!meta) throw new ExteriorError("photo_type must be one of the six required single-family exterior types.");
  const photo = String(input.photo ?? meta.photo).trim();
  if (!licensedExteriorPath(photo, root)) throw new ExteriorError("photo must be a licensed photos/exterior/ still that is on disk.");
  const captured_at = String(input.captured_at ?? "").trim();
  if (!ISO_OFFSET.test(captured_at)) throw new ExteriorError("captured_at must be an ISO datetime with offset.");
  const notes = String(input.notes ?? "Licensed CC BY 2.0 stand-in still (MOCK).");
  if (bannedSampleName(notes)) throw new ExteriorError("Photo notes must be a fictional sample.");
  const current = store.get(jobId) ?? { verification: emptyVerification(), photos: [] as ExteriorPhotoRecord[] };
  if (current.photos.some((p) => p.photo_type === photo_type) && input.replace !== true) {
    throw new ExteriorError("That exterior still is already on this job. Set replace to true to overwrite it.", 409);
  }
  const record: ExteriorPhotoRecord = {
    photo_type,
    label: meta.label,
    is_required: true,
    photo,
    status: "captured",
    captured_at,
    notes,
    gps_lat: SAMPLE_FICTIONAL_GPS.lat,
    gps_lng: SAMPLE_FICTIONAL_GPS.lng,
    gps_is_fictional: true,
  };
  const photos = [...current.photos.filter((p) => p.photo_type !== photo_type), record];
  store.set(jobId, { verification: current.verification, photos });
  return exteriorSnapshot(jobId);
}

export function confirmExteriorAddress(jobId: string, input: Record<string, unknown>) {
  requireBlankJob(jobId);
  const confirmed_by = String(input.confirmed_by ?? "").trim();
  if (!confirmed_by) throw new ExteriorError("confirmed_by is required (who confirmed the address).");
  if (bannedSampleName(confirmed_by)) throw new ExteriorError("confirmed_by must be a fictional sample name.");
  const confirmed_at = String(input.confirmed_at ?? "").trim();
  if (!ISO_OFFSET.test(confirmed_at)) throw new ExteriorError("confirmed_at must be an ISO datetime with offset.");
  const crew_arrival_at = String(input.crew_arrival_at ?? confirmed_at).trim();
  if (!ISO_OFFSET.test(crew_arrival_at)) throw new ExteriorError("crew_arrival_at must be an ISO datetime with offset.");
  const notes = String(input.notes ?? "Address confirmed against the fictional claim record (MOCK). GPS is fictional.");
  if (bannedSampleName(`${confirmed_by} ${notes}`)) throw new ExteriorError("Address confirmation must be a fictional sample.");
  const current = store.get(jobId) ?? { verification: emptyVerification(), photos: [] as ExteriorPhotoRecord[] };
  const verification: AddressVerificationRecord = {
    status: "confirmed",
    address_confirmed: true,
    confirmed_by,
    confirmed_at,
    property_type: "single_family",
    crew_arrival_at,
    gps_lat: SAMPLE_FICTIONAL_GPS.lat,
    gps_lng: SAMPLE_FICTIONAL_GPS.lng,
    gps_accuracy: SAMPLE_FICTIONAL_GPS.accuracy,
    gps_captured_at: crew_arrival_at,
    gps_is_fictional: true,
    unit_number: null,
    notes,
    discrepancy_flag: false,
  };
  const checked = validateExteriorGate(verification, current.photos);
  if (!checked.ok) throw new ExteriorError(checked.errors[0] ?? "Address confirmation was refused.");
  store.set(jobId, { verification: checked.verification, photos: checked.photos });
  return exteriorSnapshot(jobId);
}


export function loadJobExterior(jobId: string, stored: StoredExterior): void {
  store.set(jobId, stored);
}

export function storedExterior(jobId: string): StoredExterior | undefined {
  return store.get(jobId);
}

export function clearAllExterior(): void {
  store.clear();
}
