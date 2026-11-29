// Rebuilds the sample export files in data/fixtures/ from one fictional MOCK line. No network, no AI.
// Run: node scripts/make-export-samples.ts
import { writeFileSync } from "node:fs";
import { buildContentsImportWorkbook, claimFromFixture } from "../server/contents-import.ts";
import { buildProductLinksWorkbook, productLinksToCsv } from "../server/product-links.ts";

const claim = claimFromFixture({
  customer: { insured_name: "Jordan Ellery (MOCK)", loss_address: "1428 Maplewood Terrace, Fairhaven, ZZ 00000 (MOCK)" },
  claim: { claim_number: "MOCK-CLM-2026-000417", policy_number: "MOCK-POL-88-1024" },
  adjuster: { name: "Avery Quinlan (MOCK)" },
});
const items = [{ id: "item-001", room: "Living room", description: "White ceramic table lamp with a black metal frame", category: "Lamp", brand: "Acme", model: "L-200", qty: 1 }];
writeFileSync("data/fixtures/contents-sample.xlsx", buildContentsImportWorkbook(claim, items));
writeFileSync("data/fixtures/product-links-sample.xlsx", buildProductLinksWorkbook(items));
writeFileSync("data/fixtures/product-links-sample.csv", productLinksToCsv(items));
console.log("wrote data/fixtures/contents-sample.xlsx, product-links-sample.xlsx, product-links-sample.csv (MOCK)");
