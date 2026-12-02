// PackOut contents workbook: our own column names, approved lines only, no vendor template content.
// Read back with the xlsx package already in devDependencies (no Python needed). Fictional data only. No live calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import XLSX from "xlsx";
import {
  CONTENTS_HEADERS,
  CONTENTS_HEADER_ROW,
  CONTENTS_SHEET_NAME,
  CONTENTS_TITLE,
  CONTENTS_CLAIM_LABELS,
  CONTENTS_NOTE,
  buildContentsImportWorkbook,
  buildContentsSheet,
  headerRowFromSheet,
  claimFromFixture,
  parseMoney,
  stateFromAddress,
} from "../server/contents-import.ts";
import { BANNED_SAMPLE } from "../server/assignment-intake.ts";
import { buildProductLinksWorkbook, productLinksToCsv, PRODUCT_LINKS_HEADERS } from "../server/product-links.ts";
import { ReviewState } from "../server/review.ts";
import { OWNER_ROLE_HDR } from "./owner-headers.ts";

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
  condition_observed: "Light smoke film on the shade",
  needs_review: false,
  status: "draft",
};

const priced = {
  ...lamp,
  product_name: "Acme table lamp (MOCK)",
  product_model: "L-200",
  product_link: "https://store.example.com/manual/acme-l-200",
  product_price: "$89.00",
  product_price_source: "Reviewer-entered sample (MOCK)",
  product_price_date: "2026-11-27",
};

function readBack(buf: Buffer) {
  const wb = XLSX.read(buf, { type: "buffer", cellFormula: true });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const at = (col: number, row: number) => ws[XLSX.utils.encode_cell({ c: col - 1, r: row - 1 })];
  const val = (col: number, row: number) => at(col, row)?.v ?? null;
  const formulas = Object.entries(ws).filter(([k, c]) => !k.startsWith("!") && (c as { f?: string }).f);
  return { wb, ws, at, val, formulas };
}

// Vendor template strings that must never come back (B6). Kept as fragments so this test is not itself a copy.
const VENDOR_FRAGMENTS = [/xact/i, /Template Version/i, /PrefilledInformation/i, /Fraud Language/i, /Cost to Replace Pre-Tax/i, /Quantity Lost/i, /Item Age \(Years\)/i, /Original Vendor/i, /Important Information:/i, /Below Avg\./i];

test("headers are PackOut's own column names, in a fixed order", () => {
  assert.deepEqual([...CONTENTS_HEADERS], [
    "Line",
    "Room",
    "Item description",
    "Category",
    "Brand",
    "Model",
    "Quantity",
    "Condition noted at packout",
    "Unit replacement price (USD)",
    "Line total (USD)",
    "Price source",
    "Price date",
  ]);
  const sheet = buildContentsSheet(claimFromFixture(fictionalClaim), [lamp]);
  assert.deepEqual(headerRowFromSheet(sheet), [...CONTENTS_HEADERS]);
  assert.equal(new Set(CONTENTS_HEADERS).size, CONTENTS_HEADERS.length, "no duplicate headers");
  for (const h of CONTENTS_HEADERS) for (const re of VENDOR_FRAGMENTS) assert.doesNotMatch(h, re, h);
});

test("the .xlsx is one visible sheet with no formulas, hidden sheets, hidden rows, or data-validation lists", () => {
  const buf = buildContentsImportWorkbook(claimFromFixture(fictionalClaim), [priced]);
  assert.equal(buf.subarray(0, 2).toString("utf8"), "PK");
  const { wb, ws, formulas } = readBack(buf);
  assert.deepEqual(wb.SheetNames, [CONTENTS_SHEET_NAME]);
  assert.equal(wb.Workbook?.Sheets?.some((s: { Hidden?: number }) => s.Hidden), false);
  assert.equal((wb.Workbook?.Names ?? []).length, 0, "no defined names");
  assert.deepEqual(formulas, [], "no spreadsheet formulas");
  assert.ok(!(ws["!rows"] ?? []).some((r: { hidden?: boolean } | undefined) => r?.hidden), "no hidden rows");
  assert.ok(!(ws["!cols"] ?? []).some((c: { hidden?: boolean } | undefined) => c?.hidden), "no hidden columns");
  const xml = buf.toString("latin1");
  assert.doesNotMatch(xml, /dataValidation/);
  assert.doesNotMatch(xml, /definedName/);
});

test("claim block, title, and note use our own labels and fictional MOCK values", () => {
  const { val } = readBack(buildContentsImportWorkbook(claimFromFixture(fictionalClaim), [priced]));
  assert.equal(val(1, 1), CONTENTS_TITLE);
  assert.deepEqual([2, 3, 4, 5, 6].map((r) => val(1, r)), [...CONTENTS_CLAIM_LABELS]);
  assert.equal(val(2, 2), "Jordan Ellery (MOCK)");
  assert.equal(val(2, 3), "MOCK-CLM-2026-000417");
  assert.equal(val(2, 4), "MOCK-POL-88-1024");
  assert.equal(val(2, 5), "Avery Quinlan (MOCK)");
  assert.equal(val(2, 6), "ZZ");
  assert.equal(val(1, 7), CONTENTS_NOTE);
  assert.match(CONTENTS_NOTE, /PackOut's own/);
  assert.match(CONTENTS_NOTE, /download that system's own template/);
  assert.doesNotMatch(String(val(1, 7)), /https:\/\//);
  assert.doesNotMatch(String(val(1, 7)), BANNED_SAMPLE);
});

test("a priced line carries quantity, unit price, a computed line total, source, and date", () => {
  const { val } = readBack(buildContentsImportWorkbook(claimFromFixture(fictionalClaim), [priced]));
  const r = CONTENTS_HEADER_ROW + 1;
  assert.deepEqual(CONTENTS_HEADERS.map((_, i) => val(i + 1, CONTENTS_HEADER_ROW)), [...CONTENTS_HEADERS]);
  assert.equal(val(1, r), 1);
  assert.equal(val(2, r), "Living room");
  assert.equal(val(3, r), lamp.description);
  assert.equal(val(4, r), "Lamp");
  assert.equal(val(5, r), "Acme");
  assert.equal(val(6, r), "L-200");
  assert.equal(val(7, r), 2);
  assert.equal(val(8, r), "Light smoke film on the shade");
  assert.equal(val(9, r), 89);
  assert.equal(val(10, r), 178);
  assert.equal(val(11, r), "Reviewer-entered sample (MOCK)");
  assert.equal(val(12, r), "2026-11-27");
  const total = r + 2;
  assert.equal(val(9, total), "Total of priced lines");
  assert.equal(val(10, total), 178);
  assert.equal(val(11, total), "1 of 1 lines priced; unpriced lines are left blank, not 0.");
});

test("unpriced lines leave price, total, source, and date blank, never 0", () => {
  const { val } = readBack(buildContentsImportWorkbook(claimFromFixture(fictionalClaim), [{ ...lamp, qty: 1 }, priced]));
  const r = CONTENTS_HEADER_ROW + 1;
  assert.equal(val(9, r), null);
  assert.equal(val(10, r), null);
  assert.equal(val(11, r), null);
  assert.equal(val(12, r), null);
  assert.equal(val(7, r), 1);
  assert.equal(val(10, r + 1), 178);
  assert.equal(val(10, r + 3), 178);
  assert.equal(val(11, r + 3), "1 of 2 lines priced; unpriced lines are left blank, not 0.");
});

test("quantity defaults to 1 for missing, zero, negative, or fractional input; money rounds to cents", () => {
  const rows = [{ ...priced, qty: 0 }, { ...priced, qty: -3 }, { ...priced, qty: 2.9 }, { ...priced, qty: undefined }, { ...priced, product_price: "$10.005" }];
  const { val } = readBack(buildContentsImportWorkbook(claimFromFixture(fictionalClaim), rows));
  const r = CONTENTS_HEADER_ROW + 1;
  assert.equal(val(7, r), 1);
  assert.equal(val(7, r + 1), 1);
  assert.equal(val(7, r + 2), 2);
  assert.equal(val(7, r + 3), 1);
  assert.equal(val(9, r + 4), 10.01);
  assert.equal(val(10, r + 4), 20.02);
});

test("helpers parse money and a fictional state code", () => {
  assert.equal(parseMoney("$89.00"), 89);
  assert.equal(parseMoney("1,234.50"), 1234.5);
  assert.equal(parseMoney(""), null);
  assert.equal(parseMoney(null), null);
  assert.equal(parseMoney("about ten"), null);
  assert.equal(stateFromAddress("1428 Maplewood Terrace, Fairhaven, ZZ 00000 (MOCK)"), "ZZ");
  assert.equal(stateFromAddress("no state here"), "");
});

test("text that looks like a formula is stored as plain text, not a formula", () => {
  const { at, formulas } = readBack(buildContentsImportWorkbook(claimFromFixture(fictionalClaim), [{ ...lamp, description: "=1+1", brand: "@cmd" }]));
  const r = CONTENTS_HEADER_ROW + 1;
  assert.equal(at(3, r)?.v, "=1+1");
  assert.equal(at(3, r)?.t, "s");
  assert.equal(at(3, r)?.f, undefined);
  assert.equal(at(5, r)?.f, undefined);
  assert.deepEqual(formulas, []);
});

test("the confirmed export route returns our contents workbook of approved lines only", async () => {
  const { handle } = await import("../server/server.ts");
  const JSON_HDR = { "content-type": "application/json", ...OWNER_ROLE_HDR };
  assert.equal(handle("GET", "/api/export.contents.xlsx").status, 409);
  assert.equal(handle("GET", "/api/export.contents-import.xlsx").status, 404, "old route name is gone");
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
  assert.equal(handle("GET", "/api/export.contents.xlsx", "", { cookie }).status, 409, "still locked before Confirm export");
  assert.equal(handle("POST", "/api/export/confirm", JSON.stringify({ reviewToken: token }), hdr).status, 200);
  const file = handle("GET", "/api/export.contents.xlsx", "", { cookie });
  assert.equal(file.status, 200);
  assert.equal(file.type, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  assert.match(String(file.headers?.["Content-Disposition"]), /packout-ember-contents\.xlsx/);
  const buf = Buffer.isBuffer(file.body) ? file.body : Buffer.from(file.body as string);
  const { val } = readBack(buf);
  const r = CONTENTS_HEADER_ROW + 1;
  assert.equal(val(3, r), first.description);
  assert.equal(val(9, r), 45);
  assert.equal(val(3, r + 1), null, "only the one approved line is exported");
  assert.equal(val(1, 7), CONTENTS_NOTE);
  const links = handle("GET", "/api/export.product-links.csv", "", { cookie });
  assert.equal(links.status, 200, String(links.body));
  assert.match(String(links.body), /Sample floor lamp \(MOCK\)/);
  assert.match(String(links.body), /\$45\.00/);
});

test("ReviewState export rows leave price blank until a priced match is entered", () => {
  const r = new ReviewState();
  r.markShown([lamp]);
  r.decide(lamp, "approve");
  const rows = r.exportRows([lamp], []);
  const first = readBack(buildContentsImportWorkbook(claimFromFixture(fictionalClaim), rows));
  assert.equal(first.val(9, CONTENTS_HEADER_ROW + 1), null);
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
  const second = readBack(buildContentsImportWorkbook(claimFromFixture(fictionalClaim), r.exportRows([lamp], [])));
  assert.equal(second.val(9, CONTENTS_HEADER_ROW + 1), 89);
  assert.equal(second.val(10, CONTENTS_HEADER_ROW + 1), 178);
});

test("the companion Product Links report carries prices and links in its own file", () => {
  const items = [{ ...priced, product_store: "Example Home Goods (MOCK)" }];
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
  for (const re of VENDOR_FRAGMENTS) assert.doesNotMatch(String(wb.Sheets["Product Links"]["A2"]?.v ?? ""), re);
});

test("B6: the reconstructed vendor template files are gone and no tracked source carries vendor template content", () => {
  const root = new URL("../", import.meta.url);
  const walk = (dir: URL): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) => d.isDirectory() ? walk(new URL(`${d.name}/`, dir)) : [d.name]);
  const dataFiles = walk(new URL("data/", root));
  assert.ok(dataFiles.length > 10, "data/ was listed");
  assert.deepEqual(dataFiles.filter((f) => /xact|import-template|headings\.json/i.test(f)), []);
  assert.equal(existsSync(new URL("data/fixtures/contents-sample.xlsx", root)), true);
  const src = readFileSync(new URL("server/contents-import.ts", root), "utf8");
  for (const re of VENDOR_FRAGMENTS) assert.doesNotMatch(src, re, `server/contents-import.ts matches ${re}`);
  assert.doesNotMatch(src, /"Patio",\s*"Patio"/);
  assert.doesNotMatch(src, /"AB", "AK", "AL"/);
  assert.doesNotMatch(src, /setFormula|ROUND\(|SUM\(/);
});
