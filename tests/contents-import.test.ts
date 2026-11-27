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
  TEMPLATE_CONDITION_TOKENS,
  OFFICIAL_SOURCES,
  buildContentsImportWorkbook,
  buildContentsImportSheet,
  headerRowFromSheet,
  claimFromFixture,
  parseMoney,
  mapCondition,
  stateFromAddress,
} from "../server/contents-import.ts";
import { ReviewState } from "../server/review.ts";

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

function readWorkbook(buf: Buffer) {
  const dir = mkdtempSync(join(tmpdir(), "xc-"));
  const file = join(dir, "contents-import.xlsx");
  writeFileSync(file, buf);
  const py = `
import json, openpyxl
wb = openpyxl.load_workbook(${jsonPath(file)}, data_only=True)
ws = wb.active
max_column = ws.max_column
headers = [ws.cell(8, c).value for c in range(1, (max_column or 0) + 1)]
formulas = []
for row in ws.iter_rows():
    for cell in row:
        if cell.value is not None and isinstance(cell.value, str) and str(cell.value).startswith("="):
            formulas.append(cell.coordinate)
        if getattr(cell, "data_type", "") == "f":
            formulas.append(cell.coordinate)
print(json.dumps({
  "sheet": ws.title,
  "a1": ws["A1"].value,
  "tokens": [ws.cell(1, c).value for c in range(2, 6)],
  "headers": headers,
  "max_column": ws.max_column,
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
  "k7": float(ws["K7"].value) if ws["K7"].value is not None else None,
  "row9": [float(ws.cell(9, c).value) if isinstance(ws.cell(9, c).value, (int, float)) or type(ws.cell(9, c).value).__name__ == "Decimal" else ws.cell(9, c).value for c in range(1, 13)],
  "info": ws["D4"].value,
  "formulas": formulas,
}))
`;
  const r = spawnSync("python3", ["-c", py], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return JSON.parse(r.stdout);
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
  assert.equal(wb.sheet, TEMPLATE_SHEET_NAME);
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
  assert.deepEqual(wb.formulas, []);
  assert.match(String(wb.info), /https:\/\/www\.google\.com\/search\?q=Acme\+L-200\+table\+lamp/);
  assert.match(String(wb.info), /Reviewer-entered sample \(MOCK\)/);
  assert.match(String(wb.info), /not an ESX/);
  assert.doesNotMatch(String(wb.info), /the client|the client/i);
});

test("helpers parse money, conditions, and a fictional state code", () => {
  assert.equal(parseMoney("$89.00"), 89);
  assert.equal(parseMoney("1,234.50"), 1234.5);
  assert.equal(mapCondition("Above Avg."), "Above Avg.");
  assert.equal(mapCondition("No visible damage; light blue upholstered couch"), "");
  assert.equal(stateFromAddress("1428 Maplewood Terrace, Fairhaven, ZZ 00000 (MOCK)"), "ZZ");
});

test("unapproved product prices stay 0.00 and are not treated as official columns on the inventory sheet", () => {
  const buf = buildContentsImportWorkbook(claimFromFixture(fictionalClaim), [{ ...lamp, qty: 1 }]);
  const wb = readWorkbook(buf);
  assert.equal(wb.row9[10], 0);
  assert.equal(wb.row9[11], 0);
  assert.equal(wb.headers.length, 12);
  assert.ok(!wb.headers.includes("Source Link"));
  assert.ok(!wb.headers.includes("product_link"));
  assert.match(String(wb.info), /Unpriced item\(s\) exported as 0\.00/);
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
  assert.match(String(wb.info), /Sample floor lamp \(MOCK\)/);
});

test("ReviewState export rows carry an auto-accepted catalog price into the workbook", () => {
  const r = new ReviewState();
  r.markShown([lamp]);
  r.decide(lamp, "approve");
  const rows = r.exportRows([lamp], []);
  const wb = readWorkbook(buildContentsImportWorkbook(claimFromFixture(fictionalClaim), rows));
  assert.equal(wb.row9[10], 45);
  assert.match(String(wb.info), /Example table lamp \(MOCK\)|Auto-accepted product matches/);
  r.decideProductMatch(lamp, "edit", {
    product_name: "Acme table lamp (MOCK)",
    model: "L-200",
    link_kind: "manual",
    link_url: "https://catalog.example.com/manual/acme-l-200",
    price: "$89.00",
    price_source: "Reviewer-entered sample (MOCK)",
    price_date: "2026-11-27",
    store: "Reviewer-entered store (MOCK)",
  });
  const priced = readWorkbook(buildContentsImportWorkbook(claimFromFixture(fictionalClaim), r.exportRows([lamp], [])));
  assert.equal(priced.row9[10], 89);
});
