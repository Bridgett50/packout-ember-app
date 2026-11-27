// Room materials takeoff: boxes, wrap, picture boxes, wardrobe boxes, and dish packs.
// A person must approve every room before the estimate is used. Counts are integers >= 0.
import { bannedSampleName } from "./assignment-intake.ts";

export const MATERIAL_KEYS = ["boxes", "wrap", "picture_boxes", "wardrobe_boxes", "dish_packs"] as const;
export type MaterialKey = (typeof MATERIAL_KEYS)[number];
export type MaterialCounts = Record<MaterialKey, number>;

export type RoomTakeoffStatus = "draft" | "approved" | "edited";

export interface RoomTakeoff {
  room: string;
  contents_summary: string;
  materials: MaterialCounts;
  condition_notes: string;
  status: RoomTakeoffStatus;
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
  return rooms.reduce((acc, r) => addCounts(acc, r.materials), emptyCounts());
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
    if (typeof r.contents_summary !== "string" || !r.contents_summary.trim()) {
      errors.push(`${label} needs a contents summary`);
    }
    if (typeof r.condition_notes !== "string") errors.push(`${label} needs condition notes`);
    if (bannedSampleName(String(r.contents_summary || "")) || bannedSampleName(String(r.condition_notes || "")) || bannedSampleName(room)) {
      errors.push(`${label} is not a fictional sample (banned name)`);
    }
    const status = r.status;
    if (status !== "draft" && status !== "approved" && status !== "edited") {
      errors.push(`${label} status must be draft, approved, or edited`);
    }
    const parsed = parseCounts(r.materials);
    if (!parsed.ok) errors.push(...parsed.errors.map((e) => `${label}: ${e}`));
    if (room && parsed.ok && typeof r.contents_summary === "string" && typeof r.condition_notes === "string" && (status === "draft" || status === "approved" || status === "edited")) {
      out.push({
        room,
        contents_summary: r.contents_summary.trim(),
        materials: parsed.counts,
        condition_notes: r.condition_notes,
        status,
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
