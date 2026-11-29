// Insured uploads (17) and the tenant review queue (18). Shared by the browser form and the server so both
// enforce the same rules. Client photos are never sent to shopping or lookup APIs from this flow.
import { isIsoDate, daysBetween } from "./dates.ts";
import { isSha256Hex } from "./hash.ts";
import { toCents } from "./money.ts";

export const MAX_THUMB_BYTES = 48 * 1024;
export const MAX_UPLOADS_PER_LINK = 50;

export interface InsuredUploadInput {
  kind: "receipt" | "photo";
  fileName: string;
  sha256: string;
  originalBytes: number;
  capturedAt: string;
  thumb: string;
  vendor: string;
  date: string;
  amount: string;
  room: string;
  itemId: string;
  note: string;
}

export type UploadStatus = "in_review" | "approved" | "returned";
export const UPLOAD_STATUS_LABEL: Record<UploadStatus, string> = { in_review: "Pending", approved: "Approved", returned: "Returned to insured" };

export function thumbBytes(dataUrl: string): number | null {
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if (!m) return null;
  const b64 = m[1];
  return Math.floor((b64.length * 3) / 4) - (b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0);
}

export function validateUpload(u: Partial<InsuredUploadInput>, rooms: string[], today: string): string[] {
  const e: string[] = [];
  if (u.kind !== "receipt" && u.kind !== "photo") e.push("Choose receipt or item photo.");
  if (typeof u.fileName !== "string" || !u.fileName.trim() || u.fileName.length > 200) e.push("File name is required.");
  if (!isSha256Hex(u.sha256)) e.push("File hash is missing.");
  if (typeof u.originalBytes !== "number" || !(u.originalBytes > 0) || u.originalBytes > 50 * 1024 * 1024) e.push("File must be between 1 byte and 50 MB.");
  const tb = typeof u.thumb === "string" ? thumbBytes(u.thumb) : null;
  if (tb === null) e.push("Preview must be a JPEG image.");
  else if (tb > MAX_THUMB_BYTES) e.push("Preview is too large.");
  if (typeof u.room !== "string" || !rooms.includes(u.room)) e.push("Pick the room this belongs to.");
  if (u.kind === "receipt") {
    if (typeof u.vendor !== "string" || !u.vendor.trim()) e.push("Vendor name is required on receipts.");
    if (!isIsoDate(u.date)) e.push("Receipt date is required (YYYY-MM-DD).");
    else if (daysBetween(today, u.date) > 0) e.push("Receipt date cannot be in the future.");
    const c = toCents(u.amount);
    if (c === null || c <= 0) e.push("Receipt amount is required.");
  }
  for (const k of ["vendor", "note", "itemId", "capturedAt"] as const) if (u[k] !== undefined && (typeof u[k] !== "string" || (u[k] as string).length > 500)) e.push(`${k} is too long.`);
  return e;
}

/** Field flags the reviewer sees next to each upload. */
export function uploadFlags(u: InsuredUploadInput): string[] {
  const f: string[] = [];
  if (u.kind === "receipt") {
    if (!u.vendor.trim()) f.push("No vendor");
    if (!isIsoDate(u.date)) f.push("No date");
    if (toCents(u.amount) === null) f.push("No amount");
  }
  if (!u.capturedAt) f.push("No capture time on file");
  if (!u.itemId) f.push("Not tied to an item");
  return f;
}
