// Companion Product Links report. Not part of the official XactContents Inventory sheet.
// Holds auto-accepted product pages, search fallbacks, prices, stores, and dates.
import { buildXlsx, newSheet, setCell } from "./xlsx.ts";
import { productFieldsFor, type ContentsImportItem } from "./contents-import.ts";
import { productMatchLabel } from "./product-match.ts";

export const PRODUCT_LINKS_SHEET_NAME = "Product Links";
export const PRODUCT_LINKS_HEADERS = [
  "Item #",
  "Room",
  "Item Description",
  "Product",
  "Model",
  "Link",
  "Link kind",
  "Price",
  "Store",
  "Source",
  "Date",
  "Match label",
  "Match reason",
] as const;

export interface ProductLinkRow {
  item_number: number;
  room: string;
  description: string;
  product_name: string;
  model: string;
  link: string;
  link_kind: string;
  price: string;
  store: string;
  source: string;
  date: string;
  match_label: string;
  match_reason: string;
}

function linkKindFor(url: string, explicit?: string | null): string {
  if (explicit) return explicit;
  if (!url) return "";
  if (/[?&]tbm=shop\b/.test(url) || /google\.com\/search\?/i.test(url)) return "search";
  return "product_page";
}

export function productLinkRows(items: ContentsImportItem[]): ProductLinkRow[] {
  return items.map((item, i) => {
    const exported = productFieldsFor(item);
    const match = item.product_match;
    return {
      item_number: i + 1,
      room: item.room ?? "",
      description: item.description ?? "",
      product_name: exported.product_name ?? "",
      model: exported.product_model || item.model || "",
      link: exported.product_link ?? "",
      link_kind: linkKindFor(exported.product_link ?? "", match?.link_kind),
      price: exported.product_price ?? "",
      store: exported.product_store ?? "",
      source: exported.product_price_source ?? "",
      date: exported.product_price_date ?? "",
      match_label: match ? productMatchLabel(match) : "",
      match_reason: match?.pick_reason ?? "",
    };
  });
}

export function productLinksToCsv(items: ContentsImportItem[]): string {
  const rows = productLinkRows(items);
  const q = (v: unknown) => {
    const s = v == null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const keys: (keyof ProductLinkRow)[] = [
    "item_number", "room", "description", "product_name", "model", "link",
    "link_kind", "price", "store", "source", "date", "match_label", "match_reason",
  ];
  return [PRODUCT_LINKS_HEADERS.join(","), ...rows.map((row) => keys.map((k) => q(row[k])).join(","))].join("\n") + "\n";
}

export function buildProductLinksWorkbook(items: ContentsImportItem[]): Buffer {
  const sheet = newSheet(PRODUCT_LINKS_SHEET_NAME);
  sheet.colWidths = [10, 18, 42, 28, 14, 42, 16, 12, 28, 32, 14, 28, 42];
  PRODUCT_LINKS_HEADERS.forEach((header, i) => setCell(sheet, i + 1, 1, header));
  setCell(sheet, 1, 2, "PackOut Ember companion report (MOCK). This is not an official XactContents Inventory sheet.");
  productLinkRows(items).forEach((row, i) => {
    const r = i + 3;
    setCell(sheet, 1, r, { v: row.item_number, numFmt: "int" });
    setCell(sheet, 2, r, row.room);
    setCell(sheet, 3, r, row.description);
    setCell(sheet, 4, r, row.product_name);
    setCell(sheet, 5, r, row.model);
    setCell(sheet, 6, r, row.link);
    setCell(sheet, 7, r, row.link_kind);
    setCell(sheet, 8, r, row.price);
    setCell(sheet, 9, r, row.store);
    setCell(sheet, 10, r, row.source);
    setCell(sheet, 11, r, row.date);
    setCell(sheet, 12, r, row.match_label);
    setCell(sheet, 13, r, row.match_reason);
  });
  return buildXlsx([sheet]);
}
