// Room placards and staging locations for a fictional sample job.
// Placard "photos" in the demo are generated MOCK signs (SVG), not photos of a real house.
// A captured placard stays on record until packout is complete.
import { bannedSampleName } from "./assignment-intake.ts";

export type PlacardStatus = "posted";

export interface RoomPlacard {
  room: string;
  placard_id: string;
  claim_number: string;
  posted_at: string;
  captured_at: string;
  status: PlacardStatus;
  stays_until: "packout_complete";
}

export interface StagingLocation {
  id: string;
  name: string;
  team_id: string;
  team_name: string;
  lead: string;
  members: string[];
  rooms: string[];
}

const ISO_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/;

export function placardRemainsOnRecord(
  placard: Pick<RoomPlacard, "stays_until">,
  job: { status: string; packout_complete?: boolean },
): boolean {
  if (placard.stays_until !== "packout_complete") return true;
  if (job.packout_complete === true) return false;
  if (job.status === "completed" || job.status === "archived") return false;
  return true;
}

export function renderPlacardSvg(p: Pick<RoomPlacard, "room" | "placard_id" | "claim_number" | "posted_at">): string {
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const posted = esc(p.posted_at);
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400" viewBox="0 0 640 400" role="img" aria-label="MOCK room placard for ${esc(p.room)}">
  <rect width="640" height="400" fill="#f7fafc"/>
  <rect x="24" y="24" width="592" height="352" rx="16" fill="#ffffff" stroke="#0e8a9e" stroke-width="8"/>
  <text x="320" y="88" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-size="22" fill="#0a7385" font-weight="700">MOCK ROOM PLACARD</text>
  <text x="320" y="160" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-size="40" fill="#0f172a" font-weight="700">${esc(p.room)}</text>
  <text x="320" y="208" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-size="18" fill="#475569">${esc(p.claim_number)}</text>
  <text x="320" y="248" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-size="16" fill="#64748b">${esc(p.placard_id)} · posted ${posted}</text>
  <text x="320" y="312" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-size="16" fill="#0f172a">Leave posted until packout is complete.</text>
  <text x="320" y="344" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-size="13" fill="#64748b">Fictional sample sign for a software demo. Not a photo of a real house.</text>
</svg>`;
}

export function validatePlacards(
  placards: unknown,
  roomsInScope: string[],
  claimNumber: string,
): { ok: true; placards: RoomPlacard[] } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!Array.isArray(placards)) return { ok: false, errors: ["placards must be an array"] };
  const seenRooms = new Set<string>();
  const seenIds = new Set<string>();
  const out: RoomPlacard[] = [];
  for (const [i, row] of placards.entries()) {
    const label = `placard[${i}]`;
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      errors.push(`${label} must be an object`);
      continue;
    }
    const r = row as Record<string, unknown>;
    const room = typeof r.room === "string" ? r.room.trim() : "";
    const placard_id = typeof r.placard_id === "string" ? r.placard_id.trim() : "";
    const claim_number = typeof r.claim_number === "string" ? r.claim_number.trim() : "";
    const posted_at = typeof r.posted_at === "string" ? r.posted_at : "";
    const captured_at = typeof r.captured_at === "string" ? r.captured_at : "";
    if (!room) errors.push(`${label} is missing a room`);
    else if (seenRooms.has(room)) errors.push(`duplicate placard for room: ${room}`);
    else if (!roomsInScope.includes(room)) errors.push(`placard room not in scope: ${room}`);
    else seenRooms.add(room);
    if (!placard_id || !/^MOCK-PLC-/.test(placard_id)) errors.push(`${label} needs a MOCK-PLC- placard id`);
    else if (seenIds.has(placard_id)) errors.push(`duplicate placard id: ${placard_id}`);
    else seenIds.add(placard_id);
    if (claim_number !== claimNumber) errors.push(`${label} claim_number must match the sample claim`);
    if (!ISO_OFFSET.test(posted_at)) errors.push(`${label} posted_at must be an ISO datetime with offset`);
    if (!ISO_OFFSET.test(captured_at)) errors.push(`${label} captured_at must be an ISO datetime with offset`);
    if (r.status !== "posted") errors.push(`${label} status must be posted`);
    if (r.stays_until !== "packout_complete") errors.push(`${label} must stay until packout is complete`);
    if (bannedSampleName(`${room} ${placard_id}`)) errors.push(`${label} is not a fictional sample (banned name)`);
    if (
      room &&
      placard_id &&
      claim_number === claimNumber &&
      ISO_OFFSET.test(posted_at) &&
      ISO_OFFSET.test(captured_at) &&
      r.status === "posted" &&
      r.stays_until === "packout_complete"
    ) {
      out.push({ room, placard_id, claim_number, posted_at, captured_at, status: "posted", stays_until: "packout_complete" });
    }
  }
  for (const name of roomsInScope) {
    if (!seenRooms.has(name)) errors.push(`missing placard for in-scope room: ${name}`);
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, placards: out };
}

export function validateStaging(
  locations: unknown,
  roomsInScope: string[],
): { ok: true; locations: StagingLocation[] } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!Array.isArray(locations)) return { ok: false, errors: ["staging locations must be an array"] };
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  const seenTeams = new Set<string>();
  const seenRooms = new Set<string>();
  const out: StagingLocation[] = [];
  for (const [i, row] of locations.entries()) {
    const label = `staging[${i}]`;
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      errors.push(`${label} must be an object`);
      continue;
    }
    const r = row as Record<string, unknown>;
    const id = typeof r.id === "string" ? r.id.trim() : "";
    const name = typeof r.name === "string" ? r.name.trim() : "";
    const team_id = typeof r.team_id === "string" ? r.team_id.trim() : "";
    const team_name = typeof r.team_name === "string" ? r.team_name.trim() : "";
    const lead = typeof r.lead === "string" ? r.lead.trim() : "";
    const members = Array.isArray(r.members) ? r.members : null;
    const rooms = Array.isArray(r.rooms) ? r.rooms : null;
    if (!id) errors.push(`${label} is missing an id`);
    else if (seenIds.has(id)) errors.push(`duplicate staging id: ${id}`);
    else seenIds.add(id);
    if (!name) errors.push(`${label} is missing a location name`);
    else if (seenNames.has(name)) errors.push(`two teams share a staging location: ${name}`);
    else seenNames.add(name);
    if (!team_id) errors.push(`${label} is missing a team id`);
    else if (seenTeams.has(team_id)) errors.push(`team assigned to more than one staging location: ${team_id}`);
    else seenTeams.add(team_id);
    if (!team_name) errors.push(`${label} is missing a team name`);
    if (!lead) errors.push(`${label} is missing a team lead`);
    if (!members || members.length === 0 || members.some((m) => typeof m !== "string" || !m.trim())) {
      errors.push(`${label} needs a fictional team roster`);
    }
    if (!rooms || rooms.length === 0 || rooms.some((room) => typeof room !== "string" || !room.trim())) {
      errors.push(`${label} needs at least one room`);
    } else {
      for (const room of rooms as string[]) {
        const n = room.trim();
        if (!roomsInScope.includes(n)) errors.push(`${label} room not in scope: ${n}`);
        if (seenRooms.has(n)) errors.push(`room assigned to more than one staging location: ${n}`);
        seenRooms.add(n);
      }
    }
    const blob = [name, team_name, lead, ...(members || []), ...(rooms || [])].join(" ");
    if (bannedSampleName(blob)) errors.push(`${label} is not a fictional sample (banned name)`);
    if (id && name && team_id && team_name && lead && members && rooms) {
      out.push({
        id,
        name,
        team_id,
        team_name,
        lead,
        members: (members as unknown[]).map((m) => String(m).trim()),
        rooms: (rooms as unknown[]).map((room) => String(room).trim()),
      });
    }
  }
  for (const name of roomsInScope) {
    if (!seenRooms.has(name)) errors.push(`in-scope room has no staging location: ${name}`);
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, locations: out };
}
