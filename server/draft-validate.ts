// Strict per-line checks for live Ember item drafts before Review or Pack.
// Meta's text.format.strict is false (non-subset schemas 400 otherwise), so this
// local validator is the gate: allowed category, required fields, and boolean flags.
// Invalid lines are routed to Review and must not be packed.
import { ITEM_CATEGORIES } from "./item-schema.ts";
import { DAMAGE_TYPES } from "./room-damage-schema.ts";

const REQUIRED_STRINGS = ["description", "condition_observed"] as const;
const REQUIRED_NULLABLE_STRINGS = ["brand", "model", "serial_number", "damage_notes"] as const;
const REQUIRED_BOOLEANS = ["fragile", "electronics", "high_value"] as const;

export type DraftValidation = {
  ok: boolean;
  errors: string[];
  needs_review: boolean;
  review_reason: string | null;
};

export function validateItemDraft(draft: unknown): DraftValidation {
  const errors: string[] = [];
  if (!draft || typeof draft !== "object" || Array.isArray(draft)) {
    return {
      ok: false,
      errors: ["draft is not an object"],
      needs_review: true,
      review_reason: "Invalid draft: draft is not an object",
    };
  }
  const it = draft as Record<string, unknown>;

  if (!("category" in it)) errors.push("missing category");
  else if (typeof it.category !== "string" || !ITEM_CATEGORIES.includes(it.category as (typeof ITEM_CATEGORIES)[number])) {
    errors.push(`category is not an allowed item type: ${String(it.category)}`);
  }

  for (const key of REQUIRED_STRINGS) {
    if (!(key in it)) errors.push(`missing ${key}`);
    else if (typeof it[key] !== "string" || !(it[key] as string).trim()) errors.push(`${key} must be a non-empty string`);
  }

  for (const key of REQUIRED_NULLABLE_STRINGS) {
    if (!(key in it)) errors.push(`missing ${key}`);
    else if (it[key] !== null && typeof it[key] !== "string") errors.push(`${key} must be a string or null`);
  }

  for (const key of REQUIRED_BOOLEANS) {
    if (!(key in it)) errors.push(`missing ${key}`);
    else if (typeof it[key] !== "boolean") errors.push(`${key} must be a boolean`);
  }

  if (!("confidence" in it)) errors.push("missing confidence");
  else if (typeof it.confidence !== "number" || !Number.isFinite(it.confidence) || it.confidence < 0 || it.confidence > 1) {
    errors.push("confidence must be a finite number between 0 and 1");
  }

  if (!("photo_index" in it)) errors.push("missing photo_index");
  else if (typeof it.photo_index !== "number" || !Number.isInteger(it.photo_index) || it.photo_index < 0) {
    errors.push("photo_index must be an integer >= 0");
  }

  const ok = errors.length === 0;
  return {
    ok,
    errors,
    needs_review: !ok,
    review_reason: ok ? null : `Invalid draft: ${errors.join("; ")}`,
  };
}

export function attachDraftValidation<T extends Record<string, unknown>>(draft: T): T & {
  validation_ok: boolean;
  validation_errors: string[];
  needs_review: boolean;
  review_reason: string | null;
} {
  const v = validateItemDraft(draft);
  const already = draft.needs_review === true;
  const priorReason = typeof draft.review_reason === "string" ? draft.review_reason : null;
  return {
    ...draft,
    validation_ok: v.ok,
    validation_errors: v.errors,
    needs_review: already || v.needs_review,
    review_reason: v.review_reason ?? priorReason,
  };
}

export function isPackableDraft(draft: { validation_ok?: boolean; needs_review?: boolean }): boolean {
  return draft.validation_ok === true;
}

export function validateRoomDamageDraft(draft: unknown): DraftValidation {
  const errors: string[] = [];
  if (!draft || typeof draft !== "object" || Array.isArray(draft)) {
    return {
      ok: false,
      errors: ["draft is not an object"],
      needs_review: true,
      review_reason: "Invalid room-damage draft: draft is not an object",
    };
  }
  const it = draft as Record<string, unknown>;
  if (!("damage_type" in it)) errors.push("missing damage_type");
  else if (typeof it.damage_type !== "string" || !DAMAGE_TYPES.includes(it.damage_type as (typeof DAMAGE_TYPES)[number])) {
    errors.push(`damage_type is not an allowed room-damage type: ${String(it.damage_type)}`);
  }
  if ("category" in it) {
    errors.push("household item category is not allowed on a room-damage draft");
  }
  if (!("condition_observed" in it)) errors.push("missing condition_observed");
  else if (typeof it.condition_observed !== "string" || !(it.condition_observed as string).trim()) {
    errors.push("condition_observed must be a non-empty string");
  }
  if (!("damage_notes" in it)) errors.push("missing damage_notes");
  else if (it.damage_notes !== null && typeof it.damage_notes !== "string") {
    errors.push("damage_notes must be a string or null");
  }
  if (!("identifiable_household_item" in it)) errors.push("missing identifiable_household_item");
  else if (typeof it.identifiable_household_item !== "boolean") {
    errors.push("identifiable_household_item must be a boolean");
  }
  if (!("confidence" in it)) errors.push("missing confidence");
  else if (typeof it.confidence !== "number" || !Number.isFinite(it.confidence) || it.confidence < 0 || it.confidence > 1) {
    errors.push("confidence must be a finite number between 0 and 1");
  }
  if (!("photo_index" in it)) errors.push("missing photo_index");
  else if (typeof it.photo_index !== "number" || !Number.isInteger(it.photo_index) || it.photo_index < 0) {
    errors.push("photo_index must be an integer >= 0");
  }
  const ok = errors.length === 0;
  return {
    ok,
    errors,
    needs_review: !ok,
    review_reason: ok ? null : `Invalid room-damage draft: ${errors.join("; ")}`,
  };
}
