// Muse Ember Standard-mode prices, USD per 1M tokens (Meta pricing page, opened Nov 24, 2026).
// The input tokens of a request (cached included) set the tier; over 200K bills the whole request at long-context rates.
import sharp from "sharp";
import { PHOTO_MAX_PX } from "./config.ts";

export const PRICES = {
  standard: { input: 0.10, cached: 0.004, output: 0.50 },
  longContext: { input: 0.30, cached: 0.012, output: 1.50 },
} as const;
export const LONG_CONTEXT_THRESHOLD = 200_000;
// Reported input_tokens above this multiple of the reserved input estimate is treated as suspect usage.
export const USAGE_SUSPECT_INPUT_FACTOR = 4;

export class InvalidInputError extends Error {}

export interface Usage {
  input_tokens: number; // includes cached tokens (OpenAI Responses shape; confirm on first live call)
  cached_tokens: number;
  output_tokens: number; // includes reasoning tokens (same assumption)
  reasoning_tokens: number;
}

export function costUsd(u: Usage): number {
  const tier = u.input_tokens > LONG_CONTEXT_THRESHOLD ? PRICES.longContext : PRICES.standard;
  const cached = Math.min(u.cached_tokens, u.input_tokens);
  const uncached = u.input_tokens - cached;
  const usd = (uncached * tier.input + cached * tier.cached + u.output_tokens * tier.output) / 1_000_000;
  return Math.round(usd * 1e9) / 1e9;
}

// Worst-case cost of one request BEFORE it is sent: every input token billed uncached, and the full
// max_output_tokens billed as output, at the tier the input size selects. Used by the hard stop.
export function worstCaseUsd(estimatedInputTokens: number, maxOutputTokens: number): number {
  if (!Number.isFinite(estimatedInputTokens) || estimatedInputTokens <= 0) throw new RangeError("estimated input tokens must be a positive number");
  if (!Number.isInteger(maxOutputTokens) || maxOutputTokens <= 0) throw new RangeError("max_output_tokens must be a positive integer");
  const tier = estimatedInputTokens > LONG_CONTEXT_THRESHOLD ? PRICES.longContext : PRICES.standard;
  return Math.ceil(((estimatedInputTokens * tier.input + maxOutputTokens * tier.output) / 1_000_000) * 1e9) / 1e9;
}

export type RebuiltPart = { type: "input_text"; text: string } | { type: "input_image"; image_url: string };
export type RebuiltMessage = { role: "user" | "system" | "developer"; content: RebuiltPart[] };
export type RebuiltInput = string | Array<RebuiltPart | RebuiltMessage>;

function unexpectedKeys(o: Record<string, unknown>, allowed: string[]): string[] {
  return Object.keys(o).filter((k) => !allowed.includes(k));
}

function rebuildPart(v: unknown): RebuiltPart {
  if (typeof v === "string") return { type: "input_text", text: v };
  if (!v || typeof v !== "object" || Array.isArray(v)) {
    throw new InvalidInputError("Refused: input items must be text strings or valid content objects.");
  }
  const o = v as Record<string, unknown>;
  if (o.type === "input_text") {
    const extra = unexpectedKeys(o, ["type", "text"]);
    if (extra.length) throw new InvalidInputError(`Refused: unexpected input_text keys (${extra.join(", ")}).`);
    if (typeof o.text !== "string") throw new InvalidInputError("Refused: input_text requires a string 'text' field.");
    return { type: "input_text", text: o.text };
  }
  if (o.type === "input_image") {
    const extra = unexpectedKeys(o, ["type", "image_url"]);
    if (extra.length) throw new InvalidInputError(`Refused: unexpected input_image keys (${extra.join(", ")}).`);
    if (typeof o.image_url !== "string") throw new InvalidInputError("Refused: input_image requires a string 'image_url' field.");
    decodeDataImageDimensions(o.image_url);
    return { type: "input_image", image_url: o.image_url };
  }
  throw new InvalidInputError(`Refused: unsupported input type '${String(o.type)}'. Only text and <= ${PHOTO_MAX_PX} px data-URL images are allowed.`);
}

function rebuildMessageOrPart(v: unknown): RebuiltPart | RebuiltMessage {
  if (typeof v === "string") return { type: "input_text", text: v };
  if (!v || typeof v !== "object" || Array.isArray(v)) {
    throw new InvalidInputError("Refused: input items must be text strings or valid content objects.");
  }
  const o = v as Record<string, unknown>;
  const isMessage = o.type === "message" || ("role" in o && !("type" in o && o.type !== "message"));
  if (isMessage) {
    const extra = unexpectedKeys(o, o.type === "message" ? ["type", "role", "content"] : ["role", "content"]);
    if (extra.length) throw new InvalidInputError(`Refused: unexpected message keys (${extra.join(", ")}).`);
    if (o.role !== "user" && o.role !== "system" && o.role !== "developer") {
      throw new InvalidInputError(`Refused: unsupported message role '${String(o.role)}'.`);
    }
    let parts: RebuiltPart[];
    if (typeof o.content === "string") {
      parts = [{ type: "input_text", text: o.content }];
    } else if (Array.isArray(o.content)) {
      parts = o.content.map(rebuildPart);
    } else {
      throw new InvalidInputError("Refused: message content must be a string or an array of content parts.");
    }
    return { role: o.role, content: parts };
  }
  return rebuildPart(v);
}

// Rebuilds request input to the only allowed outgoing shapes (plain text, or input_text / input_image parts).
// Unknown keys are refused. The rebuilt object is what the client must send, not the original.
export function rebuildInput(input: unknown): RebuiltInput {
  if (typeof input === "string") return input;
  if (!Array.isArray(input)) {
    throw new InvalidInputError("Refused: input must be a string or an array of text / data-URL image parts.");
  }
  return input.map(rebuildMessageOrPart);
}

export function decodeDataImageDimensions(dataUrl: string): { width: number; height: number } {
  const m = dataUrl.match(/^data:image\/(jpeg|jpg|png|webp|gif);base64,([A-Za-z0-9+/=\r\n]+)$/i);
  if (!m) {
    throw new InvalidInputError("Refused: images must be base64 data URLs (jpeg, png, webp, gif); remote URLs and other encodings are disallowed.");
  }
  const kind = m[1].toLowerCase();
  const buf = Buffer.from(m[2].replace(/[\r\n]/g, ""), "base64");
  let dims: { width: number; height: number } | null = null;
  if (kind === "png") dims = parsePng(buf);
  else if (kind === "gif") dims = parseGif(buf);
  else if (kind === "webp") dims = parseWebp(buf);
  else dims = parseJpeg(buf);

  if (!dims || dims.width <= 0 || dims.height <= 0) {
    throw new InvalidInputError(`Refused: could not decode valid ${kind.toUpperCase()} image dimensions.`);
  }
  if (dims.width > PHOTO_MAX_PX || dims.height > PHOTO_MAX_PX) {
    throw new InvalidInputError(`Refused: image dimensions ${dims.width}x${dims.height} exceed the ${PHOTO_MAX_PX} px limit.`);
  }
  return dims;
}

function maxDims(frames: { width: number; height: number }[]): { width: number; height: number } | null {
  if (frames.length === 0) return null;
  return { width: Math.max(...frames.map((f) => f.width)), height: Math.max(...frames.map((f) => f.height)) };
}

function parsePng(buf: Buffer): { width: number; height: number } | null {
  // PNG: 8-byte signature, then IHDR must be the first chunk (length 13). Walk later chunks so an
  // APNG fcTL with a larger frame cannot hide behind a small IHDR.
  if (buf.length < 24) return null;
  if (buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47 || buf[4] !== 0x0d || buf[5] !== 0x0a || buf[6] !== 0x1a || buf[7] !== 0x0a) return null;
  const len = buf.readUInt32BE(8);
  if (len !== 13) return null;
  if (buf.toString("ascii", 12, 16) !== "IHDR") return null;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width === 0 || height === 0) return null;
  const frames: { width: number; height: number }[] = [{ width, height }];
  // Signature + length + type + IHDR data + CRC. Header-only test fixtures may be shorter; they still
  // expose IHDR dimensions, so accept them when no further bytes are present.
  let pos = 8 + 4 + 4 + 13 + 4;
  if (buf.length < pos) return maxDims(frames);
  while (pos + 8 <= buf.length) {
    const clen = buf.readUInt32BE(pos);
    const type = buf.toString("ascii", pos + 4, pos + 8);
    if (!Number.isFinite(clen) || clen < 0 || pos + 12 + clen > buf.length) return null;
    const data = buf.subarray(pos + 8, pos + 8 + clen);
    if (type === "fcTL") {
      if (clen < 12) return null;
      const fw = data.readUInt32BE(4);
      const fh = data.readUInt32BE(8);
      if (fw === 0 || fh === 0) return null;
      frames.push({ width: fw, height: fh });
    }
    pos += 12 + clen;
    if (type === "IEND") break;
  }
  return maxDims(frames);
}

function parseGif(buf: Buffer): { width: number; height: number } | null {
  // Logical screen descriptor plus every image descriptor; refuse malformed block structure.
  if (buf.length < 13) return null;
  const sig = buf.toString("ascii", 0, 6);
  if (sig !== "GIF87a" && sig !== "GIF89a") return null;
  const frames: { width: number; height: number }[] = [{ width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) }];
  const packed = buf[10];
  let pos = 13;
  if (packed & 0x80) {
    const gct = 3 * (1 << ((packed & 0x07) + 1));
    if (pos + gct > buf.length) return null;
    pos += gct;
  }
  while (pos < buf.length) {
    const b = buf[pos];
    if (b === 0x3b) break; // trailer
    if (b === 0x2c) { // image descriptor
      if (pos + 10 > buf.length) return null;
      frames.push({ width: buf.readUInt16LE(pos + 5), height: buf.readUInt16LE(pos + 7) });
      const ipacked = buf[pos + 9];
      pos += 10;
      if (ipacked & 0x80) {
        const lct = 3 * (1 << ((ipacked & 0x07) + 1));
        if (pos + lct > buf.length) return null;
        pos += lct;
      }
      if (pos >= buf.length) return null;
      pos += 1; // LZW minimum code size
      while (true) {
        if (pos >= buf.length) return null;
        const sz = buf[pos++];
        if (sz === 0) break;
        if (pos + sz > buf.length) return null;
        pos += sz;
      }
      continue;
    }
    if (b === 0x21) { // extension
      if (pos + 2 > buf.length) return null;
      pos += 2;
      while (true) {
        if (pos >= buf.length) return null;
        const sz = buf[pos++];
        if (sz === 0) break;
        if (pos + sz > buf.length) return null;
        pos += sz;
      }
      continue;
    }
    return null;
  }
  if (frames.some((f) => f.width <= 0 || f.height <= 0)) return null;
  return maxDims(frames);
}

function parseVp8(chunk: Buffer): { width: number; height: number } | null {
  if (chunk.length < 10) return null;
  if (chunk[3] !== 0x9d || chunk[4] !== 0x01 || chunk[5] !== 0x2a) return null;
  return { width: chunk.readUInt16LE(6) & 0x3fff, height: chunk.readUInt16LE(8) & 0x3fff };
}

function parseVp8l(chunk: Buffer): { width: number; height: number } | null {
  if (chunk.length < 5 || chunk[0] !== 0x2f) return null;
  const bits = chunk.readUInt32LE(1);
  return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
}

function parseWebp(buf: Buffer): { width: number; height: number } | null {
  // Walk every RIFF chunk: VP8 / VP8L / VP8X canvas and every ANMF frame.
  if (buf.length < 12) return null;
  if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WEBP") return null;
  const riffSize = buf.readUInt32LE(4);
  if (!Number.isFinite(riffSize) || riffSize < 4) return null;
  const end = Math.min(buf.length, 8 + riffSize);
  let pos = 12;
  const frames: { width: number; height: number }[] = [];
  while (pos + 8 <= end) {
    const fourcc = buf.toString("ascii", pos, pos + 4);
    const size = buf.readUInt32LE(pos + 4);
    const dataStart = pos + 8;
    if (!Number.isFinite(size) || size < 0 || dataStart + size > buf.length) return null;
    const chunk = buf.subarray(dataStart, dataStart + size);
    if (fourcc === "VP8 ") {
      const d = parseVp8(chunk);
      if (!d) return null;
      frames.push(d);
    } else if (fourcc === "VP8L") {
      const d = parseVp8l(chunk);
      if (!d) return null;
      frames.push(d);
    } else if (fourcc === "VP8X") {
      if (chunk.length < 10) return null;
      frames.push({
        width: 1 + (chunk[4] | (chunk[5] << 8) | (chunk[6] << 16)),
        height: 1 + (chunk[7] | (chunk[8] << 8) | (chunk[9] << 16)),
      });
    } else if (fourcc === "ANMF") {
      if (chunk.length < 16) return null;
      frames.push({
        width: 1 + (chunk[6] | (chunk[7] << 8) | (chunk[8] << 16)),
        height: 1 + (chunk[9] | (chunk[10] << 8) | (chunk[11] << 16)),
      });
    }
    pos = dataStart + size + (size % 2); // even-padded
  }
  if (pos !== end && pos > end) return null;
  if (frames.some((f) => f.width <= 0 || f.height <= 0)) return null;
  return maxDims(frames);
}

function isSofMarker(marker: number): boolean {
  // All SOF markers (baseline, extended, progressive, lossless, differential), excluding DHT (C4), JPG (C8), DAC (CC).
  return (marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf);
}

function parseJpeg(buf: Buffer): { width: number; height: number } | null {
  // Walk every marker. Record every SOF frame (including progressive and other SOFn). Refuse if markers are
  // malformed or if no valid SOF is present. decodeDataImageDimensions then refuses any frame > PHOTO_MAX_PX.
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let pos = 2;
  const frames: { width: number; height: number }[] = [];
  let sawEoi = false;
  while (pos < buf.length) {
    if (buf[pos] !== 0xff) return null;
    while (pos < buf.length && buf[pos] === 0xff) pos++;
    if (pos >= buf.length) return null;
    const marker = buf[pos++];
    // Standalone markers: TEM (01), RSTn (D0-D7), SOI (D8), EOI (D9). 0x00 is not a marker here.
    if (marker === 0x00) return null;
    if (marker === 0xd9) {
      // Continue past EOI so a concatenated second JPEG is still walked (and refused if any frame is large).
      sawEoi = true;
      while (pos < buf.length && buf[pos] === 0x00) pos++;
      continue;
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (pos + 1 >= buf.length) return null;
    const len = buf.readUInt16BE(pos);
    if (len < 2 || pos + len > buf.length) return null;
    if (isSofMarker(marker)) {
      if (len < 7 || pos + 7 > buf.length) return null;
      const height = buf.readUInt16BE(pos + 3);
      const width = buf.readUInt16BE(pos + 5);
      if (width <= 0 || height <= 0) return null;
      frames.push({ width, height });
      pos += len;
      continue;
    }
    if (marker === 0xda) { // SOS: skip the header, then entropy-coded data until the next real marker
      pos += len;
      while (pos < buf.length) {
        if (buf[pos] !== 0xff) { pos++; continue; }
        if (pos + 1 >= buf.length) return null;
        const n = buf[pos + 1];
        if (n === 0x00 || (n >= 0xd0 && n <= 0xd7)) { pos += 2; continue; } // stuffed 0 or RST
        if (n === 0xff) { pos++; continue; }
        break; // leave pos at FF of the next marker
      }
      continue;
    }
    pos += len;
  }
  if (frames.length === 0) return null;
  if (!sawEoi && pos < buf.length) return null;
  return maxDims(frames);
}

function utf8Bytes(s: string): number {
  return Buffer.byteLength(s, "utf8");
}

function countRebuilt(input: RebuiltInput): { bytes: number; images: number } {
  let bytes = 0;
  let images = 0;
  const visit = (p: RebuiltPart) => {
    if (p.type === "input_text") bytes += utf8Bytes(p.text);
    else images++;
  };
  if (typeof input === "string") {
    bytes += utf8Bytes(input);
  } else {
    for (const item of input) {
      if ("type" in item) visit(item);
      else for (const p of item.content) visit(p);
    }
  }
  return { bytes, images };
}

// Conservative input-token estimate for a request. ASSUMPTION to confirm on the first live call:
// about 1 token per 3 UTF-8 bytes of text (safer than JS string length for rare Unicode), and at most
// IMAGE_TOKENS_MAX per 512 px image, times SAFETY_FACTOR.
export const IMAGE_TOKENS_MAX = 2_000;
export const SAFETY_FACTOR = 1.5;
export function estimateInputTokens(instructions: string, input: unknown, jsonSchema?: { name: string; schema: object }): number {
  const rebuilt = rebuildInput(input);
  const { bytes, images } = countRebuilt(rebuilt);
  const schemaBytes = jsonSchema ? jsonSchemaUtf8Bytes(jsonSchema) : 0;
  return Math.ceil(((utf8Bytes(instructions) + bytes + schemaBytes) / 3 + images * IMAGE_TOKENS_MAX) * SAFETY_FACTOR) + 1;
}

// jsonSchema is counted in the input-token estimate and refused above this size before reserve().
export const SCHEMA_MAX_BYTES = 16 * 1024;

export function jsonSchemaUtf8Bytes(jsonSchema: { name: string; schema: object }): number {
  let encoded: string;
  try {
    encoded = JSON.stringify(jsonSchema.schema);
  } catch {
    throw new InvalidInputError("Refused: jsonSchema is not JSON-serializable.");
  }
  if (typeof encoded !== "string") throw new InvalidInputError("Refused: jsonSchema is not JSON-serializable.");
  return utf8Bytes(jsonSchema.name) + utf8Bytes(encoded);
}

export function assertJsonSchemaSize(jsonSchema: { name: string; schema: object }): void {
  const n = jsonSchemaUtf8Bytes(jsonSchema);
  if (n > SCHEMA_MAX_BYTES) {
    throw new InvalidInputError(`Refused: jsonSchema is ${n} bytes, which exceeds the ${SCHEMA_MAX_BYTES} byte limit.`);
  }
}

async function sanitizePart(p: RebuiltPart): Promise<RebuiltPart> {
  if (p.type === "input_text") return { type: "input_text", text: p.text };
  return { type: "input_image", image_url: await reencodeImageDataUrl(p.image_url) };
}

// Decode every image with sharp and replace it with a fresh baseline JPEG (fit inside PHOTO_MAX_PX,
// metadata stripped, single frame). Callers must send only this result, never the original bytes.
export async function sanitizeImages(input: RebuiltInput): Promise<RebuiltInput> {
  if (typeof input === "string") return input;
  const out: Array<RebuiltPart | RebuiltMessage> = [];
  for (const item of input) {
    if ("type" in item) out.push(await sanitizePart(item));
    else {
      const content: RebuiltPart[] = [];
      for (const p of item.content) content.push(await sanitizePart(p));
      out.push({ role: item.role, content });
    }
  }
  return out;
}

export async function reencodeImageDataUrl(dataUrl: string): Promise<string> {
  const m = dataUrl.match(/^data:image\/(jpeg|jpg|png|webp|gif);base64,([A-Za-z0-9+/=\r\n]+)$/i);
  if (!m) {
    throw new InvalidInputError("Refused: images must be base64 data URLs (jpeg, png, webp, gif); remote URLs and other encodings are disallowed.");
  }
  const buf = Buffer.from(m[2].replace(/[\r\n]/g, ""), "base64");
  const pixelLimit = PHOTO_MAX_PX * PHOTO_MAX_PX;
  let meta;
  try {
    meta = await sharp(buf, { failOn: "error", limitInputPixels: pixelLimit, pages: -1, animated: true }).metadata();
  } catch (e) {
    if (e instanceof InvalidInputError) throw e;
    throw new InvalidInputError("Refused: image could not be decoded.");
  }
  if ((meta.pages ?? 1) > 1) {
    throw new InvalidInputError("Refused: animated or multi-page images are not allowed.");
  }
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  if (width <= 0 || height <= 0) {
    throw new InvalidInputError("Refused: image could not be decoded.");
  }
  if (width > PHOTO_MAX_PX || height > PHOTO_MAX_PX) {
    throw new InvalidInputError(`Refused: image dimensions ${width}x${height} exceed the ${PHOTO_MAX_PX} px limit.`);
  }
  let out: Buffer;
  try {
    out = await sharp(buf, { failOn: "error", limitInputPixels: pixelLimit, pages: 1, animated: false })
      .rotate()
      .resize({ width: PHOTO_MAX_PX, height: PHOTO_MAX_PX, fit: "inside", withoutEnlargement: true })
      .flatten({ background: { r: 255, g: 255, b: 255 } })
      .jpeg({ quality: 85, progressive: false, mozjpeg: false }) // baseline SOF0, not progressive SOF2
      .toBuffer();
  } catch (e) {
    if (e instanceof InvalidInputError) throw e;
    throw new InvalidInputError("Refused: image could not be re-encoded.");
  }
  try {
    const check = await sharp(out, { failOn: "error" }).metadata();
    if (check.format !== "jpeg" || !check.width || !check.height || check.width > PHOTO_MAX_PX || check.height > PHOTO_MAX_PX || (check.pages ?? 1) > 1) {
      throw new InvalidInputError("Refused: re-encoded image is not a single-frame JPEG within the size limit.");
    }
  } catch (e) {
    if (e instanceof InvalidInputError) throw e;
    throw new InvalidInputError("Refused: re-encoded image could not be verified.");
  }
  return `data:image/jpeg;base64,${out.toString("base64")}`;
}
