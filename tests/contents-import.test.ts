// Official XactContents Import Template v4.2 headers, order, and .xlsx file type. Fictional data only. No live calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import {
  TEMPLATE_HEADERS,
  TEMPLATE_VERSION,
  TEMPLATE_SHEET_NAME,
  PREFILLED_SHEET_NAME,
  TEMPLATE_CONDITION_TOKENS,
  OFFICIAL_SOURCES,
  OFFICIAL_TEMPLATE_PATH,
  OFFICIAL_TEMPLATE_HEADINGS_PATH,
  OFFICIAL_TEMPLATE_SHA256,
  IMPORTANT_INFORMATION_NOTE,
  TOTAL_COST_FORMULA,
  TOTAL_SUM_FORMULA,
  TEMPLATE_STATES_PROVS,
  TEMPLATE_ROOMS,
  buildContentsImportWorkbook,
  buildContentsImportSheet,
  headerRowFromSheet,
  claimFromFixture,
  parseMoney,
  mapCondition,
  stateFromAddress,
} from "../server/contents-import.ts";
import { buildProductLinksWorkbook, productLinksToCsv, PRODUCT_LINKS_HEADERS } from "../server/product-links.ts";
import { ReviewState } from "../server/review.ts";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import XLSX from "xlsx";

const fictionalClaim = {
  customer: {
    insured_name: "Jordan Ellery (MOCK)",
    loss_address: "1428 Maplewood Terrace, Fairhaven, ZZ 00000 (MOCK)",
  },
  claim: { claim_number: "MOCK-CLM-2026-000417", policy_number: "MOCK-POL-88-1024" },
  adjuster: { name: "Avery Quinlan (MOCK)" },
};

const lamp = {
  id: "item-001",
  room: "Living room",
  description: "White ceramic table lamp with a black metal frame",
  category: "Lamp",
  brand: "Acme",
  model: "L-200",
  qty: 2,
  needs_review: false,
  status: "draft",
};

function coerceCell(value: unknown) {
  if (value != null && (typeof value === "number" || (typeof value === "object" && (value as { constructor?: { name?: string } }).constructor?.name === "Decimal"))) {
    return Number(value);
  }
  return value;
}

function readWorkbook(buf: Buffer) {
  const dir = mkdtempSync(join(tmpdir(), "xc-"));
  const file = join(dir, "contents-import.xlsx");
  writeFileSync(file, buf);
  const py = `
import json, openpyxl
from openpyxl.utils import get_column_letter
path = ${jsonPath(file)}
wb = openpyxl.load_workbook(path, data_only=False)
cached = openpyxl.load_workbook(path, data_only=True)
ws = wb["Inventory"]
cws = cached["Inventory"]
headers = [ws.cell(8, c).value for c in range(1, 13)]
def cell_num(ws, row, col):
    v = ws.cell(row, col).value
    if isinstance(v, (int, float)) or type(v).__name__ == "Decimal":
        return float(v)
    return v
validations = []
for dv in ws.data_validations.dataValidation:
    validations.append({
      "type": dv.type,
      "operator": dv.operator,
      "sqref": str(dv.sqref),
      "formula1": dv.formula1,
      "formula2": dv.formula2,
      "showError": bool(dv.showErrorMessage),
    })
pref = wb["PrefilledInformation"] if "PrefilledInformation" in wb.sheetnames else None
print(json.dumps({
  "sheet_names": wb.sheetnames,
  "sheet": ws.title,
  "prefilled_hidden": None if pref is None else pref.sheet_state,
  "row1_hidden": bool(ws.row_dimensions[1].hidden),
  "col_m_hidden": bool(getattr(ws.column_dimensions.get("M"), "hidden", False)),
  "a1": ws["A1"].value,
  "tokens": [ws.cell(1, c).value for c in range(2, 6)],
  "headers": headers,
  "max_column": max(c for row in ws.iter_rows(min_row=1, max_row=9, max_col=20) for c, cell in enumerate(row, start=1) if cell.value is not None),
  "insured": ws["E2"].value,
  "claim": ws["I2"].value,
  "adjuster": ws["E3"].value,
  "policy": ws["I3"].value,
  "state": ws["L3"].value,
  "a2": ws["A2"].value,
  "g2": ws["G2"].value,
  "l2": ws["L2"].value,
  "a3": ws["A3"].value,
  "g3": ws["G3"].value,
  "a4": ws["A4"].value,
  "a7": ws["A7"].value,
  "k7": cell_num(cws, 7, 11),
  "k7_formula": ws["K7"].value,
  "l9_formula": ws["L9"].value,
  "d9_format": ws["D9"].number_format,
  "h9_format": ws["H9"].number_format or ws.column_dimensions["H"].number_format,
  "i9_format": ws["I9"].number_format or (ws.cell(9, 9).number_format),
  "row9": [cell_num(cws, 9, c) for c in range(1, 13)],
  "info": ws["D4"].value,
  "validations": validations,
  "states": [pref.cell(r, 1).value for r in range(2, 74)] if pref is not None else [],
  "rooms": [pref.cell(r, 1).value for r in range(81, 115)] if pref is not None else [],
}))
`;
  const r = spawnSync("python3", ["-c", py], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return JSON.parse(r.stdout);
}

function normalizeFormula(value: unknown): string {
  return String(value ?? "").replace(/^=/, "").replace(/\s+/g, "").toUpperCase();
}

function jsonPath(p: string) {
  return JSON.stringify(p);
}

test("official sources are the Xactware help pages for the Excel inventory template", () => {
  assert.ok(OFFICIAL_SOURCES[0].includes("xactware.helpdocs.io"));
  assert.ok(OFFICIAL_SOURCES[0].includes("download-the-excel-inventory-template"));
  assert.ok(OFFICIAL_SOURCES[1].includes("import-template"));
});

test("the workbook headers match Import Template v4.2 in name and order", () => {
  assert.deepEqual([...TEMPLATE_HEADERS], [
    "Item #",
    "Room",
    "Brand or Manufacturer",
    "Model#",
    "Item Description",
    "Original Vendor",
    "Quantity Lost",
    "Item Age (Years)",
    "Item Age (Months)",
    "Condition",
    "Cost to Replace Pre-Tax (each)",
    "Total Cost",
  ]);
  const sheet = buildContentsImportSheet(claimFromFixture(fictionalClaim), [lamp]);
  assert.deepEqual(headerRowFromSheet(sheet), [...TEMPLATE_HEADERS]);
});

test("the .xlsx file type, sheet layout, and headers match the official template", () => {
  const buf = buildContentsImportWorkbook(claimFromFixture(fictionalClaim), [
    {
      ...lamp,
      product_name: "Acme table lamp (MOCK)",
      product_model: "L-200",
      product_link: "https://www.google.com/search?q=Acme+L-200+table+lamp",
      product_price: "$89.00",
      product_price_source: "Reviewer-entered sample (MOCK)",
      product_price_date: "2026-11-27",
    },
  ]);
  assert.equal(buf.subarray(0, 2).toString("utf8"), "PK");
  const wb = readWorkbook(buf);
  assert.deepEqual(wb.sheet_names, [TEMPLATE_SHEET_NAME, PREFILLED_SHEET_NAME]);
  assert.equal(wb.sheet, TEMPLATE_SHEET_NAME);
  assert.equal(wb.prefilled_hidden, "hidden");
  assert.equal(wb.row1_hidden, true);
  assert.equal(wb.col_m_hidden, true);
  assert.equal(wb.a1, TEMPLATE_VERSION);
  assert.deepEqual(wb.tokens, ["Average", "Below Avg.", "Above Avg.", "New"]);
  assert.deepEqual(wb.headers, [...TEMPLATE_HEADERS]);
  assert.equal(wb.max_column, 12);
  assert.equal(wb.a2, "Insured:");
  assert.equal(wb.g2, "Claim Number:");
  assert.equal(wb.l2, "State/Prov:");
  assert.equal(wb.a3, "Adjuster:");
  assert.equal(wb.g3, "Policy Number:");
  assert.equal(wb.a4, "Important Information:");
  assert.match(String(wb.a7), /Total Estimated Replacement Cost/);
  assert.equal(wb.insured, "Jordan Ellery (MOCK)");
  assert.equal(wb.claim, "MOCK-CLM-2026-000417");
  assert.equal(wb.adjuster, "Avery Quinlan (MOCK)");
  assert.equal(wb.policy, "MOCK-POL-88-1024");
  assert.equal(wb.state, "ZZ");
  assert.deepEqual(wb.row9.slice(0, 7), [1, "Living room", "Acme", "L-200", lamp.description, null, 2]);
  assert.equal(wb.row9[10], 89);
  assert.equal(wb.row9[11], 178);
  assert.equal(wb.k7, 178);
  assert.equal(normalizeFormula(wb.k7_formula), normalizeFormula(TOTAL_SUM_FORMULA));
  assert.equal(normalizeFormula(wb.l9_formula), normalizeFormula(TOTAL_COST_FORMULA(9)));
  assert.equal(wb.d9_format, "@");
  assert.equal(String(wb.info), IMPORTANT_INFORMATION_NOTE);
  assert.doesNotMatch(String(wb.info), /https:\/\//);
  assert.doesNotMatch(String(wb.info), /has not been run/);
  assert.doesNotMatch(String(wb.info), /the client|the client/i);
  const links = productLinksToCsv([
    {
      ...lamp,
      product_name: "Acme table lamp (MOCK)",
      product_model: "L-200",
      product_link: "https://www.google.com/search?q=Acme+L-200+table+lamp",
      product_price: "$89.00",
      product_price_source: "Reviewer-entered sample (MOCK)",
      product_price_date: "2026-11-27",
    },
  ]);
  assert.match(links, /Acme table lamp \(MOCK\)/);
  assert.match(links, /https:\/\/www\.google\.com\/search\?q=Acme\+L-200\+table\+lamp/);
  assert.match(links, /Reviewer-entered sample \(MOCK\)/);
});

test("helpers parse money, conditions, and a fictional state code", () => {
  assert.equal(parseMoney("$89.00"), 89);
  assert.equal(parseMoney("1,234.50"), 1234.5);
  assert.equal(mapCondition("Above Avg."), "Above Avg.");
  assert.equal(mapCondition("No visible damage; light blue upholstered couch"), "");
  assert.equal(stateFromAddress("1428 Maplewood Terrace, Fairhaven, ZZ 00000 (MOCK)"), "ZZ");
});

test("unpriced items leave Cost blank, not 0, and do not add unofficial Inventory columns", () => {
  const buf = buildContentsImportWorkbook(claimFromFixture(fictionalClaim), [{ ...lamp, qty: 1 }]);
  const wb = readWorkbook(buf);
  assert.equal(wb.row9[10], null);
  assert.equal(wb.row9[11], null);
  assert.equal(wb.headers.length, 12);
  assert.ok(!wb.headers.includes("Source Link"));
  assert.ok(!wb.headers.includes("product_link"));
  assert.equal(String(wb.info), IMPORTANT_INFORMATION_NOTE);
  assert.doesNotMatch(String(wb.info), /0\.00/);
  assert.equal(normalizeFormula(wb.l9_formula), normalizeFormula(TOTAL_COST_FORMULA(9)));
});

test("the confirmed export route returns the official-template workbook of approved lines only", async () => {
  const { handle } = await import("../server/server.ts");
  const JSON_HDR = { "content-type": "application/json" };
  assert.equal(handle("GET", "/api/export.contents-import.xlsx").status, 409);
  const rev = handle("GET", "/api/review");
  const cookie = rev.headers!["Set-Cookie"].split(";")[0];
  const body = JSON.parse(String(rev.body));
  const token = body.reviewToken;
  const first = body.items[0];
  const hdr = { ...JSON_HDR, cookie };
  assert.equal(handle("POST", "/api/review/shown", JSON.stringify({ id: first.id, reviewToken: token }), hdr).status, 200);
  assert.equal(handle("POST", `/api/review/${first.id}/approve`, JSON.stringify({ reviewToken: token }), hdr).status, 200);
  assert.equal(handle("POST", "/api/review/product-match", JSON.stringify({
    id: first.id,
    reviewToken: token,
    action: "edit",
    product_name: "Sample floor lamp (MOCK)",
    model: "FL-1",
    link_kind: "search",
    link_url: "https://store.example.com/manual/floor-lamp-fl-1",
    price: "$45.00",
    price_source: "Reviewer-entered sample (MOCK)",
    price_date: "2026-11-27",
  }), hdr).status, 200);
  assert.equal(handle("POST", "/api/export/confirm", JSON.stringify({ reviewToken: token }), hdr).status, 200);
  const file = handle("GET", "/api/export.contents-import.xlsx", "", { cookie });
  assert.equal(file.status, 200);
  assert.equal(file.type, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  const buf = Buffer.isBuffer(file.body) ? file.body : Buffer.from(file.body as string);
  const wb = readWorkbook(buf);
  assert.deepEqual(wb.headers, [...TEMPLATE_HEADERS]);
  assert.equal(wb.row9[4], first.description);
  assert.equal(wb.row9[10], 45);
  assert.equal(String(wb.info), IMPORTANT_INFORMATION_NOTE);
  assert.doesNotMatch(String(wb.info), /Sample floor lamp/);
  const links = handle("GET", "/api/export.product-links.csv", "", { cookie });
  assert.equal(links.status, 200, String(links.body));
  assert.match(String(links.body), /Sample floor lamp \(MOCK\)/);
  assert.match(String(links.body), /\$45\.00/);
});

test("ReviewState export rows leave Cost blank until a priced match is entered", () => {
  const r = new ReviewState();
  r.markShown([lamp]);
  r.decide(lamp, "approve");
  const rows = r.exportRows([lamp], []);
  const wb = readWorkbook(buildContentsImportWorkbook(claimFromFixture(fictionalClaim), rows));
  assert.equal(wb.row9[10], null);
  assert.equal(String(wb.info), IMPORTANT_INFORMATION_NOTE);
  assert.doesNotMatch(productLinksToCsv(rows), /Example table lamp \(MOCK\)/);
  r.decideProductMatch(lamp, "edit", {
    product_name: "Acme table lamp (MOCK)",
    model: "L-200",
    link_kind: "manual",
    link_url: "https://store.example.com/manual/acme-l-200",
    price: "$89.00",
    price_source: "Reviewer-entered sample (MOCK)",
    price_date: "2026-11-27",
    store: "Reviewer-entered store (MOCK)",
  });
  const priced = readWorkbook(buildContentsImportWorkbook(claimFromFixture(fictionalClaim), r.exportRows([lamp], [])));
  assert.equal(priced.row9[10], 89);
});

test("our workbook matches official v4.2 sheet names, header order, admin labels, and formulas", () => {
  const headingsPath = fileURLToPath(new URL("../" + OFFICIAL_TEMPLATE_HEADINGS_PATH, import.meta.url));
  const saved = JSON.parse(readFileSync(headingsPath, "utf8")) as {
    source?: string;
    sha256: string;
    sheet_names: string[];
    admin_labels: Record<string, string>;
    column_headings: string[];
    formulas: { K7: string; L9: string; L5008: string };
    prefilled: { A1: string; B1: string; hidden: number | null; states_provs: string[]; rooms: string[] };
  };
  assert.equal(saved.sha256, OFFICIAL_TEMPLATE_SHA256);
  assert.match(String(saved.source ?? ""), /claimsdepartment\.com/i);
  assert.doesNotMatch(String(saved.source ?? ""), /downloaded from Xactware/i);
  const ours = XLSX.read(buildContentsImportWorkbook(claimFromFixture(fictionalClaim), [{ ...lamp, product_price: "$89.00", product_price_source: "Reviewer-entered sample (MOCK)", product_price_date: "2026-11-27" }]), { type: "buffer", cellFormula: true });
  assert.deepEqual(ours.SheetNames, saved.sheet_names);
  assert.deepEqual(ours.SheetNames, [TEMPLATE_SHEET_NAME, PREFILLED_SHEET_NAME]);
  const uInv = ours.Sheets[TEMPLATE_SHEET_NAME];
  for (const [addr, value] of Object.entries(saved.admin_labels)) {
    assert.equal(String(uInv[addr]?.v ?? ""), value, addr);
  }
  assert.deepEqual(
    TEMPLATE_HEADERS.map((_, i) => String(uInv[XLSX.utils.encode_cell({ r: 7, c: i })]?.v ?? "")),
    saved.column_headings,
  );
  assert.deepEqual([...TEMPLATE_HEADERS], saved.column_headings);
  assert.equal(normalizeFormula(uInv.K7?.f ?? uInv.K7?.v), normalizeFormula(saved.formulas.K7));
  assert.equal(normalizeFormula(uInv.L9?.f ?? uInv.L9?.v), normalizeFormula(saved.formulas.L9));
  assert.equal(normalizeFormula(uInv.L5008?.f ?? uInv.L5008?.v), normalizeFormula(saved.formulas.L5008));
  assert.equal(uInv.A9?.v, 1);
  assert.equal(uInv.A5008?.v, 5000);
  const uPref = ours.Sheets[PREFILLED_SHEET_NAME];
  assert.equal(uPref.A1?.v, saved.prefilled.A1);
  assert.equal(uPref.B1?.v, saved.prefilled.B1);
  assert.equal(uPref.A2?.v, "AB");
  assert.equal(uPref.A81?.v, "Apartment");
  assert.deepEqual([...TEMPLATE_STATES_PROVS], saved.prefilled.states_provs);
  assert.deepEqual([...TEMPLATE_ROOMS], saved.prefilled.rooms);
  const hiddenOurs = ours.Workbook?.Sheets?.find((s: { name?: string }) => s.name === PREFILLED_SHEET_NAME);
  assert.equal(hiddenOurs?.Hidden, saved.prefilled.hidden);
  const officialPath = (process.env.OFFICIAL_TEMPLATE_PATH || OFFICIAL_TEMPLATE_PATH).trim()
    || join(fileURLToPath(new URL("..", import.meta.url)), "..", "reference", "official-xactcontents-import-template.xls");
  if (!existsSync(officialPath)) {
    return;
  }
  const officialBytes = readFileSync(officialPath);
  assert.equal(createHash("sha256").update(officialBytes).digest("hex"), OFFICIAL_TEMPLATE_SHA256);
});

test("the companion Product Links report carries prices and links off the Inventory sheet", () => {
  const items = [{
    ...lamp,
    product_name: "Acme table lamp (MOCK)",
    product_model: "L-200",
    product_link: "https://store.example.com/manual/acme-l-200",
    product_price: "$89.00",
    product_price_source: "Reviewer-entered sample (MOCK)",
    product_price_date: "2026-11-27",
    product_store: "Example Home Goods (MOCK)",
  }];
  const csv = productLinksToCsv(items);
  assert.equal(csv.split("\n")[0], PRODUCT_LINKS_HEADERS.join(","));
  assert.match(csv, /Match label,Match reason/);
  assert.match(csv, /store\.example\.com\/manual\/acme-l-200/);
  assert.match(csv, /Example Home Goods \(MOCK\)/);
  const xlsx = buildProductLinksWorkbook(items);
  const wb = XLSX.read(xlsx, { type: "buffer" });
  assert.deepEqual(wb.SheetNames, ["Product Links"]);
  const cell = wb.Sheets["Product Links"]["F3"];
  assert.match(String(cell?.v ?? ""), /store\.example\.com/);
});
