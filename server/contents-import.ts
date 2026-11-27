// Official XactContents Excel import workbook (Import Template v4.2 Inventory sheet).
// Column names, order, admin labels, condition tokens, and layout follow the public
// template as documented in ClaimVision's contents export and the official Xactware
// help pages. This module does not generate an ESX file. No network, no paid APIs.
// Official sources:
// https://xactware.helpdocs.io/l/enUS/article/u0jq8Ege4f-how-to-download-the-excel-inventory-template
// https://xactware.helpdocs.io/l/enUS/article/yehoWSxpNA-import-template
// Hidden columns after Total Cost, the PrefilledInformation sheet, and template VBA
// are not copied (same choice as ClaimVision). Re-download the official template from
// Xactimate before a production import and confirm the first upload there.
import { approvedProductExport, type ProductMatch } from "./product-match.ts";
import { buildXlsx, cellRef, newSheet, setCell, type SheetSpec } from "./xlsx.ts";

export const TEMPLATE_VERSION = "Template Version: 4.2";
export const TEMPLATE_SHEET_NAME = "Inventory";
export const TEMPLATE_CONDITION_TOKENS = ["Average", "Below Avg.", "Above Avg.", "New"] as const;
export const TEMPLATE_HEADERS = [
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
] as const;

export const OFFICIAL_SOURCES = [
  "https://xactware.helpdocs.io/l/enUS/article/u0jq8Ege4f-how-to-download-the-excel-inventory-template",
  "https://xactware.helpdocs.io/l/enUS/article/yehoWSxpNA-import-template",
];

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
  product_match?: ProductMatch | null;
}

const CONDITION_MAP: Record<string, (typeof TEMPLATE_CONDITION_TOKENS)[number]> = {
  average: "Average",
  avg: "Average",
  "avg.": "Average",
  "below avg": "Below Avg.",
  "below avg.": "Below Avg.",
  "below average": "Below Avg.",
  "above avg": "Above Avg.",
  "above avg.": "Above Avg.",
  "above average": "Above Avg.",
  new: "New",
};

export function mapCondition(observed: string | null | undefined): (typeof TEMPLATE_CONDITION_TOKENS)[number] | "" {
  const key = String(observed ?? "").trim().toLowerCase();
  if (!key) return "";
  if (CONDITION_MAP[key]) return CONDITION_MAP[key];
  return "";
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

function importantInformation(claim: ContentsImportClaim, items: ContentsImportItem[], unpriced: number[]): string {
  const parts: string[] = [];
  if (claim.important_information) parts.push(claim.important_information);
  parts.push(
    "PackOut Ember contents import workbook. Layout follows XactContents Import Template v4.2. " +
      "This file is not an ESX. Import it in Xactimate Desktop: Estimate, XactContents, Import from Excel, after closing the file. " +
      "A live import into Xactimate has not been run in this repository. Official template download: " +
      OFFICIAL_SOURCES[0],
  );
  const links = items
    .map((item, i) => {
      const exported = item.product_link
        ? {
            product_name: item.product_name ?? "",
            product_model: item.product_model ?? "",
            product_link: item.product_link,
            product_price: item.product_price ?? "",
            product_price_source: item.product_price_source ?? "",
            product_price_date: item.product_price_date ?? "",
          }
        : approvedProductExport(item.product_match);
      if (!exported.product_link && !exported.product_price) return null;
      const bits = [
        `#${i + 1}`,
        exported.product_name || item.description || item.id,
        exported.product_link,
        exported.product_price && exported.product_price_source
          ? `${exported.product_price} (${exported.product_price_source}${exported.product_price_date ? ", " + exported.product_price_date : ""})`
          : "",
      ].filter(Boolean);
      return bits.join(" — ");
    })
    .filter(Boolean);
  if (links.length) {
    parts.push("Auto-accepted product matches are not official import columns, so they are listed here: " + links.join("; ") + ".");
  }
  if (unpriced.length) {
    parts.push("Unpriced item(s) exported as 0.00 in Cost to Replace Pre-Tax (each): " + unpriced.join(", ") + ".");
  }
  return parts.join("\n");
}

export function buildContentsImportSheet(claim: ContentsImportClaim, items: ContentsImportItem[]): SheetSpec {
  const sheet = newSheet(TEMPLATE_SHEET_NAME);
  sheet.colWidths = [14, 18, 24, 16, 42, 22, 16, 18, 20, 16, 28, 16];
  sheet.rowHeights = { 4: 30, 5: 30, 6: 30 };
  sheet.merges = ["E2:F2", "I2:K2", "E3:F3", "I3:K3", "D4:L6", "A7:H7", "K7:L7"];

  setCell(sheet, 1, 1, TEMPLATE_VERSION);
  TEMPLATE_CONDITION_TOKENS.forEach((token, i) => setCell(sheet, 2 + i, 1, token));
  setCell(sheet, 1, 2, "Insured:");
  setCell(sheet, 5, 2, claim.insured_name ?? "");
  setCell(sheet, 7, 2, "Claim Number:");
  setCell(sheet, 9, 2, claim.claim_number ?? "");
  setCell(sheet, 12, 2, "State/Prov:");
  setCell(sheet, 1, 3, "Adjuster:");
  setCell(sheet, 5, 3, claim.adjuster_name ?? "");
  setCell(sheet, 7, 3, "Policy Number:");
  setCell(sheet, 9, 3, claim.policy_number ?? "");
  setCell(sheet, 12, 3, claim.state_province ?? "");
  setCell(sheet, 1, 4, "Important Information:");

  const unpriced: number[] = [];
  let total = 0;
  const rows = items.map((item, i) => {
    const line = i + 1;
    const exported = item.product_link
      ? {
          product_name: item.product_name ?? "",
          product_model: item.product_model ?? "",
          product_link: item.product_link,
          product_price: item.product_price ?? "",
          product_price_source: item.product_price_source ?? "",
          product_price_date: item.product_price_date ?? "",
        }
      : approvedProductExport(item.product_match);
    const qty = Number.isFinite(Number(item.qty)) && Number(item.qty) > 0 ? Math.floor(Number(item.qty)) : 1;
    const unit = parseMoney(exported.product_price);
    if (unit == null) unpriced.push(line);
    const unitPrice = unit ?? 0;
    const lineTotal = Math.round(unitPrice * qty * 100) / 100;
    total += lineTotal;
    return {
      line,
      room: item.room ?? "",
      brand: item.brand ?? "",
      model: exported.product_model || item.model || "",
      description: item.description ?? "",
      qty,
      condition: mapCondition(item.condition_observed),
      unitPrice,
      lineTotal,
    };
  });

  setCell(sheet, 4, 4, importantInformation(claim, items, unpriced));
  setCell(sheet, 1, 7, "Total Estimated Replacement Cost = ");
  setCell(sheet, 11, 7, { v: total, numFmt: "money" });

  TEMPLATE_HEADERS.forEach((header, i) => setCell(sheet, i + 1, 8, header));

  for (const row of rows) {
    const r = 8 + row.line;
    setCell(sheet, 1, r, { v: row.line, numFmt: "int" });
    setCell(sheet, 2, r, row.room);
    setCell(sheet, 3, r, row.brand);
    setCell(sheet, 4, r, row.model);
    setCell(sheet, 5, r, row.description);
    setCell(sheet, 7, r, { v: row.qty, numFmt: "int" });
    if (row.condition) setCell(sheet, 10, r, row.condition);
    setCell(sheet, 11, r, { v: row.unitPrice, numFmt: "money" });
    setCell(sheet, 12, r, { v: row.lineTotal, numFmt: "money" });
  }
  return sheet;
}

export function buildContentsImportWorkbook(claim: ContentsImportClaim, items: ContentsImportItem[]): Buffer {
  return buildXlsx([buildContentsImportSheet(claim, items)]);
}

export function headerRowFromSheet(sheet: SheetSpec): string[] {
  return TEMPLATE_HEADERS.map((_, i) => String(sheet.cells.get(cellRef(i + 1, 8))?.v ?? ""));
}
