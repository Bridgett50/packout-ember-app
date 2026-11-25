// Muse Ember Standard-mode prices, USD per 1M tokens (Meta pricing page, opened Nov 24, 2026).
// The input tokens of a request (cached included) set the tier; over 200K bills the whole request at long-context rates.
import { PHOTO_MAX_PX } from "./config.ts";

export const PRICES = {
  standard: { input: 0.10, cached: 0.004, output: 0.50 },
  longContext: { input: 0.30, cached: 0.012, output: 1.50 },
} as const;
export const LONG_CONTEXT_THRESHOLD = 200_000;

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

function parsePng(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 24) return null;
  if (buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47 || buf[4] !== 0x0d || buf[5] !== 0x0a || buf[6] !== 0x1a || buf[7] !== 0x0a) return null;
  if (buf.toString("ascii", 12, 16) !== "IHDR") return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function parseGif(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 10) return null;
  const sig = buf.toString("ascii", 0, 6);
  if (sig !== "GIF87a" && sig !== "GIF89a") return null;
  return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
}

function parseWebp(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 30) return null;
  if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WEBP") return null;
  const chunk = buf.toString("ascii", 12, 16);
  if (chunk === "VP8 " && buf.length >= 30 && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
    return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
  }
  if (chunk === "VP8L" && buf.length >= 25 && buf[20] === 0x2f) {
    const bits = buf.readUInt32LE(21);
    return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
  }
  if (chunk === "VP8X" && buf.length >= 30) {
    const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
    const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
    return { width, height };
  }
  return null;
}

function parseJpeg(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let pos = 2;
  while (pos + 3 < buf.length) {
    if (buf[pos] !== 0xff) return null;
    while (pos < buf.length && buf[pos] === 0xff) pos++;
    if (pos >= buf.length) return null;
    const marker = buf[pos++];
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (pos + 1 >= buf.length) return null;
    const len = buf.readUInt16BE(pos);
    if (len < 2 || pos + len > buf.length) return null;
    const isSof = (marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf);
    if (isSof) {
      if (len < 7 || pos + 7 > buf.length) return null;
      return { height: buf.readUInt16BE(pos + 3), width: buf.readUInt16BE(pos + 5) };
    }
    pos += len;
  }
  return null;
}

function validateAndInspectInput(input: unknown): { chars: number; images: number } {
  let chars = 0;
  let images = 0;
  const inspectPart = (v: unknown) => {
    if (typeof v === "string") {
      chars += v.length;
      return;
    }
    if (!v || typeof v !== "object" || Array.isArray(v)) {
      throw new InvalidInputError("Refused: input items must be text strings or valid content objects.");
    }
    const o = v as Record<string, unknown>;
    if ("role" in o && !("type" in o && o.type !== "message")) {
      if (o.role !== "user" && o.role !== "system" && o.role !== "developer") {
        throw new InvalidInputError(`Refused: unsupported message role '${String(o.role)}'.`);
      }
      if (typeof o.content === "string") {
        chars += o.content.length;
      } else if (Array.isArray(o.content)) {
        for (const c of o.content) inspectPart(c);
      } else {
        throw new InvalidInputError("Refused: message content must be a string or an array of content parts.");
      }
      return;
    }
    if (o.type === "input_text") {
      if (typeof o.text !== "string") throw new InvalidInputError("Refused: input_text requires a string 'text' field.");
      chars += o.text.length;
      return;
    }
    if (o.type === "input_image") {
      if (typeof o.image_url !== "string") throw new InvalidInputError("Refused: input_image requires a string 'image_url' field.");
      decodeDataImageDimensions(o.image_url);
      images++;
      return;
    }
    throw new InvalidInputError(`Refused: unsupported input type '${String(o.type)}'. Only text and <= ${PHOTO_MAX_PX} px data-URL images are allowed.`);
  };

  if (typeof input === "string") {
    chars += input.length;
  } else if (Array.isArray(input)) {
    for (const item of input) inspectPart(item);
  } else {
    throw new InvalidInputError("Refused: input must be a string or an array of text / data-URL image parts.");
  }
  return { chars, images };
}

// Conservative input-token estimate for a request. ASSUMPTION to confirm on the first live call:
// about 1 token per 3 characters of text, and at most IMAGE_TOKENS_MAX per 512 px image, times SAFETY_FACTOR.
export const IMAGE_TOKENS_MAX = 2_000;
export const SAFETY_FACTOR = 1.5;
export function estimateInputTokens(instructions: string, input: unknown): number {
  const { chars, images } = validateAndInspectInput(input);
  return Math.ceil(((instructions.length + chars) / 3 + images * IMAGE_TOKENS_MAX) * SAFETY_FACTOR) + 1;
}
