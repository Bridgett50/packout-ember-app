// First full-flow milestone: assignment intake, materials takeoff, placards, and staging.
// Replay/MOCK fixtures only. No live Muse Ember calls in these tests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ASSIGNMENT_FIELDS,
  assignmentDraftFromObject,
  bannedSampleName,
  bannedSampleProbe,
  BANNED_SAMPLE,
  confirmAssignmentFields,
  confirmationsForDraft,
  parseAssignmentEmail,
} from "../server/assignment-intake.ts";
import {
  materialsReadyForEstimate,
  sumMaterials,
  validateMaterialsTakeoff,
} from "../server/materials-takeoff.ts";
import {
  placardRemainsOnRecord,
  renderPlacardSvg,
  validatePlacards,
  validateStaging,
} from "../server/field-ops.ts";
import { fmtDateTime, fmtTimeRange } from "../web/src/claim.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ops = JSON.parse(readFileSync(join(ROOT, "data/fixtures/ops.json"), "utf8"));
const claim = JSON.parse(readFileSync(join(ROOT, "data/fixtures/claim.json"), "utf8"));
const roomsInScope: string[] = claim.schedule.rooms_in_scope;

test("the ops fixture is a MOCK fictional sample and never names a real claimant", () => {
  assert.equal(ops.mock, true);
  assert.match(ops.label, /MOCK/);
  const blob = JSON.stringify(ops);
  assert.doesNotMatch(blob, BANNED_SAMPLE);
  assert.equal(bannedSampleName(blob), false);
  assert.equal(bannedSampleName(bannedSampleProbe()), true);
});

test("parseAssignmentEmail reads every field from the fictional assignment email", () => {
  const parsed = parseAssignmentEmail(ops.intake.raw_email);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.deepEqual(parsed.draft, ops.intake.draft);
  assert.equal(parsed.draft.claim_number, "MOCK-CLM-2026-000417");
  assert.equal(parsed.draft.insured_name, claim.customer.insured_name);
  assert.equal(parsed.draft.adjuster_email, claim.adjuster.email);
});

test("parseAssignmentEmail refuses an empty email, a missing field, a non-MOCK claim number, and a banned name", () => {
  assert.equal(parseAssignmentEmail("").ok, false);
  const missingPhone = ops.intake.raw_email.replace(/^Phone:.*$/m, "");
  const noPhone = parseAssignmentEmail(missingPhone);
  assert.equal(noPhone.ok, false);
  if (!noPhone.ok) assert.ok(noPhone.errors.some((e) => /phone/.test(e)));
  const realNumber = ops.intake.raw_email.replace(/^Claim number:.*$/m, "Claim number: CLM-2026-000417");
  const badClaim = parseAssignmentEmail(realNumber);
  assert.equal(badClaim.ok, false);
  if (!badClaim.ok) assert.ok(badClaim.errors.some((e) => /claim_number/.test(e)));
  const banned = ops.intake.raw_email.replace("Jordan Ellery (MOCK)", bannedSampleProbe());
  const bannedResult = parseAssignmentEmail(banned);
  assert.equal(bannedResult.ok, false);
  if (!bannedResult.ok) assert.ok(bannedResult.errors.some((e) => /banned name/.test(e)));
});

test("assignmentDraftFromObject accepts a complete object and rejects a partial one", () => {
  const ok = assignmentDraftFromObject(ops.intake.draft);
  assert.equal(ok.ok, true);
  if (ok.ok) assert.deepEqual(ok.draft, ops.intake.draft);
  const missing = assignmentDraftFromObject({ insured_name: "Jordan Ellery (MOCK)" });
  assert.equal(missing.ok, false);
  assert.equal(assignmentDraftFromObject(null).ok, false);
});

test("confirmAssignmentFields requires every field, allows an edit, and refuses an unconfirmed or banned value", () => {
  const draft = ops.intake.draft;
  const all = confirmationsForDraft(draft, true);
  assert.equal(all.length, ASSIGNMENT_FIELDS.length);
  const ok = confirmAssignmentFields(draft, all);
  assert.equal(ok.ok, true);
  if (ok.ok) assert.deepEqual(ok.record, draft);

  const fixtureConfirm = confirmAssignmentFields(draft, ops.intake.confirmations);
  assert.equal(fixtureConfirm.ok, true);

  const skipped = all.filter((row) => row.field !== "phone");
  const missing = confirmAssignmentFields(draft, skipped);
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.ok(missing.errors.some((e) => e === "not confirmed: phone"));

  const unconfirmed = all.map((row) => (row.field === "email" ? { ...row, confirmed: false } : row));
  const denied = confirmAssignmentFields(draft, unconfirmed);
  assert.equal(denied.ok, false);
  if (!denied.ok) assert.ok(denied.errors.some((e) => e === "not confirmed: email"));

  const edited = all.map((row) =>
    row.field === "co_insured" ? { ...row, edited_value: "Riley Ellery (MOCK)" } : row,
  );
  const changed = confirmAssignmentFields(draft, edited);
  assert.equal(changed.ok, true);
  if (changed.ok) assert.equal(changed.record?.co_insured, "Riley Ellery (MOCK)");

  const banned = all.map((row) =>
    row.field === "insured_name" ? { ...row, edited_value: bannedSampleProbe() } : row,
  );
  const bannedResult = confirmAssignmentFields(draft, banned);
  assert.equal(bannedResult.ok, false);
  if (!bannedResult.ok) assert.ok(bannedResult.errors.some((e) => /banned name/.test(e)));
});

test("the materials takeoff covers every in-scope room and sums the five packout material types", () => {
  const result = validateMaterialsTakeoff(ops.materials.rooms, roomsInScope);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.takeoff.totals, ops.materials.totals);
  assert.deepEqual(result.takeoff.totals, sumMaterials(result.takeoff.rooms));
  for (const key of ["boxes", "wrap", "picture_boxes", "wardrobe_boxes", "dish_packs"] as const) {
    assert.ok(result.takeoff.totals[key] >= 0);
  }
  assert.equal(materialsReadyForEstimate(result.takeoff), true);
  const kitchen = result.takeoff.rooms.find((r) => r.room === "Kitchen");
  assert.ok(kitchen);
  assert.ok((kitchen?.materials_needed.dish_packs ?? -1) >= 0);
  const bedroom = result.takeoff.rooms.find((r) => r.room === "Bedroom");
  assert.ok((bedroom?.materials_needed.wardrobe_boxes ?? -1) >= 0);
  const living = result.takeoff.rooms.find((r) => r.room === "Living room");
  assert.ok((living?.materials_needed.picture_boxes ?? -1) >= 0);
});

test("materials takeoff rejects a missing room, a negative count, an unknown type, and a leftover draft", () => {
  const rooms = structuredClone(ops.materials.rooms);
  const noLaundry = rooms.filter((r: { room: string }) => r.room !== "Laundry");
  const missing = validateMaterialsTakeoff(noLaundry, roomsInScope);
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.ok(missing.errors.some((e) => /Laundry/.test(e)));

  rooms[0].materials_needed.boxes = -1;
  const negative = validateMaterialsTakeoff(rooms, roomsInScope);
  assert.equal(negative.ok, false);

  const unknown = structuredClone(ops.materials.rooms);
  unknown[0].materials_needed.tape = 2;
  const extra = validateMaterialsTakeoff(unknown, roomsInScope);
  assert.equal(extra.ok, false);
  if (!extra.ok) assert.ok(extra.errors.some((e) => /unknown material type|unknown materials_needed field/.test(e)));

  const drafts = structuredClone(ops.materials.rooms);
  drafts[0].status = "draft";
  const draftResult = validateMaterialsTakeoff(drafts, roomsInScope);
  assert.equal(draftResult.ok, true);
  if (draftResult.ok) assert.equal(materialsReadyForEstimate(draftResult.takeoff), false);
});

test("every in-scope room has a MOCK placard that stays on record until packout is complete", () => {
  const result = validatePlacards(ops.placards, roomsInScope, claim.claim.claim_number);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.placards.length, roomsInScope.length);
  for (const p of result.placards) {
    assert.equal(placardRemainsOnRecord(p, { status: "active" }), true);
    assert.equal(placardRemainsOnRecord(p, { status: "completed" }), false);
    assert.equal(placardRemainsOnRecord(p, { status: "active", packout_complete: true }), false);
    const svg = renderPlacardSvg(p);
    assert.match(svg, /<svg /);
    assert.match(svg, new RegExp(p.room.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(svg, /MOCK-CLM-2026-000417/);
    assert.match(svg, /Leave posted until packout is complete/);
    assert.match(svg, /Not a photo of a real house/);
    assert.doesNotMatch(svg, BANNED_SAMPLE);
  }
});

test("validatePlacards rejects a missing room, a non-MOCK id, and a mismatched claim number", () => {
  const missing = validatePlacards(ops.placards.slice(1), roomsInScope, claim.claim.claim_number);
  assert.equal(missing.ok, false);
  const badId = structuredClone(ops.placards);
  badId[0].placard_id = "PLC-KITCHEN";
  assert.equal(validatePlacards(badId, roomsInScope, claim.claim.claim_number).ok, false);
  const wrongClaim = structuredClone(ops.placards);
  wrongClaim[0].claim_number = "MOCK-CLM-000";
  assert.equal(validatePlacards(wrongClaim, roomsInScope, claim.claim.claim_number).ok, false);
});

test("staging assigns each fictional team to a separate location and covers every in-scope room", () => {
  const result = validateStaging(ops.staging, roomsInScope);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.locations.length, 3);
  const names = result.locations.map((s) => s.name);
  assert.deepEqual(new Set(names).size, names.length);
  const teams = result.locations.map((s) => s.team_id);
  assert.deepEqual(new Set(teams).size, teams.length);
  const stagedRooms = result.locations.flatMap((s) => s.rooms).sort();
  assert.deepEqual(stagedRooms, [...roomsInScope].sort());
});

test("validateStaging rejects two teams in the same location and a team on two locations", () => {
  const shared = structuredClone(ops.staging);
  shared[1].name = shared[0].name;
  const sharedResult = validateStaging(shared, roomsInScope);
  assert.equal(sharedResult.ok, false);
  if (!sharedResult.ok) assert.ok(sharedResult.errors.some((e) => /share a staging location/.test(e)));

  const twice = structuredClone(ops.staging);
  twice[1].team_id = twice[0].team_id;
  const twiceResult = validateStaging(twice, roomsInScope);
  assert.equal(twiceResult.ok, false);
  if (!twiceResult.ok) assert.ok(twiceResult.errors.some((e) => /more than one staging location/.test(e)));

  const banned = structuredClone(ops.staging);
  banned[0].name = `${bannedSampleProbe().split(" ")[0]} house drive`;
  const bannedResult = validateStaging(banned, roomsInScope);
  assert.equal(bannedResult.ok, false);
});

test("the claim fixture appointment is a confirmed fictional inspection window in CT", () => {
  const appt = claim.schedule.inspection_appointment;
  assert.equal(appt.status, "confirmed");
  assert.equal(appt.starts_at, "2026-11-14T10:00:00-06:00");
  assert.equal(appt.ends_at, "2026-11-14T12:00:00-06:00");
  assert.equal(appt.with, claim.customer.insured_name);
  assert.equal(fmtDateTime(appt.starts_at), "Nov 14, 2026, 10:00 AM CT");
  assert.equal(fmtTimeRange(appt.starts_at, appt.ends_at), "Nov 14, 2026, 10:00 AM–12:00 PM CT");
  assert.doesNotMatch(JSON.stringify(appt), BANNED_SAMPLE);
});
