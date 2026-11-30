// Store a device photo after type, size, and fingerprint checks. HEIC is
// converted to JPEG. Oversized files are refused, never silently dropped.
// This module never reads a .env file and never sends bytes to Ember.
import { createHash } from "node:crypto";
import sharp from "sharp";

export const MAX_DEVICE_PHOTO_BYTES = 20 * 1024 * 1024;
export const MAX_EDGE_PX = 1280;

const ALLOWED = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp", "image/heic", "image/heif", "image/avif"]);

export type IngestResult = {
  ok: boolean;
  bytes?: Buffer;
  contentType?: "image/jpeg";
  fingerprint?: string;
  width?: number;
  height?: number;
  error?: string;
};

export function fingerprintBytes(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function looksAllowed(contentType: string, filename: string): boolean {
  const type = contentType.toLowerCase();
  const name = filename.toLowerCase();
  if (ALLOWED.has(type)) return true;
  return /\.(jpe?g|png|webp|heic|heif|avif)$/.test(name);
}

export async function ingestDevicePhoto(input: { bytes: Uint8Array; contentType: string; filename?: string }): Promise<any> {
  const bytes = Buffer.from(input.bytes);
  const filename = String(input.filename ?? "photo.jpg");
  if (bytes.length > MAX_DEVICE_PHOTO_BYTES) {
    return { ok: false, error: `The photo is too large (over ${MAX_DEVICE_PHOTO_BYTES} bytes). Reduce the size and retry.` };
  }
  if (bytes.length === 0) return { ok: false, error: "The photo is empty." };
  if (!looksAllowed(input.contentType, filename)) {
    return { ok: false, error: "Photo type must be an image (JPEG, PNG, WebP, or HEIC)." };
  }
  const fingerprint = fingerprintBytes(bytes);
  const heic = /heic|heif/i.test(input.contentType) || /\.(heic|heif)$/i.test(filename);
  try {
    let pipeline = sharp(bytes, { failOn: "none" }).rotate();
    if (heic) pipeline = pipeline.toFormat("jpeg");
    const out = await pipeline
      .resize({ width: MAX_EDGE_PX, height: MAX_EDGE_PX, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 70, mozjpeg: true })
      .toBuffer({ resolveWithObject: true });
    return {
      ok: true,
      bytes: out.data,
      contentType: "image/jpeg",
      fingerprint,
      width: out.info.width,
      height: out.info.height,
    };
  } catch (e) {
    if (heic) {
      return { ok: false, error: `HEIC conversion failed. Export the photo as a JPEG and retry. (${(e as Error).message})` };
    }
    return { ok: false, error: `The photo could not be read. Use a JPEG, PNG, WebP, or HEIC and retry. (${(e as Error).message})` };
  }
}
