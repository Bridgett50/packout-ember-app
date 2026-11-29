// B5: every CSV download neutralizes cells that a spreadsheet could run as a formula. Fictional data only. No live calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { toCsv, type ExportItem } from "../server/export.ts";
import { productLinksToCsv } from "../server/product-links.ts";
import { csvCell } from "../web/src/launch/logic/csv.ts";
import { nfipCsv } from "../web/src/launch/logic/packages.ts";

const base: ExportItem = {
  id: "item-001", room: "Living room", description: "=1+1", category: "Lamp", brand: "+SUM(A1)", model: "@cmd",
  serial_number: "-2+3", condition_observed: "\tTabbed", status: "approved",
};

test("csvCell prefixes =, +, -, @, tab, and carriage return with an apostrophe, and quotes commas, quotes, and line breaks", () => {
  assert.equal(csvCell("=1+1"), "'=1+1");
  assert.equal(csvCell("+1"), "'+1");
  assert.equal(csvCell("-1"), "'-1");
  assert.equal(csvCell("@SUM(A1)"), "'@SUM(A1)");
  assert.equal(csvCell("\tx"), "'\tx");
  assert.equal(csvCell("\rx"), "'\rx");
  assert.equal(csvCell("plain lamp"), "plain lamp");
  assert.equal(csvCell("a,b"), '"a,b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell('=HYPERLINK("http://x.example","a,b")'), `"'=HYPERLINK(""http://x.example"",""a,b"")"`);
  assert.equal(csvCell(null), "");
  assert.equal(csvCell(undefined), "");
  assert.equal(csvCell(12), "12");
});

test("the inventory CSV (toCsv) never starts a cell with a formula character", () => {
  const csv = toCsv([base]);
  const row = csv.split("\n")[1];
  assert.match(row, /,'=1\+1,/);
  assert.match(row, /,'\+SUM\(A1\),/);
  assert.match(row, /,'@cmd,/);
  assert.match(row, /,'-2\+3,/);
  assert.match(row, /,'\tTabbed,/);
  for (const cell of row.split(",")) assert.doesNotMatch(cell, /^[=+\-@\t]/, cell);
});

test("the product-links CSV never starts a cell with a formula character", () => {
  const csv = productLinksToCsv([{
    id: "item-001", room: "=cmd|' /C calc'!A0", description: "=1+1", qty: 1,
    product_name: "+Acme lamp (MOCK)", product_model: "@L-200", product_link: "https://store.example.com/x",
    product_price: "-$1.00", product_price_source: "Reviewer-entered sample (MOCK)", product_price_date: "2026-11-27", product_store: "=Store (MOCK)",
  }]);
  const row = csv.split("\n")[1];
  assert.match(row, /'=1\+1/);
  assert.match(row, /'\+Acme lamp \(MOCK\)/);
  assert.match(row, /'@L-200/);
  assert.match(row, /'-\$1\.00/);
  assert.match(row, /'=Store \(MOCK\)/);
  assert.match(row, /'=cmd\|/);
  for (const cell of row.split(",")) assert.doesNotMatch(cell.replace(/^"/, ""), /^[=+\-@\t]/, cell);
});

test("NFIP CSV uses the same shared guard", () => {
  const csv = nfipCsv([{ id: "l1", qty: 1, description: "=1+1", acv: "10.00", loss: "10.00", receipt: false } as any], "MOCK-CLM-1");
  assert.match(csv, /'=1\+1/);
});
