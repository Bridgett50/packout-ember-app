// A small, dependency-free PDF 1.4 writer: wrapped Helvetica text, headings, and vector signature ink.
// Output is deterministic for the same input, so the SHA-256 of the file can be re-checked later.

export interface InkPoint { x: number; y: number }
export type InkStroke = InkPoint[];

export type PdfBlock =
  | { kind: "title"; text: string }
  | { kind: "heading"; text: string }
  | { kind: "text"; text: string; size?: number }
  | { kind: "signature"; label: string; strokes: InkStroke[]; padWidth: number; padHeight: number; caption: string }
  | { kind: "pagebreak" };

const PAGE_W = 612;
const PAGE_H = 792;
const MARGIN = 54;

/** Keep only printable Latin-1 so byte length == string length; swap smart quotes and dashes first. */
export function pdfSafe(s: string): string {
  return String(s)
    .replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[\u2013\u2014]/g, "-").replace(/\u00A7/g, "Sec.")
    .replace(/\u2026/g, "...").replace(/[^\x20-\x7E]/g, "?");
}

function esc(s: string): string {
  return pdfSafe(s).replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

export function wrap(text: string, maxChars: number): string[] {
  const out: string[] = [];
  for (const para of String(text).split("\n").map(pdfSafe)) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) { out.push(""); continue; }
    let line = "";
    for (let w of words) {
      while (w.length > maxChars) { if (line) { out.push(line); line = ""; } out.push(w.slice(0, maxChars)); w = w.slice(maxChars); }
      if (!line) line = w;
      else if (line.length + 1 + w.length <= maxChars) line += ` ${w}`;
      else { out.push(line); line = w; }
    }
    if (line) out.push(line);
  }
  return out;
}

const n = (v: number) => (Math.round(v * 100) / 100).toString();

export function buildPdf(blocks: PdfBlock[], footer = ""): string {
  const pages: string[] = [];
  let ops: string[] = [];
  let y = PAGE_H - MARGIN;
  const newPage = () => { pages.push(ops.join("\n")); ops = []; y = PAGE_H - MARGIN; };
  const need = (h: number) => { if (y - h < MARGIN + 20) newPage(); };
  const textLine = (t: string, size: number, font = "F1") => {
    need(size + 4);
    ops.push(`BT /${font} ${size} Tf ${MARGIN} ${n(y - size)} Td (${esc(t)}) Tj ET`);
    y -= size + 4;
  };

  for (const b of blocks) {
    if (b.kind === "pagebreak") { newPage(); continue; }
    if (b.kind === "title") { for (const l of wrap(b.text, 52)) textLine(l, 18, "F2"); y -= 6; continue; }
    if (b.kind === "heading") { y -= 4; for (const l of wrap(b.text, 70)) textLine(l, 12, "F2"); continue; }
    if (b.kind === "text") {
      const size = b.size ?? 10;
      for (const l of wrap(b.text, Math.floor(95 * (10 / size)))) textLine(l, size);
      y -= 3;
      continue;
    }
    // Signature: scale the pad into a 252 x 66 box and draw every stroke as a vector path.
    const boxW = 252;
    const boxH = 66;
    need(boxH + 40);
    textLine(b.label, 10, "F2");
    const top = y;
    const sx = boxW / Math.max(1, b.padWidth);
    const sy = boxH / Math.max(1, b.padHeight);
    const s = Math.min(sx, sy);
    ops.push(`0.6 0.6 0.6 RG 0.5 w ${MARGIN} ${n(top - boxH)} ${boxW} ${boxH} re S`);
    ops.push(`0.07 0.16 0.35 RG 1.2 w 1 J 1 j`);
    for (const st of b.strokes) {
      if (st.length === 0) continue;
      const pts = st.map((p) => [MARGIN + p.x * s, top - p.y * s]);
      const path = [`${n(pts[0][0])} ${n(pts[0][1])} m`];
      for (const [px, py] of pts.slice(1)) path.push(`${n(px)} ${n(py)} l`);
      if (pts.length === 1) path.push(`${n(pts[0][0] + 0.5)} ${n(pts[0][1])} l`);
      ops.push(`${path.join(" ")} S`);
    }
    ops.push("0 0 0 RG");
    y = top - boxH - 4;
    for (const l of wrap(b.caption, 100)) textLine(l, 8);
    y -= 6;
  }
  pages.push(ops.join("\n"));

  const objects: string[] = [];
  const add = (body: string) => { objects.push(body); return objects.length; };
  const catalog = add("");
  const pagesObj = add("");
  const f1 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const f2 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const kids: number[] = [];
  pages.forEach((content, i) => {
    const foot = `BT /F1 8 Tf ${MARGIN} 30 Td (${esc(`${footer}${footer ? "  |  " : ""}Page ${i + 1} of ${pages.length}`)}) Tj ET`;
    const stream = `${content}\n${foot}`;
    const c = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${c} 0 R >>`));
  });
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
  objects[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;

  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return out;
}

/** PDF text is Latin-1 only, so each char is one byte. */
export function pdfBytes(pdf: string): Uint8Array {
  const b = new Uint8Array(pdf.length);
  for (let i = 0; i < pdf.length; i++) b[i] = pdf.charCodeAt(i) & 0xff;
  return b;
}
