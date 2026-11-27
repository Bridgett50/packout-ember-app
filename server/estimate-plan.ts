// Supplies, trucks, and storage estimate plan from an approved materials takeoff.
// Plan only: not a live vendor order, reservation, or dispatch.
import { bannedSampleName } from "./assignment-intake.ts";
import { MATERIAL_KEYS, type MaterialCounts, type MaterialsTakeoff } from "./materials-takeoff.ts";

export interface TruckEstimate {
  id: string;
  type: string;
  purpose: string;
  estimate_note: string;
}

export interface StorageEstimate {
  id: string;
  name: string;
  aisle: string;
  pallet_positions: number;
  estimate_note: string;
}

export interface EstimatePlan {
  label: string;
  source: string;
  vendor_order: false;
  supplies: MaterialCounts & { tools: string[] };
  trucks: TruckEstimate[];
  storage: StorageEstimate[];
}

export function estimatePlanFromTakeoff(takeoff: MaterialsTakeoff, tools: string[]): EstimatePlan {
  const cartonTotal =
    takeoff.totals.boxes +
    takeoff.totals.picture_boxes +
    takeoff.totals.wardrobe_boxes +
    takeoff.totals.dish_packs;
  const trucks: TruckEstimate[] = [
    {
      id: "MOCK-TRUCK-001",
      type: "26-foot box truck (MOCK)",
      purpose: "Packout load from the loss site to storage",
      estimate_note: `Estimate only: one truck for about ${cartonTotal} cartons plus wrap and pad-wrapped furniture. Not a reserved or dispatched vehicle.`,
    },
  ];
  if (cartonTotal > 20) {
    trucks.push({
      id: "MOCK-TRUCK-002",
      type: "16-foot box truck (MOCK)",
      purpose: "Overflow / pack-back return",
      estimate_note: "Estimate only. A second truck is sketched because carton counts are high. Not a vendor order.",
    });
  }
  const pallets = Math.max(1, Math.ceil(cartonTotal / 8));
  const storage: StorageEstimate[] = [
    {
      id: "MOCK-STOR-001",
      name: "Vault aisle B (MOCK)",
      aisle: "B",
      pallet_positions: pallets,
      estimate_note: `Estimate only: about ${pallets} pallet position(s) for the approved carton counts. Not a reserved vault.`,
    },
  ];
  return {
    label: "Estimate plan only. Not a live vendor order, reservation, or dispatch.",
    source: "Approved room-scan materials_needed totals.",
    vendor_order: false,
    supplies: { ...takeoff.totals, tools: [...new Set(tools.map((t) => t.trim()).filter(Boolean))] },
    trucks,
    storage,
  };
}

export function validateEstimatePlan(
  input: unknown,
  totals: MaterialCounts,
): { ok: true; plan: EstimatePlan } | { ok: false; errors: string[] } {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, errors: ["estimate plan must be an object"] };
  }
  const r = input as Record<string, unknown>;
  const errors: string[] = [];
  if (r.vendor_order !== false) errors.push("estimate plan must set vendor_order to false");
  const label = typeof r.label === "string" ? r.label : "";
  if (!/not a live vendor order/i.test(label)) errors.push("estimate plan label must say it is not a live vendor order");
  const supplies = r.supplies as Record<string, unknown> | undefined;
  if (!supplies || typeof supplies !== "object") errors.push("estimate plan needs supplies");
  else {
    for (const k of MATERIAL_KEYS) {
      if (supplies[k] !== totals[k]) errors.push(`supplies.${k} must match the approved takeoff total`);
    }
    if (!Array.isArray(supplies.tools) || supplies.tools.some((t) => typeof t !== "string")) {
      errors.push("supplies.tools must be an array of strings");
    }
  }
  if (!Array.isArray(r.trucks) || r.trucks.length < 1) errors.push("estimate plan needs at least one truck estimate");
  if (!Array.isArray(r.storage) || r.storage.length < 1) errors.push("estimate plan needs at least one storage estimate");
  const blob = JSON.stringify(r);
  if (bannedSampleName(blob)) errors.push("estimate plan is not a fictional sample (banned name)");
  for (const t of Array.isArray(r.trucks) ? r.trucks : []) {
    if (!t || typeof t !== "object") continue;
    const id = String((t as { id?: string }).id ?? "");
    if (!/^MOCK-TRUCK-/.test(id)) errors.push(`truck ${id || "row"} needs a MOCK-TRUCK- id`);
  }
  for (const s of Array.isArray(r.storage) ? r.storage : []) {
    if (!s || typeof s !== "object") continue;
    const id = String((s as { id?: string }).id ?? "");
    if (!/^MOCK-STOR-/.test(id)) errors.push(`storage ${id || "row"} needs a MOCK-STOR- id`);
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, plan: r as unknown as EstimatePlan };
}
