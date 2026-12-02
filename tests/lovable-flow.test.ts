// Lovable workflow labels and gates folded onto the seven hackathon screens.
// Fictional MOCK data only. No live Muse Ember calls in these tests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  PROPERTY_TYPE_LABEL,
  requiredPhotosFor,
  validateExteriorGate,
  verificationStatus,
} from "../server/exterior-gate.ts";
import {
  AUTHORIZATION_DESCRIPTION,
  AUTHORIZATION_LABEL,
  DISCARD_INVENTORY_WARNING,
  discardHoldCleared,
  validateDiscardHold,
} from "../server/discard-hold.ts";
import { BANNED_SAMPLE, bannedSampleProbe } from "../server/assignment-intake.ts";
import { validatePackoutDayFlags } from "../server/packout-match.ts";
import { parseMaterialsNeeded, validateMaterialsTakeoff } from "../server/materials-takeoff.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ops = JSON.parse(readFileSync(join(ROOT, "data/fixtures/ops.json"), "utf8"));
const claim = JSON.parse(readFileSync(join(ROOT, "data/fixtures/claim.json"), "utf8"));
const roomsInScope: string[] = claim.schedule.rooms_in_scope;

test("required exterior photos for a single-family house use Lovable's six types and labels", () => {
  const required = requiredPhotosFor("single_family");
  assert.deepEqual(required.map((r) => r.type), [
    "front_elevation",
    "address_marker",
    "street_view",
    "main_entry",
    "driveway_loading_access",
    "front_yard_access",
  ]);
  assert.equal(required.find((r) => r.type === "driveway_loading_access")?.label, "Driveway / loading access");
  assert.equal(required.find((r) => r.type === "front_elevation")?.label, "Front of house / front elevation");
  assert.equal(required.find((r) => r.type === "address_marker")?.label, "House number / address marker");
  assert.equal(required.find((r) => r.type === "street_view")?.label, "Street view / approach");
  assert.equal(required.find((r) => r.type === "main_entry")?.label, "Main entry door / access point");
  assert.equal(required.find((r) => r.type === "front_yard_access")?.label, "Front yard / walkway / access path");
  assert.equal(PROPERTY_TYPE_LABEL.single_family, "Single-family house");
  const multi = requiredPhotosFor("apartment");
  assert.ok(multi.some((r) => r.type === "unit_number"));
  assert.ok(requiredPhotosFor("commercial").some((r) => r.type === "commercial_signage"));
});

test("the ops exterior gate is complete for the fictional single-family sample, with fictional GPS", () => {
  const result = validateExteriorGate(ops.exterior.address_verification, ops.exterior.photos);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.status.label, "Complete");
  assert.equal(result.status.complete, true);
  assert.deepEqual(result.status.requiredMissing, []);
  assert.equal(result.verification.gps_is_fictional, true);
  assert.equal(result.verification.property_type, "single_family");
  assert.equal(result.photos.length, 6);
  assert.ok(result.photos.every((p) => p.is_required && p.gps_is_fictional && p.photo.startsWith("photos/")));
  assert.doesNotMatch(JSON.stringify(ops.exterior), BANNED_SAMPLE);
  assert.doesNotMatch(JSON.stringify(ops.exterior), /\bcaused by\b|\bis covered\b|\bnot covered\b/i);
});

test("verificationStatus stays incomplete when a required driveway photo is missing", () => {
  const photos = ops.exterior.photos.filter((p: { photo_type: string }) => p.photo_type !== "driveway_loading_access");
  const required = requiredPhotosFor("single_family");
  const status = verificationStatus(ops.exterior.address_verification, photos, required);
  assert.equal(status.complete, false);
  assert.ok(status.requiredMissing.includes("driveway_loading_access"));
  const validated = validateExteriorGate(ops.exterior.address_verification, photos);
  assert.equal(validated.ok, true);
  if (validated.ok) {
    assert.equal(validated.status.complete, false);
    assert.ok(validated.status.requiredMissing.includes("driveway_loading_access"));
  }
});

test("room-scan materials_needed includes tools and labor or vendor plus the five carton counts", () => {
  const parsed = parseMaterialsNeeded({
    boxes: 8,
    wrap: 2,
    picture_boxes: 0,
    wardrobe_boxes: 0,
    dish_packs: 4,
    tools: ["tape gun", "box cutter"],
    labor_or_vendor: "Kitchen pack crew (MOCK)",
  });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.needed.dish_packs, 4);
  assert.deepEqual(parsed.needed.tools, ["tape gun", "box cutter"]);
  const result = validateMaterialsTakeoff(ops.materials.rooms, roomsInScope);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  for (const room of result.takeoff.rooms) {
    assert.ok(room.contents);
    assert.equal(typeof room.condition, "string");
    assert.ok(Array.isArray(room.materials_needed.tools));
    assert.equal(typeof room.materials_needed.labor_or_vendor, "string");
  }
});

test("Discard Authorization stays on hold unless both the insured and the carrier have signed and a photo is present", () => {
  assert.equal(AUTHORIZATION_LABEL.discard, "Discard Authorization");
  assert.equal(AUTHORIZATION_DESCRIPTION.discard, "Required before any discard/non-packout item is disposed.");
  assert.match(DISCARD_INVENTORY_WARNING, /stay out of packout inventory until authorized/i);
  const ok = validateDiscardHold(ops.discard_hold);
  assert.equal(ok.ok, true);
  if (!ok.ok) return;
  assert.equal(ok.cleared, true);
  assert.equal(discardHoldCleared(ok.hold), true);
  assert.equal(ok.hold.insured_signoff.signer.includes("Jordan Ellery"), true);
  assert.equal(ok.hold.carrier_signoff.signer.includes("Avery Quinlan"), true);

  const missingCarrier = structuredClone(ops.discard_hold);
  missingCarrier.carrier_signoff = { status: "pending", signer: "", signed_at: null, method: "MOCK SignaturePad" };
  const blocked = validateDiscardHold(missingCarrier);
  assert.equal(blocked.ok, true);
  if (blocked.ok) assert.equal(blocked.cleared, false);

  const noPhoto = structuredClone(ops.discard_hold);
  noPhoto.photo = "";
  assert.equal(validateDiscardHold(noPhoto).ok, false);

  const banned = structuredClone(ops.discard_hold);
  banned.item.description = `Item from ${bannedSampleProbe()}'s house`;
  assert.equal(validateDiscardHold(banned).ok, false);
});

test("packout-day flags require different licensed inspection and later stills", () => {
  const result = validatePackoutDayFlags(ops.packout_day_match.flags, roomsInScope);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.ok(result.flags.length >= 1);
  for (const f of result.flags) {
    assert.notEqual(f.inspection_photo, f.packout_photo);
    assert.ok(f.inspection_photo.startsWith("photos/"));
    assert.ok(f.packout_photo.startsWith("photos/"));
  }
  const same = structuredClone(ops.packout_day_match.flags);
  same[0].packout_photo = same[0].inspection_photo;
  assert.equal(validatePackoutDayFlags(same, roomsInScope).ok, false);
  assert.doesNotMatch(JSON.stringify(ops.packout_day_match), BANNED_SAMPLE);
});
