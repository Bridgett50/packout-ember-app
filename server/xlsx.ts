// Minimal .xlsx writer (Office Open XML). Static values only; no formulas. No network.
import { deflateRawSync, crc32 } from "node:zlib";

export type CellValue = string | number | null | undefined;
export interface Cell {
  v: CellValue;
  numFmt?: "int" | "money";
}
export type CellInput = CellValue | Cell;

export interface SheetSpec {
  name: string;
  // 1-based row -> 1-based column -> value
  cells: Map<string, Cell>;
  merges?: string[];
  colWidths?: number[];
  rowHeights?: Record<number, number>;
}

export function colLetter(col: number): string {
  let n = col;
  let s = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

export function cellRef(col: number, row: number): string {
  return `${colLetter(col)}${row}`;
}

export function setCell(sheet: SheetSpec, col: number, row: number, value: CellInput) {
  const cell: Cell = value != null && typeof value === "object" && "v" in value ? value : { v: value as CellValue };
  if (cell.v == null || cell.v === "") return;
  sheet.cells.set(cellRef(col, row), cell);
}

function xmlEscape(s: string): string {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function sheetXml(spec: SheetSpec): string {
  const located = [...spec.cells.entries()].map(([ref, cell]) => {
    const m = /^([A-Z]+)(\d+)$/.exec(ref)!;
    return { ref, col: m[1], row: Number(m[2]), cell };
  });
  const byRow = new Map<number, typeof located>();
  let maxRow = 1;
  for (const loc of located) {
    if (!byRow.has(loc.row)) byRow.set(loc.row, []);
    byRow.get(loc.row)!.push(loc);
    if (loc.row > maxRow) maxRow = loc.row;
  }
  const rowXml: string[] = [];
  const rows = [...byRow.keys()].sort((a, b) => a - b);
  for (const r of rows) {
    const height = spec.rowHeights?.[r];
    const ht = height ? ` ht="${height}" customHeight="1"` : "";
    const cells = byRow.get(r)!.sort((a, b) => a.col.localeCompare(b.col));
    const inner = cells
      .map(({ ref, cell }) => {
        if (typeof cell.v === "number" && Number.isFinite(cell.v)) {
          const style = cell.numFmt === "money" ? ' s="1"' : cell.numFmt === "int" ? ' s="2"' : "";
          return `<c r="${ref}"${style}><v>${cell.v}</v></c>`;
        }
        return `<c r="${ref}" t="inlineStr"><is><t>${xmlEscape(String(cell.v))}</t></is></c>`;
      })
      .join("");
    rowXml.push(`<row r="${r}"${ht}>${inner}</row>`);
  }
  const cols = (spec.colWidths || [])
    .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
    .join("");
  const colsXml = cols ? `<cols>${cols}</cols>` : "";
  const merges = spec.merges || [];
  const mergeXml = merges.length
    ? `<mergeCells count="${merges.length}">${merges.map((ref) => `<mergeCell ref="${ref}"/>`).join("")}</mergeCells>`
    : "";
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<sheetFormatPr defaultRowHeight="15"/>` +
    colsXml +
    `<sheetData>${rowXml.join("")}</sheetData>` +
    mergeXml +
    `</worksheet>`
  );
}

function contentTypes(sheetNames: string[]): string {
  const extras = sheetNames
    .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
    .join("");
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    extras +
    `</Types>`
  );
}

function relsRoot(): string {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`
  );
}

function workbookXml(sheetNames: string[]): string {
  const sheets = sheetNames
    .map((name, i) => `<sheet name="${xmlEscape(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
    .join("");
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets>${sheets}</sheets>` +
    `</workbook>`
  );
}

function workbookRels(sheetNames: string[]): string {
  const rels = sheetNames
    .map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
    .join("");
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    rels +
    `<Relationship Id="rId${sheetNames.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `</Relationships>`
  );
}

function stylesXml(): string {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<numFmts count="2">` +
    `<numFmt numFmtId="164" formatCode="#,##0.00"/>` +
    `<numFmt numFmtId="165" formatCode="#,##0"/>` +
    `</numFmts>` +
    `<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>` +
    `<fills count="1"><fill><patternFill patternType="none"/></fill></fills>` +
    `<borders count="1"><border/></borders>` +
    `<cellStyleXfs count="1"><xf/></cellStyleXfs>` +
    `<cellXfs count="3">` +
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
    `<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
    `<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
    `</cellXfs>` +
    `</styleSheet>`
  );
}

function u16(n: number): Buffer {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n);
  return b;
}
function u32(n: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
}

function zipStore(files: { name: string; data: Buffer }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name, "utf8");
    const deflated = deflateRawSync(file.data);
    const crc = crc32(file.data) >>> 0;
    const local = Buffer.concat([
      Buffer.from("PK\u0003\u0004", "binary"),
      u16(20),
      u16(0),
      u16(8),
      u16(0),
      u16(0),
      u32(crc),
      u32(deflated.length),
      u32(file.data.length),
      u16(name.length),
      u16(0),
      name,
      deflated,
    ]);
    const central = Buffer.concat([
      Buffer.from("PK\u0001\u0002", "binary"),
      u16(20),
      u16(20),
      u16(0),
      u16(8),
      u16(0),
      u16(0),
      u32(crc),
      u32(deflated.length),
      u32(file.data.length),
      u16(name.length),
      u16(0),
      u16(0),
      u16(0),
      u16(0),
      u32(0),
      u32(offset),
      name,
    ]);
    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }
  const centralDir = Buffer.concat(centrals);
  const end = Buffer.concat([
    Buffer.from("PK\u0005\u0006", "binary"),
    u16(0),
    u16(0),
    u16(files.length),
    u16(files.length),
    u32(centralDir.length),
    u32(offset),
    u16(0),
  ]);
  return Buffer.concat([...locals, centralDir, end]);
}

export function buildXlsx(sheets: SheetSpec[]): Buffer {
  const files = [
    { name: "[Content_Types].xml", data: Buffer.from(contentTypes(sheets.map((s) => s.name)), "utf8") },
    { name: "_rels/.rels", data: Buffer.from(relsRoot(), "utf8") },
    { name: "xl/workbook.xml", data: Buffer.from(workbookXml(sheets.map((s) => s.name)), "utf8") },
    { name: "xl/_rels/workbook.xml.rels", data: Buffer.from(workbookRels(sheets.map((s) => s.name)), "utf8") },
    { name: "xl/styles.xml", data: Buffer.from(stylesXml(), "utf8") },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: Buffer.from(sheetXml(s), "utf8") })),
  ];
  return zipStore(files);
}

export function newSheet(name: string): SheetSpec {
  return { name, cells: new Map(), merges: [], colWidths: [], rowHeights: {} };
}
