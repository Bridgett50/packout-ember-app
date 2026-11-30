// Exterior-first address verification, using Professional Packout's required photo
// types and labels (Lovable project d510f71c, exterior-config). GPS in the demo is fictional.
import { bannedSampleName } from "./assignment-intake.ts";

export type PropertyType =
  | "single_family"
  | "duplex"
  | "apartment"
  | "commercial"
  | "multi_unit"
  | "other";

export const PROPERTY_TYPE_LABEL: Record<PropertyType, string> = {
  single_family: "Single-family house",
  duplex: "Duplex",
  apartment: "Apartment / condo",
  commercial: "Commercial building",
  multi_unit: "Multi-unit building",
  other: "Other",
};

export const REQUIRED_BASE = [
  { type: "front_elevation", label: "Front of house / front elevation" },
  { type: "address_marker", label: "House number / address marker" },
  { type: "street_view", label: "Street view / approach" },
  { type: "main_entry", label: "Main entry door / access point" },
  { type: "driveway_loading_access", label: "Driveway / loading access" },
  { type: "front_yard_access", label: "Front yard / walkway / access path" },
] as const;

export const REQUIRED_MULTIUNIT_EXTRA = [
  { type: "unit_number", label: "Unit number marker" },
  { type: "unit_door", label: "Unit door" },
] as const;

export const REQUIRED_COMMERCIAL_EXTRA = [
  { type: "unit_number", label: "Suite / unit number" },
  { type: "commercial_signage", label: "Business sign (if present)" },
] as const;

export function requiredPhotosFor(pt: PropertyType): { type: string; label: string }[] {
  const base = REQUIRED_BASE.map((r) => ({ type: r.type, label: r.label }));
  if (pt === "duplex" || pt === "apartment" || pt === "multi_unit") {
    return [...base, ...REQUIRED_MULTIUNIT_EXTRA.map((r) => ({ type: r.type, label: r.label }))];
  }
  if (pt === "commercial") {
    return [...base, ...REQUIRED_COMMERCIAL_EXTRA.map((r) => ({ type: r.type, label: r.label }))];
  }
  return base;
}

export const PHOTO_STATUS = ["captured", "approved", "not_applicable", "missing"] as const;
export type PhotoStatus = (typeof PHOTO_STATUS)[number];

export interface ExteriorPhotoRecord {
  photo_type: string;
  label: string;
  is_required: boolean;
  photo: string;
  status: PhotoStatus;
  captured_at: string;
  notes: string;
  gps_lat: number | null;
  gps_lng: number | null;
  gps_is_fictional: true;
}

export interface AddressVerificationRecord {
  status: string;
  address_confirmed: boolean;
  confirmed_by: string;
  confirmed_at: string;
  property_type: PropertyType;
  crew_arrival_at: string;
  gps_lat: number;
  gps_lng: number;
  gps_accuracy: number | null;
  gps_captured_at: string;
  gps_is_fictional: true;
  unit_number: string | null;
  notes: string;
  discrepancy_flag: boolean;
}

const ISO_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?[+-]\d{2}:\d{2}$/;

export function verificationStatus(
  av: AddressVerificationRecord | null,
  photos: ExteriorPhotoRecord[],
  required: { type: string }[],
): { label: string; complete: boolean; requiredMissing: string[] } {
  if (!av) {
    return { label: "Not started", complete: false, requiredMissing: required.map((r) => r.type) };
  }
  const captured = new Set(
    photos
      .filter((p) => ["captured", "approved", "not_applicable"].includes(p.status) && p.is_required)
      .map((p) => p.photo_type),
  );
  const missing = required.map((r) => r.type).filter((t) => !captured.has(t));
  if (av.status === "override_approved") {
    return { label: "Override approved", complete: true, requiredMissing: missing };
  }
  if (av.discrepancy_flag) {
    return { label: "Needs review", complete: false, requiredMissing: missing };
  }
  if (av.address_confirmed && av.confirmed_by && missing.length === 0) {
    return { label: "Complete", complete: true, requiredMissing: [] };
  }
  return { label: "In progress", complete: false, requiredMissing: missing };
}

export function validateExteriorGate(
  av: unknown,
  photos: unknown,
): { ok: true; verification: AddressVerificationRecord; photos: ExteriorPhotoRecord[]; status: ReturnType<typeof verificationStatus> } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!av || typeof av !== "object" || Array.isArray(av)) {
    return { ok: false, errors: ["address verification is required"] };
  }
  const a = av as Record<string, unknown>;
  const property_type = a.property_type as PropertyType;
  if (!PROPERTY_TYPE_LABEL[property_type]) errors.push("property_type is not a known Lovable property type");
  if (a.gps_is_fictional !== true) errors.push("demo GPS must be labeled fictional");
  if (typeof a.gps_lat !== "number" || typeof a.gps_lng !== "number") errors.push("fictional GPS coordinates are required");
  if (typeof a.address_confirmed !== "boolean") errors.push("address_confirmed is required");
  if (typeof a.confirmed_by !== "string" || !a.confirmed_by.trim()) errors.push("confirmed_by is required");
  if (typeof a.confirmed_at !== "string" || !ISO_OFFSET.test(a.confirmed_at)) errors.push("confirmed_at must be an ISO datetime with offset");
  if (typeof a.crew_arrival_at !== "string" || !ISO_OFFSET.test(a.crew_arrival_at)) errors.push("crew_arrival_at must be an ISO datetime with offset");
  if (typeof a.gps_captured_at !== "string" || !ISO_OFFSET.test(a.gps_captured_at)) errors.push("gps_captured_at must be an ISO datetime with offset");
  if (a.discrepancy_flag !== false && a.discrepancy_flag !== true) errors.push("discrepancy_flag is required");
  const blob = `${a.confirmed_by ?? ""} ${a.notes ?? ""}`;
  if (bannedSampleName(blob)) errors.push("address verification is not a fictional sample (banned name)");

  if (!Array.isArray(photos)) return { ok: false, errors: [...errors, "exterior photos must be an array"] };
  const required = requiredPhotosFor(property_type || "single_family");
  const requiredTypes = new Set(required.map((r) => r.type));
  const out: ExteriorPhotoRecord[] = [];
  const seen = new Set<string>();
  for (const [i, row] of photos.entries()) {
    const label = `exterior[${i}]`;
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      errors.push(`${label} must be an object`);
      continue;
    }
    const p = row as Record<string, unknown>;
    const photo_type = typeof p.photo_type === "string" ? p.photo_type : "";
    const photo = typeof p.photo === "string" ? p.photo : "";
    const status = p.status as PhotoStatus;
    const captured_at = typeof p.captured_at === "string" ? p.captured_at : "";
    if (!photo_type) errors.push(`${label} is missing photo_type`);
    else if (seen.has(photo_type)) errors.push(`duplicate exterior photo type: ${photo_type}`);
    else seen.add(photo_type);
    if (!photo.startsWith("photos/")) errors.push(`${label} must use a licensed photos/ path`);
    if (!PHOTO_STATUS.includes(status)) errors.push(`${label} has an unknown status`);
    if (!ISO_OFFSET.test(captured_at)) errors.push(`${label} captured_at must be an ISO datetime with offset`);
    if (p.gps_is_fictional !== true) errors.push(`${label} GPS must be labeled fictional`);
    if (bannedSampleName(String(p.notes ?? ""))) errors.push(`${label} is not a fictional sample (banned name)`);
    const is_required = requiredTypes.has(photo_type);
    const typeLabel = required.find((r) => r.type === photo_type)?.label
      || (typeof p.label === "string" ? p.label : photo_type);
    if (photo_type && photo.startsWith("photos/") && PHOTO_STATUS.includes(status) && ISO_OFFSET.test(captured_at) && p.gps_is_fictional === true) {
      out.push({
        photo_type,
        label: typeLabel,
        is_required,
        photo,
        status,
        captured_at,
        notes: typeof p.notes === "string" ? p.notes : "",
        gps_lat: typeof p.gps_lat === "number" ? p.gps_lat : null,
        gps_lng: typeof p.gps_lng === "number" ? p.gps_lng : null,
        gps_is_fictional: true,
      });
    }
  }
  if (errors.length) return { ok: false, errors };
  const verification: AddressVerificationRecord = {
    status: String(a.status ?? "in_progress"),
    address_confirmed: Boolean(a.address_confirmed),
    confirmed_by: String(a.confirmed_by),
    confirmed_at: String(a.confirmed_at),
    property_type,
    crew_arrival_at: String(a.crew_arrival_at),
    gps_lat: a.gps_lat as number,
    gps_lng: a.gps_lng as number,
    gps_accuracy: typeof a.gps_accuracy === "number" ? a.gps_accuracy : null,
    gps_captured_at: String(a.gps_captured_at),
    gps_is_fictional: true,
    unit_number: typeof a.unit_number === "string" ? a.unit_number : null,
    notes: typeof a.notes === "string" ? a.notes : "",
    discrepancy_flag: Boolean(a.discrepancy_flag),
  };
  const status = verificationStatus(verification, out, required);
  return { ok: true, verification, photos: out, status };
}
