// Minimal Office Open XML .xlsx writer. Supports static values, formulas,
// number formats, hidden rows/columns/sheets, data validation, and defined names.
// No network. Does not write VBA or an .xls/BIFF file.
import { deflateRawSync, crc32 } from "node:zlib";

export type CellValue = string | number | null | undefined;
export type NumFmt = "general" | "int" | "money" | "text" | "ageYears" | "ageMonths" | "condition" | "itemNum";

export interface Cell {
  v?: CellValue;
  f?: string;
  numFmt?: NumFmt;
}

export type CellInput = CellValue | Cell;

export interface DataValidation {
  type: "whole" | "decimal" | "list";
  operator?: "between" | "greaterThanOrEqual";
  sqref: string;
  formula1: string;
  formula2?: string;
  allowBlank?: boolean;
  showErrorMessage?: boolean;
  errorStyle?: "stop" | "warning" | "information";
  errorTitle?: string;
  error?: string;
}

export interface DefinedName {
  name: string;
  refers: string;
}

export interface SheetSpec {
  name: string;
  hidden?: boolean;
  // 1-based row -> 1-based column -> value
  cells: Map<string, Cell>;
  merges?: string[];
  colWidths?: number[];
  colFormats?: (NumFmt | undefined)[];
  rowHeights?: Record<number, number>;
  hiddenRows?: number[];
  hiddenColStart?: number;
  hiddenColEnd?: number;
  validations?: DataValidation[];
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
  const cell: Cell = value != null && typeof value === "object" && ("v" in value || "f" in value)
    ? value
    : { v: value as CellValue };
  if (!cell.f && (cell.v == null || cell.v === "")) return;
  sheet.cells.set(cellRef(col, row), cell);
}

export function setFormula(sheet: SheetSpec, col: number, row: number, formula: string, opts: { cached?: CellValue; numFmt?: NumFmt } = {}) {
  const f = formula.replace(/^\s*=/, "");
  setCell(sheet, col, row, { f, v: opts.cached, numFmt: opts.numFmt });
}

function xmlEscape(s: string): string {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Formula and other element text: escape & and < only. Quotes are legal in text nodes
// and escaping them as &quot; can hide the formula from some readers.
function xmlText(s: string): string {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");
}

const STYLE_INDEX: Record<NumFmt, number> = {
  general: 0,
  money: 1,
  int: 2,
  text: 3,
  ageYears: 4,
  ageMonths: 5,
  condition: 5,
  itemNum: 5,
};

function styleAttr(fmt?: NumFmt): string {
  if (!fmt || fmt === "general") return "";
  return ` s="${STYLE_INDEX[fmt]}"`;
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
  const hiddenRows = new Set(spec.hiddenRows ?? []);
  const rowXml: string[] = [];
  const rows = new Set([...byRow.keys(), ...hiddenRows]);
  for (const r of [...rows].sort((a, b) => a - b)) {
    const height = spec.rowHeights?.[r];
    const ht = height ? ` ht="${height}" customHeight="1"` : "";
    const hidden = hiddenRows.has(r) ? ' hidden="1"' : "";
    const cells = (byRow.get(r) ?? []).sort((a, b) => a.col.localeCompare(b.col));
    const inner = cells
      .map(({ ref, cell }) => {
        const style = styleAttr(cell.numFmt);
        if (cell.f) {
          const cached = cell.v;
          if (typeof cached === "number" && Number.isFinite(cached)) {
            return `<c r="${ref}"${style}><f>${xmlText(cell.f)}</f><v>${cached}</v></c>`;
          }
          // Empty or text cached result: t="str" so readers keep the formula cell.
          return `<c r="${ref}"${style} t="str"><f>${xmlText(cell.f)}</f><v>${xmlText(cached == null ? "" : String(cached))}</v></c>`;
        }
        if (typeof cell.v === "number" && Number.isFinite(cell.v)) {
          return `<c r="${ref}"${style}><v>${cell.v}</v></c>`;
        }
        const t = cell.numFmt === "text" ? ' t="inlineStr"' : ' t="inlineStr"';
        return `<c r="${ref}"${style}${t}><is><t>${xmlEscape(String(cell.v ?? ""))}</t></is></c>`;
      })
      .join("");
    rowXml.push(`<row r="${r}"${ht}${hidden}>${inner}</row>`);
  }

  const colParts: string[] = [];
  const widths = spec.colWidths || [];
  const formats = spec.colFormats || [];
  const colCount = Math.max(widths.length, formats.length);
  for (let i = 0; i < colCount; i++) {
    const attrs = [`min="${i + 1}"`, `max="${i + 1}"`];
    if (widths[i] != null) attrs.push(`width="${widths[i]}"`, `customWidth="1"`);
    if (formats[i]) attrs.push(`style="${STYLE_INDEX[formats[i]!]}"`);
    colParts.push(`<col ${attrs.join(" ")}/>`);
  }
  if (spec.hiddenColStart && spec.hiddenColEnd && spec.hiddenColEnd >= spec.hiddenColStart) {
    colParts.push(`<col min="${spec.hiddenColStart}" max="${spec.hiddenColEnd}" hidden="1"/>`);
  }
  const colsXml = colParts.length ? `<cols>${colParts.join("")}</cols>` : "";
  const merges = spec.merges || [];
  const mergeXml = merges.length
    ? `<mergeCells count="${merges.length}">${merges.map((ref) => `<mergeCell ref="${ref}"/>`).join("")}</mergeCells>`
    : "";
  const vals = spec.validations || [];
  const validationXml = vals.length
    ? `<dataValidations count="${vals.length}">${vals.map((dv) => {
        const attrs = [
          `type="${dv.type}"`,
          dv.operator ? `operator="${dv.operator}"` : "",
          `allowBlank="${dv.allowBlank === false ? 0 : 1}"`,
          `showErrorMessage="${dv.showErrorMessage ? 1 : 0}"`,
          dv.errorStyle ? `errorStyle="${dv.errorStyle}"` : "",
          dv.errorTitle ? `errorTitle="${xmlEscape(dv.errorTitle)}"` : "",
          dv.error ? `error="${xmlEscape(dv.error)}"` : "",
          `sqref="${xmlEscape(dv.sqref)}"`,
        ].filter(Boolean);
        const f2 = dv.formula2 != null && dv.formula2 !== "" ? `<formula2>${xmlText(dv.formula2)}</formula2>` : "";
        return `<dataValidation ${attrs.join(" ")}><formula1>${xmlEscape(dv.formula1)}</formula1>${f2}</dataValidation>`;
      }).join("")}</dataValidations>`
    : "";
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<sheetFormatPr defaultRowHeight="15"/>` +
    colsXml +
    `<sheetData>${rowXml.join("")}</sheetData>` +
    mergeXml +
    validationXml +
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

function workbookXml(sheets: SheetSpec[], definedNames: DefinedName[] = []): string {
  const sheetTags = sheets
    .map((s, i) => {
      const hidden = s.hidden ? ' state="hidden"' : "";
      return `<sheet name="${xmlEscape(s.name)}" sheetId="${i + 1}"${hidden} r:id="rId${i + 1}"/>`;
    })
    .join("");
  const names = definedNames.length
    ? `<definedNames>${definedNames.map((n) => `<definedName name="${xmlEscape(n.name)}">${xmlEscape(n.refers)}</definedName>`).join("")}</definedNames>`
    : "";
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets>${sheetTags}</sheets>` +
    names +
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
  // Built-in: 0 General, 1 0, 2 0.00, 3 #,##0, 4 #,##0.00, 49 @
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>` +
    `<fills count="1"><fill><patternFill patternType="none"/></fill></fills>` +
    `<borders count="1"><border/></borders>` +
    `<cellStyleXfs count="1"><xf/></cellStyleXfs>` +
    `<cellXfs count="6">` +
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
    `<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
    `<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
    `<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
    `<xf numFmtId="2" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
    `<xf numFmtId="1" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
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

export function buildXlsx(sheets: SheetSpec[], definedNames: DefinedName[] = []): Buffer {
  const files = [
    { name: "[Content_Types].xml", data: Buffer.from(contentTypes(sheets.map((s) => s.name)), "utf8") },
    { name: "_rels/.rels", data: Buffer.from(relsRoot(), "utf8") },
    { name: "xl/workbook.xml", data: Buffer.from(workbookXml(sheets, definedNames), "utf8") },
    { name: "xl/_rels/workbook.xml.rels", data: Buffer.from(workbookRels(sheets.map((s) => s.name)), "utf8") },
    { name: "xl/styles.xml", data: Buffer.from(stylesXml(), "utf8") },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: Buffer.from(sheetXml(s), "utf8") })),
  ];
  return zipStore(files);
}

export function newSheet(name: string): SheetSpec {
  return { name, cells: new Map(), merges: [], colWidths: [], rowHeights: {} };
}
