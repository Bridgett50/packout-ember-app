// PackOut contents workbook: approved inventory lines in PackOut's own column names.
// This is a generic spreadsheet, not a copy of any estimating vendor's template: no vendor sheet names,
// hidden sheets, formulas, room lists, or state lists. To bring these lines into an estimating system,
// download that system's own import template from the vendor and paste these values into it.
// Line totals are plain numbers computed here (unit price x quantity), not spreadsheet formulas.
// This module does not generate an ESX file. No network, no paid APIs. A live import has not been run here.
import { approvedProductExport, type ProductMatch } from "./product-match.ts";
import { buildXlsx, cellRef, newSheet, setCell, type SheetSpec } from "./xlsx.ts";

export const CONTENTS_SHEET_NAME = "PackOut Contents";
export const CONTENTS_TITLE = "PackOut Ember contents inventory (approved lines only)";
export const CONTENTS_HEADER_ROW = 9;
export const CONTENTS_HEADERS = [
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
] as const;
export const CONTENTS_CLAIM_LABELS = ["Insured", "Claim number", "Policy number", "Adjuster", "State"] as const;
export const CONTENTS_NOTE =
  "Column names are PackOut's own. To import into an estimating system, download that system's own template and paste these values into it. Product links are in the PackOut Product Links report.";

export interface ContentsImportClaim {
  insured_name?: string;
  adjuster_name?: string;
  claim_number?: string;
  policy_number?: string;
  state_province?: string;
  important_information?: string;
}

export interface ContentsImportItem {
  id: string;
  room?: string;
  description?: string;
  category?: string;
  brand?: string | null;
  model?: string | null;
  qty?: number;
  condition_observed?: string;
  product_name?: string;
  product_model?: string;
  product_link?: string;
  product_price?: string;
  product_price_source?: string;
  product_price_date?: string;
  product_store?: string;
  product_match?: ProductMatch | null;
}

export function parseMoney(text: string | null | undefined): number | null {
  if (text == null) return null;
  const t = String(text).trim();
  if (!t) return null;
  const n = Number(t.replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

export function stateFromAddress(address: string | null | undefined): string {
  const m = String(address ?? "").match(/,\s*([A-Za-z]{2})\s+\d{5}(?:-\d{4})?\b/);
  return m ? m[1].toUpperCase() : "";
}

export function claimFromFixture(claim: any): ContentsImportClaim {
  const c = claim ?? {};
  return {
    insured_name: c.customer?.insured_name ?? "",
    adjuster_name: c.adjuster?.name ?? "",
    claim_number: c.claim?.claim_number ?? "",
    policy_number: c.claim?.policy_number ?? "",
    state_province: stateFromAddress(c.customer?.loss_address),
    important_information: "",
  };
}

export function productFieldsFor(item: ContentsImportItem) {
  if (item.product_link || item.product_name || item.product_price) {
    return {
      product_name: item.product_name ?? "",
      product_model: item.product_model ?? "",
      product_link: item.product_link,
      product_price: item.product_price ?? "",
      product_price_source: item.product_price_source ?? "",
      product_price_date: item.product_price_date ?? "",
      product_store: item.product_store ?? "",
    };
  }
  return approvedProductExport(item.product_match);
}


function rowsFor(items: ContentsImportItem[]) {
  return items.map((item, i) => {
    const exported = productFieldsFor(item);
    const qty = Number.isFinite(Number(item.qty)) && Number(item.qty) > 0 ? Math.floor(Number(item.qty)) : 1;
    const unit = parseMoney(exported.product_price);
    return {
      line: i + 1,
      room: item.room ?? "",
      description: item.description ?? "",
      category: item.category ?? "",
      brand: item.brand ?? "",
      model: exported.product_model || item.model || "",
      qty,
      condition: item.condition_observed ?? "",
      unitPrice: unit,
      lineTotal: unit == null ? null : Math.round(unit * qty * 100) / 100,
      source: unit == null ? "" : exported.product_price_source ?? "",
      date: unit == null ? "" : exported.product_price_date ?? "",
    };
  });
}

export function buildContentsSheet(claim: ContentsImportClaim, items: ContentsImportItem[]): SheetSpec {
  const sheet = newSheet(CONTENTS_SHEET_NAME);
  sheet.colWidths = [6, 16, 46, 18, 16, 14, 9, 30, 16, 14, 34, 12];
  setCell(sheet, 1, 1, CONTENTS_TITLE);
  const values = [claim.insured_name, claim.claim_number, claim.policy_number, claim.adjuster_name, claim.state_province];
  CONTENTS_CLAIM_LABELS.forEach((label, i) => {
    setCell(sheet, 1, 2 + i, label);
    setCell(sheet, 2, 2 + i, values[i] ?? "");
  });
  setCell(sheet, 1, 7, claim.important_information?.trim() || CONTENTS_NOTE);
  CONTENTS_HEADERS.forEach((header, i) => setCell(sheet, i + 1, CONTENTS_HEADER_ROW, header));
  const rows = rowsFor(items);
  for (const row of rows) {
    const r = CONTENTS_HEADER_ROW + row.line;
    setCell(sheet, 1, r, { v: row.line, numFmt: "int" });
    setCell(sheet, 2, r, row.room);
    setCell(sheet, 3, r, row.description);
    setCell(sheet, 4, r, row.category);
    setCell(sheet, 5, r, row.brand);
    if (row.model) setCell(sheet, 6, r, { v: row.model, numFmt: "text" });
    setCell(sheet, 7, r, { v: row.qty, numFmt: "int" });
    if (row.condition) setCell(sheet, 8, r, row.condition);
    if (row.unitPrice != null) setCell(sheet, 9, r, { v: row.unitPrice, numFmt: "money" });
    if (row.lineTotal != null) setCell(sheet, 10, r, { v: row.lineTotal, numFmt: "money" });
    if (row.source) setCell(sheet, 11, r, row.source);
    if (row.date) setCell(sheet, 12, r, row.date);
  }
  const totalRow = CONTENTS_HEADER_ROW + rows.length + 2;
  const priced = rows.filter((r) => r.lineTotal != null);
  setCell(sheet, 9, totalRow, "Total of priced lines");
  setCell(sheet, 10, totalRow, { v: Math.round(priced.reduce((sum, r) => sum + (r.lineTotal ?? 0), 0) * 100) / 100, numFmt: "money" });
  setCell(sheet, 11, totalRow, `${priced.length} of ${rows.length} lines priced; unpriced lines are left blank, not 0.`);
  return sheet;
}

export function buildContentsImportWorkbook(claim: ContentsImportClaim, items: ContentsImportItem[]): Buffer {
  return buildXlsx([buildContentsSheet(claim, items)]);
}

export function headerRowFromSheet(sheet: SheetSpec): string[] {
  return CONTENTS_HEADERS.map((_, i) => String(sheet.cells.get(cellRef(i + 1, CONTENTS_HEADER_ROW))?.v ?? ""));
}
