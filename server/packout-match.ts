// Packout-day check: compare later stills to inspection stills and record
// moved or newly_damaged flags. A person still accepts or rejects each flag.
// Original inspection photos must be shown beside the later stills.
import { bannedSampleName } from "./assignment-intake.ts";

export const MATCH_FLAGS = ["moved", "newly_damaged", "matches_inspection", "needs_closer_look", "different_room_check_pairing"] as const;
export type MatchFlag = (typeof MATCH_FLAGS)[number];

export const MATCH_FLAG_LABEL: Record<MatchFlag, string> = {
  moved: "moved",
  newly_damaged: "newly damaged",
  matches_inspection: "matches inspection",
  needs_closer_look: "needs closer look",
  different_room_check_pairing: "different room, check the pairing",
};

export interface PackoutDayFlag {
  id: string;
  room: string;
  flag: MatchFlag;
  summary: string;
  reason: string;
  inspection_photo: string;
  packout_photo: string;
  status: "draft" | "accepted" | "rejected";
  ember_result?: boolean;
  ember_response_id?: string;
  ember_measured_usd?: number;
}

export function validatePackoutDayFlags(
  flags: unknown,
  roomsInScope: string[],
): { ok: true; flags: PackoutDayFlag[] } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!Array.isArray(flags)) return { ok: false, errors: ["packout-day flags must be an array"] };
  const out: PackoutDayFlag[] = [];
  const seen = new Set<string>();
  for (const [i, row] of flags.entries()) {
    const label = `flag[${i}]`;
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      errors.push(`${label} must be an object`);
      continue;
    }
    const r = row as Record<string, unknown>;
    const id = typeof r.id === "string" ? r.id.trim() : "";
    const room = typeof r.room === "string" ? r.room.trim() : "";
    const flag = r.flag as MatchFlag;
    const summary = typeof r.summary === "string" ? r.summary.trim() : "";
    const reason = typeof r.reason === "string" ? r.reason.trim() : "";
    const inspection_photo = typeof r.inspection_photo === "string" ? r.inspection_photo : "";
    const packout_photo = typeof r.packout_photo === "string" ? r.packout_photo : "";
    const status = r.status as PackoutDayFlag["status"];
    if (!id || seen.has(id)) errors.push(`${label} needs a unique id`);
    else seen.add(id);
    if (!room || !roomsInScope.includes(room)) errors.push(`${label} room is missing or not in scope`);
    if (!MATCH_FLAGS.includes(flag)) errors.push(`${label} flag is unknown`);
    if (!summary || !reason) errors.push(`${label} needs a summary and reason`);
    if (!inspection_photo.startsWith("photos/") || !packout_photo.startsWith("photos/")) {
      errors.push(`${label} must cite licensed inspection and packout-day photos`);
    }
    if (inspection_photo === packout_photo) errors.push(`${label} inspection and packout-day photos must be different stills`);
    if (status !== "draft" && status !== "accepted" && status !== "rejected") errors.push(`${label} status is invalid`);
    if (bannedSampleName(`${room} ${summary} ${reason}`)) errors.push(`${label} is not a fictional sample (banned name)`);
    if (id && room && MATCH_FLAGS.includes(flag) && summary && reason && inspection_photo.startsWith("photos/") && packout_photo.startsWith("photos/") && inspection_photo !== packout_photo && (status === "draft" || status === "accepted" || status === "rejected")) {
      const row: PackoutDayFlag = { id, room, flag, summary, reason, inspection_photo, packout_photo, status };
      if (r.ember_result === true) row.ember_result = true;
      if (typeof r.ember_response_id === "string" && r.ember_response_id.trim()) row.ember_response_id = r.ember_response_id.trim();
      if (typeof r.ember_measured_usd === "number" && Number.isFinite(r.ember_measured_usd)) row.ember_measured_usd = r.ember_measured_usd;
      out.push(row);
    }
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, flags: out };
}

// packoutDaySchema includes different_room_check_pairing. The recorded
// packout-day call resp_6b09eba17407046286cf437f (data/gate2-run/lovable-flow-results.json)
// was answered under the earlier four-flag schema (moved, newly_damaged,
// matches_inspection, needs_closer_look) and does not include that flag.
// Any later packout-day call uses this current schema and is not a replay of that recorded call.
export const packoutDaySchema = {
  name: "packout_day_flags",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["flags"],
    properties: {
      flags: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["pair_index", "room", "flag", "summary", "reason"],
          properties: {
            pair_index: { type: "integer", minimum: 0 },
            room: { type: "string" },
            flag: { type: "string", enum: ["moved", "newly_damaged", "matches_inspection", "needs_closer_look", "different_room_check_pairing"] },
            summary: { type: "string" },
            reason: { type: "string" },
          },
        },
      },
    },
  },
} as const;
