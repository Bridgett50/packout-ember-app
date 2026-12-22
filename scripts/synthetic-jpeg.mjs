// Synthetic test photos only. A real 1x1 JPEG with an EXIF APP1 segment and a
// unique comment segment inserted after the start of image marker, so each
// file decodes as a JPEG, carries a DateTimeOriginal, and hashes differently.
// No real photo, no claim data, no network.

// 1x1 white JPEG.
const BASE = Buffer.from(
  "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAAQABADAREAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AvwH/2Q==",
  "base64",
);

/** Build an EXIF APP1 segment holding DateTimeOriginal, either byte order. */
export function exifApp1(dateTime = "2024:03:15 10:30:00", little = true) {
  // TIFF: header 8, IFD0 (1 entry: Exif pointer) 18, Exif IFD (1 entry) 18, ASCII 20.
  const tiff = Buffer.alloc(8 + 18 + 18 + 20);
  const u16 = (o, v) => little ? tiff.writeUInt16LE(v, o) : tiff.writeUInt16BE(v, o);
  const u32 = (o, v) => little ? tiff.writeUInt32LE(v, o) : tiff.writeUInt32BE(v, o);
  tiff.write(little ? "II" : "MM", 0, "ascii");
  u16(2, 42); u32(4, 8);                       // IFD0 at 8
  u16(8, 1);                                    // one IFD0 entry
  u16(10, 0x8769); u16(12, 4); u32(14, 1); u32(18, 26); // Exif IFD pointer to 26
  u32(22, 0);                                   // no next IFD
  u16(26, 1);                                   // one Exif entry
  u16(28, 0x9003); u16(30, 2); u32(32, 20); u32(36, 44); // DateTimeOriginal ASCII at 44
  u32(40, 0);
  tiff.write(`${dateTime}\0`, 44, "ascii");
  const body = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
  const seg = Buffer.alloc(4 + body.length);
  seg[0] = 0xff; seg[1] = 0xe1; seg.writeUInt16BE(body.length + 2, 2);
  body.copy(seg, 4);
  return seg;
}

export function commentSegment(text) {
  const body = Buffer.from(text, "utf8");
  const seg = Buffer.alloc(4 + body.length);
  seg[0] = 0xff; seg[1] = 0xfe; seg.writeUInt16BE(body.length + 2, 2);
  body.copy(seg, 4);
  return seg;
}

/**
 * One synthetic photo. Pass exif: null for a photo with no EXIF date.
 * @param {string|number} id
 * @param {{ exif?: string|null, little?: boolean }} [options]
 */
export function syntheticJpeg(id, { exif = "2024:03:15 10:30:00", little = true } = {}) {
  const parts = [BASE.subarray(0, 2)];
  if (exif) parts.push(exifApp1(exif, little));
  parts.push(commentSegment(`SYNTHETIC test photo ${id}. Not a real photo.`));
  parts.push(BASE.subarray(2));
  return Buffer.concat(parts);
}
