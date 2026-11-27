// Official XactContents Excel import workbook (Import Template v4.2).
// Sheet names, header order, admin labels, formulas, hidden row 1,
// hidden PrefilledInformation sheet, number formats, and data validation
// follow a public v4.2 copy whose column headings and SHA-256 are saved in
// data/official-xactcontents-v42-headings.json. The source file was
// downloaded from claimsdepartment.com, not from Xactware, and is kept outside
// this repository.
// This module does not generate an ESX file. No network, no paid APIs.
// Official sources:
// https://xactware.helpdocs.io/l/enUS/article/u0jq8Ege4f-how-to-download-the-excel-inventory-template
// https://xactware.helpdocs.io/l/enUS/article/yehoWSxpNA-import-template
// We ship .xlsx. If a live import in installed Xactimate rejects .xlsx, fall back
// to the official .xls template and paste the Inventory values into it.
// Template VBA is not copied. A live import has not been run here.
import { approvedProductExport, type ProductMatch } from "./product-match.ts";
import {
  buildXlsx,
  cellRef,
  newSheet,
  setCell,
  setFormula,
  type SheetSpec,
} from "./xlsx.ts";

export const TEMPLATE_VERSION = "Template Version: 4.2";
export const TEMPLATE_SHEET_NAME = "Inventory";
export const PREFILLED_SHEET_NAME = "PrefilledInformation";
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

export const OFFICIAL_TEMPLATE_HEADINGS_PATH = "data/official-xactcontents-v42-headings.json";
export const OFFICIAL_TEMPLATE_SHA256 = "629a11cdf62ff69bd94aba0d96ffbccb52bd30767b9a5ca594d7fa0dca1b5d29";
/** Optional local copy of the claimsdepartment.com v4.2 file, kept outside the repo. */
export const OFFICIAL_TEMPLATE_PATH = (process.env.OFFICIAL_TEMPLATE_PATH ?? "").trim();
export const TEMPLATE_DATA_ROWS = 5000;
export const TEMPLATE_FIRST_DATA_ROW = 9;
export const TOTAL_COST_FORMULA = (row: number) => `IF(G${row}*K${row}>0,ROUND(G${row}*K${row},2),"")`;
export const TOTAL_SUM_FORMULA = `SUM(L${TEMPLATE_FIRST_DATA_ROW}:L${TEMPLATE_FIRST_DATA_ROW + TEMPLATE_DATA_ROWS - 1})`;

// Short adjuster-facing note for D4. Product links belong in the companion report, not on Inventory.
export const IMPORTANT_INFORMATION_NOTE =
  "Replacement product links, prices, stores, and dates are listed in the PackOut Product Links report.";

// Official PrefilledInformation lists, copied from the public v4.2 template (states/rooms only; column B fraud language is empty in that copy).
export const TEMPLATE_STATES_PROVS = [
  "AB", "AK", "AL", "AR", "AS", "AZ", "BC", "CA", "CO", "CT", "DC", "DE", "FL", "FM",
  "GA", "GU", "HI", "IA", "ID", "IL", "IN", "KS", "KY", "LA", "MA", "MB", "MD", "ME",
  "MH", "MI", "MN", "MO", "MP", "MS", "MT", "NB", "NC", "ND", "NE", "NH", "NJ", "NL",
  "NM", "NS", "NT", "NU", "NV", "NY", "OH", "OK", "ON", "OR", "PA", "PE", "PR", "PW",
  "QC", "RI", "SC", "SD", "SK", "TN", "TX", "UT", "VA", "VI", "VT", "WA", "WI", "WV",
  "WY", "YT",
] as const;

export const TEMPLATE_ROOMS = [
  "Apartment", "Attic", "Auto", "Basement", "Bathroom", "Bedroom", "Closet", "Dining",
  "Entry", "Exterior", "Family", "Foyer", "Game", "Garage", "Hall", "Kitchen", "Laundry",
  "Living", "Master Bath", "Master Bedroom", "Mud", "Nursery", "Office", "Pantry", "Patio",
  "Patio", "Play", "Pool", "Porch", "Shop", "Storage", "Theater", "Utility", "Workout",
] as const;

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

function importantInformation(claim: ContentsImportClaim): string {
  const note = (claim.important_information ?? "").trim();
  if (note) return note;
  return IMPORTANT_INFORMATION_NOTE;
}

function buildPrefilledSheet(): SheetSpec {
  const sheet = newSheet(PREFILLED_SHEET_NAME);
  sheet.hidden = true;
  setCell(sheet, 1, 1, "States/Provs");
  setCell(sheet, 2, 1, "Fraud Language");
  TEMPLATE_STATES_PROVS.forEach((code, i) => setCell(sheet, 1, 2 + i, code));
  setCell(sheet, 1, 80, "Room Names");
  TEMPLATE_ROOMS.forEach((name, i) => setCell(sheet, 1, 81 + i, name));
  return sheet;
}

export function buildContentsImportSheet(claim: ContentsImportClaim, items: ContentsImportItem[]): SheetSpec {
  const sheet = newSheet(TEMPLATE_SHEET_NAME);
  sheet.colWidths = [6.12, 9.99, 11.72, 9.59, 46.39, 27.13, 7.86, 8.25, 8.25, 9.99, 14.13, 16.99];
  sheet.colFormats = ["itemNum", "general", "general", "text", "general", "general", "int", "ageYears", "ageMonths", "condition", "money", "money"];
  sheet.rowHeights = { 4: 30, 5: 30, 6: 30 };
  sheet.merges = ["E2:F2", "I2:K2", "E3:F3", "I3:K3", "D4:L6", "A7:H7", "K7:L7"];
  sheet.hiddenRows = [1];
  sheet.hiddenColStart = 13;
  sheet.hiddenColEnd = 16384;
  const lastData = TEMPLATE_FIRST_DATA_ROW + TEMPLATE_DATA_ROWS - 1;
  sheet.validations = [
    {
      type: "whole",
      operator: "between",
      sqref: `G${TEMPLATE_FIRST_DATA_ROW}:G${lastData}`,
      formula1: "1",
      formula2: "99999999",
      allowBlank: true,
      showErrorMessage: true,
      errorStyle: "stop",
      errorTitle: "Invalid Data",
      error: "The data entered is invalid. Please enter a whole number for the quantity lost.",
    },
    {
      type: "decimal",
      operator: "between",
      sqref: `H${TEMPLATE_FIRST_DATA_ROW}:I${lastData}`,
      formula1: "0",
      formula2: "200",
      allowBlank: true,
      showErrorMessage: true,
      errorStyle: "stop",
      errorTitle: "Invalid Data",
      error: "The data entered is invalid. Enter a numeric value representing the age of the item.",
    },
    {
      type: "list",
      sqref: `B${TEMPLATE_FIRST_DATA_ROW}:B${lastData}`,
      formula1: "ROOMS",
      allowBlank: true,
      showErrorMessage: false,
    },
    {
      type: "decimal",
      operator: "greaterThanOrEqual",
      sqref: `K${TEMPLATE_FIRST_DATA_ROW}:K${lastData}`,
      formula1: "0",
      allowBlank: true,
      showErrorMessage: true,
      errorStyle: "stop",
    },
    {
      type: "list",
      sqref: "L3",
      formula1: "STATESPROVS",
      allowBlank: true,
      showErrorMessage: false,
    },
    {
      type: "list",
      sqref: `J${TEMPLATE_FIRST_DATA_ROW}:J${lastData}`,
      formula1: "$B$1:$E$1",
      allowBlank: true,
      showErrorMessage: true,
      errorStyle: "stop",
    },
  ];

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
  setCell(sheet, 4, 4, importantInformation(claim));
  setCell(sheet, 1, 7, "Total Estimated Replacement Cost = ");

  const rows = items.map((item, i) => {
    const line = i + 1;
    const exported = productFieldsFor(item);
    const qty = Number.isFinite(Number(item.qty)) && Number(item.qty) > 0 ? Math.floor(Number(item.qty)) : 1;
    const unit = parseMoney(exported.product_price);
    const lineTotal = unit == null ? null : Math.round(unit * qty * 100) / 100;
    return {
      line,
      room: item.room ?? "",
      brand: item.brand ?? "",
      model: exported.product_model || item.model || "",
      description: item.description ?? "",
      qty,
      condition: mapCondition(item.condition_observed),
      unitPrice: unit,
      lineTotal,
    };
  });

  const pricedTotal = rows.reduce((sum, row) => sum + (row.lineTotal ?? 0), 0);
  setFormula(sheet, 11, 7, TOTAL_SUM_FORMULA, { cached: pricedTotal, numFmt: "money" });

  TEMPLATE_HEADERS.forEach((header, i) => setCell(sheet, i + 1, 8, header));

  for (let n = 1; n <= TEMPLATE_DATA_ROWS; n++) {
    const r = 8 + n;
    setCell(sheet, 1, r, { v: n, numFmt: "itemNum" });
    const cached = n <= rows.length ? rows[n - 1].lineTotal : null;
    setFormula(sheet, 12, r, TOTAL_COST_FORMULA(r), {
      cached: cached == null ? "" : cached,
      numFmt: "money",
    });
  }

  for (const row of rows) {
    const r = 8 + row.line;
    setCell(sheet, 2, r, row.room);
    setCell(sheet, 3, r, row.brand);
    if (row.model) setCell(sheet, 4, r, { v: row.model, numFmt: "text" });
    setCell(sheet, 5, r, row.description);
    setCell(sheet, 7, r, { v: row.qty, numFmt: "int" });
    if (row.condition) setCell(sheet, 10, r, row.condition);
    if (row.unitPrice != null) setCell(sheet, 11, r, { v: row.unitPrice, numFmt: "money" });
  }
  return sheet;
}

export function buildContentsImportWorkbook(claim: ContentsImportClaim, items: ContentsImportItem[]): Buffer {
  return buildXlsx(
    [buildContentsImportSheet(claim, items), buildPrefilledSheet()],
    [
      { name: "FRAUD", refers: "PrefilledInformation!$A$2:$B$73" },
      { name: "ROOMS", refers: "PrefilledInformation!$A$81:$A$114" },
      { name: "STATESPROVS", refers: "PrefilledInformation!$A$2:$A$73" },
    ],
  );
}

export function headerRowFromSheet(sheet: SheetSpec): string[] {
  return TEMPLATE_HEADERS.map((_, i) => String(sheet.cells.get(cellRef(i + 1, 8))?.v ?? ""));
}
