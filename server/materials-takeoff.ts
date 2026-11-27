// Room-scan materials takeoff, shaped like Lovable's room scan: contents, condition,
// and materials_needed (boxes, wrap, picture boxes, wardrobe boxes, dish packs, tools,
// labor or vendor). A person must approve every room before the estimate is used.
import { bannedSampleName } from "./assignment-intake.ts";

export const MATERIAL_KEYS = ["boxes", "wrap", "picture_boxes", "wardrobe_boxes", "dish_packs"] as const;
export type MaterialKey = (typeof MATERIAL_KEYS)[number];
export type MaterialCounts = Record<MaterialKey, number>;

export type RoomTakeoffStatus = "draft" | "approved" | "edited";

export interface MaterialsNeeded extends MaterialCounts {
  tools: string[];
  labor_or_vendor: string;
}

export interface RoomTakeoff {
  room: string;
  contents: string;
  condition: string;
  materials_needed: MaterialsNeeded;
  status: RoomTakeoffStatus;
  /** @deprecated alias of contents, kept so older fixtures still type-check during the cutover */
  contents_summary: string;
  materials: MaterialCounts;
  condition_notes: string;
}

export interface MaterialsTakeoff {
  rooms: RoomTakeoff[];
  totals: MaterialCounts;
}

export function emptyCounts(): MaterialCounts {
  return { boxes: 0, wrap: 0, picture_boxes: 0, wardrobe_boxes: 0, dish_packs: 0 };
}

export function addCounts(a: MaterialCounts, b: MaterialCounts): MaterialCounts {
  const out = emptyCounts();
  for (const k of MATERIAL_KEYS) out[k] = a[k] + b[k];
  return out;
}

export function sumMaterials(rooms: RoomTakeoff[]): MaterialCounts {
  return rooms.reduce((acc, r) => addCounts(acc, r.materials_needed), emptyCounts());
}

export function emptyNeeded(): MaterialsNeeded {
  return { ...emptyCounts(), tools: [], labor_or_vendor: "" };
}

export function parseMaterialsNeeded(input: unknown): { ok: true; needed: MaterialsNeeded } | { ok: false; errors: string[] } {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, errors: ["materials_needed must be an object"] };
  }
  const raw = input as Record<string, unknown>;
  const counts = parseCounts({
    boxes: raw.boxes,
    wrap: raw.wrap,
    picture_boxes: raw.picture_boxes,
    wardrobe_boxes: raw.wardrobe_boxes,
    dish_packs: raw.dish_packs,
  });
  const errors: string[] = counts.ok ? [] : [...counts.errors];
  const toolsRaw = raw.tools;
  if (toolsRaw !== undefined && (!Array.isArray(toolsRaw) || toolsRaw.some((t) => typeof t !== "string"))) {
    errors.push("tools must be an array of strings");
  }
  const labor = raw.labor_or_vendor;
  if (labor !== undefined && typeof labor !== "string") errors.push("labor_or_vendor must be a string");
  const allowed = new Set([...MATERIAL_KEYS, "tools", "labor_or_vendor"]);
  for (const k of Object.keys(raw)) {
    if (!allowed.has(k)) errors.push(`unknown materials_needed field: ${k}`);
  }
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    needed: {
      ...(counts.ok ? counts.counts : emptyCounts()),
      tools: Array.isArray(toolsRaw) ? toolsRaw.map((t) => String(t).trim()).filter(Boolean) : [],
      labor_or_vendor: typeof labor === "string" ? labor.trim() : "",
    },
  };
}

export function parseCounts(input: unknown): { ok: true; counts: MaterialCounts } | { ok: false; errors: string[] } {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, errors: ["materials must be an object"] };
  }
  const raw = input as Record<string, unknown>;
  const errors: string[] = [];
  const counts = emptyCounts();
  for (const k of MATERIAL_KEYS) {
    const v = raw[k];
    if (!Number.isInteger(v) || (v as number) < 0) errors.push(`${k} must be an integer >= 0`);
    else counts[k] = v as number;
  }
  for (const k of Object.keys(raw)) {
    if (!MATERIAL_KEYS.includes(k as MaterialKey)) errors.push(`unknown material type: ${k}`);
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, counts };
}

export function validateMaterialsTakeoff(
  rooms: unknown,
  roomsInScope: string[],
): { ok: true; takeoff: MaterialsTakeoff } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!Array.isArray(rooms)) return { ok: false, errors: ["materials rooms must be an array"] };
  if (!Array.isArray(roomsInScope) || roomsInScope.length === 0) {
    return { ok: false, errors: ["rooms in scope are required"] };
  }
  const seen = new Set<string>();
  const out: RoomTakeoff[] = [];
  for (const [i, row] of rooms.entries()) {
    const label = `room[${i}]`;
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      errors.push(`${label} must be an object`);
      continue;
    }
    const r = row as Record<string, unknown>;
    const room = typeof r.room === "string" ? r.room.trim() : "";
    if (!room) errors.push(`${label} is missing a room name`);
    else if (seen.has(room)) errors.push(`duplicate room: ${room}`);
    else if (!roomsInScope.includes(room)) errors.push(`room not in scope: ${room}`);
    else seen.add(room);
    const contents = typeof r.contents === "string" && r.contents.trim()
      ? r.contents.trim()
      : typeof r.contents_summary === "string" ? r.contents_summary.trim() : "";
    const condition = typeof r.condition === "string"
      ? r.condition
      : typeof r.condition_notes === "string" ? r.condition_notes : "";
    if (!contents) errors.push(`${label} needs contents`);
    if (typeof condition !== "string") errors.push(`${label} needs condition`);
    if (bannedSampleName(contents) || bannedSampleName(condition) || bannedSampleName(room)) {
      errors.push(`${label} is not a fictional sample (banned name)`);
    }
    const status = r.status;
    if (status !== "draft" && status !== "approved" && status !== "edited") {
      errors.push(`${label} status must be draft, approved, or edited`);
    }
    const neededIn = r.materials_needed ?? r.materials;
    const parsed = parseMaterialsNeeded(neededIn);
    if (!parsed.ok) errors.push(...parsed.errors.map((e) => `${label}: ${e}`));
    if (room && parsed.ok && contents && typeof condition === "string" && (status === "draft" || status === "approved" || status === "edited")) {
      const counts = { boxes: parsed.needed.boxes, wrap: parsed.needed.wrap, picture_boxes: parsed.needed.picture_boxes, wardrobe_boxes: parsed.needed.wardrobe_boxes, dish_packs: parsed.needed.dish_packs };
      out.push({
        room,
        contents,
        condition,
        materials_needed: parsed.needed,
        status,
        contents_summary: contents,
        materials: counts,
        condition_notes: condition,
      });
    }
  }
  for (const name of roomsInScope) {
    if (!seen.has(name)) errors.push(`missing materials takeoff for in-scope room: ${name}`);
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, takeoff: { rooms: out, totals: sumMaterials(out) } };
}

/** Every room must be approved (or edited after a person changed a count) before the estimate is used. */
export function materialsReadyForEstimate(takeoff: MaterialsTakeoff): boolean {
  return takeoff.rooms.length > 0 && takeoff.rooms.every((r) => r.status === "approved" || r.status === "edited");
}

export const roomScanSchema = {
  name: "room_scan_materials",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["rooms"],
    properties: {
      rooms: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["room", "contents", "condition", "materials_needed"],
          properties: {
            room: { type: "string" },
            contents: { type: "string" },
            condition: { type: "string" },
            materials_needed: {
              type: "object",
              additionalProperties: false,
              required: ["boxes", "wrap", "picture_boxes", "wardrobe_boxes", "dish_packs", "tools", "labor_or_vendor"],
              properties: {
                boxes: { type: "integer", minimum: 0 },
                wrap: { type: "integer", minimum: 0 },
                picture_boxes: { type: "integer", minimum: 0 },
                wardrobe_boxes: { type: "integer", minimum: 0 },
                dish_packs: { type: "integer", minimum: 0 },
                tools: { type: "array", items: { type: "string" } },
                labor_or_vendor: { type: "string" },
              },
            },
          },
        },
      },
    },
  },
} as const;
