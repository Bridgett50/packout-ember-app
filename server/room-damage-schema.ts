// JSON schema for damaged-room photos. This is a room-damage-type draft, not an
// item-type draft: a burnt kitchen must not be forced into a household item category.
export const DAMAGE_TYPES = ["Fire damage", "Smoke damage", "Water or flood damage"] as const;

/** Map historical Water damage / Flood damage tags onto the merged type. */
export function canonicalDamageType(label: string): string {
  if (label === "Water damage" || label === "Flood damage" || label === "Water or flood damage") {
    return "Water or flood damage";
  }
  return label;
}


export type DamageType = (typeof DAMAGE_TYPES)[number];

export const roomDamageSchema = {
  name: "room_damage_draft",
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
          required: [
            "photo_index",
            "damage_type",
            "condition_observed",
            "damage_notes",
            "identifiable_household_item",
            "confidence",
          ],
          properties: {
            photo_index: { type: "integer", minimum: 0, description: "0-based index of the photo in this request" },
            damage_type: { type: "string", enum: [...DAMAGE_TYPES] },
            condition_observed: { type: "string" },
            damage_notes: { anyOf: [{ type: "string" }, { type: "null" }] },
            identifiable_household_item: { type: "boolean" },
            confidence: { type: "number", minimum: 0, maximum: 1 },
          },
        },
      },
    },
  },
} as const;
