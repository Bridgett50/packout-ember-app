// JSON schema for Feature A item drafts (and Feature B self-check). Open Images item labels only.
export const ITEM_CATEGORIES = [
  "Bed",
  "Cabinetry",
  "Chair",
  "Chest of drawers",
  "Clock",
  "Computer keyboard",
  "Couch",
  "Guitar",
  "Houseplant",
  "Kettle",
  "Lamp",
  "Microwave oven",
  "Oven",
  "Piano",
  "Pillow",
  "Printer",
  "Refrigerator",
  "Sofa bed",
  "Table",
  "Vase",
  "Washing machine",
] as const;

export type ItemCategory = (typeof ITEM_CATEGORIES)[number];

const itemProperties = {
  photo_index: { type: "integer", minimum: 0, description: "0-based index of the photo in this request" },
  description: { type: "string" },
  category: { type: "string", enum: [...ITEM_CATEGORIES] },
  brand: { anyOf: [{ type: "string" }, { type: "null" }] },
  model: { anyOf: [{ type: "string" }, { type: "null" }] },
  serial_number: { anyOf: [{ type: "string" }, { type: "null" }] },
  condition_observed: { type: "string" },
  damage_notes: { anyOf: [{ type: "string" }, { type: "null" }] },
  fragile: { type: "boolean" },
  electronics: { type: "boolean" },
  high_value: { type: "boolean" },
  confidence: { type: "number", minimum: 0, maximum: 1 },
};

const itemRequired = Object.keys(itemProperties);

export const itemDraftSchema = {
  name: "item_draft",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["items"],
    properties: {
      items: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: itemRequired,
          properties: itemProperties,
        },
      },
    },
  },
} as const;
