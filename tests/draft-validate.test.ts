// Per-line validation of Ember item drafts. No live calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { validateItemDraft, attachDraftValidation, isPackableDraft, validateRoomDamageDraft } from "../server/draft-validate.ts";

function validDraft(over: Record<string, unknown> = {}) {
  return {
    photo_index: 0,
    description: "A wooden chair",
    category: "Chair",
    brand: null,
    model: null,
    serial_number: null,
    condition_observed: "Appears intact",
    damage_notes: null,
    fragile: false,
    electronics: false,
    high_value: false,
    confidence: 0.9,
    ...over,
  };
}

test("a complete draft in the allowed label set passes", () => {
  const v = validateItemDraft(validDraft());
  assert.equal(v.ok, true);
  assert.deepEqual(v.errors, []);
  assert.equal(v.needs_review, false);
  assert.equal(v.review_reason, null);
  assert.equal(isPackableDraft(attachDraftValidation(validDraft())), true);
});

test("a category outside the 21 item types is routed to Review and is not packable", () => {
  const v = validateItemDraft(validDraft({ category: "Oven mitt" }));
  assert.equal(v.ok, false);
  assert.ok(v.errors.some((e) => /allowed item type/.test(e)));
  assert.equal(v.needs_review, true);
  const attached = attachDraftValidation(validDraft({ category: "Oven mitt" }));
  assert.equal(attached.needs_review, true);
  assert.equal(isPackableDraft(attached), false);
});

test("missing required fields, non-boolean flags, and a bad confidence all fail", () => {
  const missing = validateItemDraft({ category: "Chair" });
  assert.equal(missing.ok, false);
  assert.ok(missing.errors.includes("missing description"));
  assert.ok(missing.errors.includes("missing fragile"));

  const flags = validateItemDraft(validDraft({ fragile: "yes", electronics: 1, high_value: "true" }));
  assert.equal(flags.ok, false);
  assert.ok(flags.errors.includes("fragile must be a boolean"));
  assert.ok(flags.errors.includes("electronics must be a boolean"));
  assert.ok(flags.errors.includes("high_value must be a boolean"));

  const conf = validateItemDraft(validDraft({ confidence: 1.2 }));
  assert.equal(conf.ok, false);
  assert.ok(conf.errors.some((e) => /confidence/.test(e)));
});

test("nullable string fields accept null, and a prior review flag is kept when the line is valid", () => {
  const ok = validateItemDraft(validDraft({ brand: "Yamaha", damage_notes: null }));
  assert.equal(ok.ok, true);
  const bad = validateItemDraft(validDraft({ brand: 12 }));
  assert.equal(bad.ok, false);
  const attached = attachDraftValidation(
    validDraft({ needs_review: true, review_reason: "Low confidence" }),
  );
  assert.equal(attached.validation_ok, true);
  assert.equal(attached.needs_review, true);
  assert.equal(attached.review_reason, "Low confidence");
  // Valid-but-flagged lines may still be packed only after a person reviews them;
  // the pack gate is validation_ok, not needs_review.
  assert.equal(isPackableDraft(attached), true);
});

test("a non-object draft is invalid and routed to Review", () => {
  const v = validateItemDraft(null);
  assert.equal(v.ok, false);
  assert.equal(v.needs_review, true);
});

test("a room-damage draft has no household category and rejects a forced item type", () => {
  const ok = validateRoomDamageDraft({
    photo_index: 0,
    damage_type: "Fire damage",
    condition_observed: "Charred kitchen cabinets and a blackened ceiling",
    damage_notes: "Room is not safely accessible",
    identifiable_household_item: false,
    confidence: 0.86,
  });
  assert.equal(ok.ok, true);
  const forced = validateRoomDamageDraft({
    photo_index: 0,
    damage_type: "Fire damage",
    category: "Oven",
    condition_observed: "Burnt kitchen",
    damage_notes: null,
    identifiable_household_item: false,
    confidence: 0.5,
  });
  assert.equal(forced.ok, false);
  assert.ok(forced.errors.some((e) => /household item category/.test(e)));
  const badType = validateRoomDamageDraft({
    photo_index: 0,
    damage_type: "Oven",
    condition_observed: "Burnt kitchen",
    damage_notes: null,
    identifiable_household_item: false,
    confidence: 0.5,
  });
  assert.equal(badType.ok, false);
});
