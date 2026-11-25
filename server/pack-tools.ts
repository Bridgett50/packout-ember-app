// Deterministic pack-agent tool checks. Pure: no I/O, no Ember calls.
// Large furniture is pad-wrapped and moved, not packed in a carton — standard packout practice.

export const CARTON_FORBIDDEN_CATEGORIES = [
  "Couch",
  "Sofa bed",
  "Bed",
  "Piano",
  "Table",
  "Chest of drawers",
  "Cabinetry",
  "Refrigerator",
  "Washing machine",
  "Oven",
] as const;

export function isCartonForbidden(category: string): boolean {
  return (CARTON_FORBIDDEN_CATEGORIES as readonly string[]).includes(category);
}

export type PackItem = {
  id: string;
  category: string;
  fragile: boolean;
  electronics?: boolean;
  room?: string;
  serial_number?: string | null;
};

export type PackBox = { box_id: string; size: string; fragile: boolean; items: string[] };

export function execPackTool(
  name: string,
  args: any,
  items: PackItem[],
  boxes: PackBox[],
  flags: any[],
  finished: { done: boolean; summary?: string },
  padWrapped: string[] = [],
): string {
  if (name === "list_items") {
    const room = args.room;
    const rows = items.filter((i) => !room || i.room === room || true);
    return JSON.stringify(
      rows.map((i) => ({
        id: i.id,
        category: i.category,
        fragile: i.fragile,
        electronics: i.electronics,
        room: i.room,
        serial_number: i.serial_number,
        carton_ok: !isCartonForbidden(i.category),
        pad_wrapped: padWrapped.includes(i.id),
        boxed: boxes.some((b) => b.items.includes(i.id)),
      })),
    );
  }
  if (name === "create_box") {
    if (boxes.some((b) => b.box_id === args.box_id)) return "rejected: box already exists";
    boxes.push({ box_id: args.box_id, size: args.size, fragile: Boolean(args.fragile), items: [] });
    return `box ${args.box_id} created`;
  }
  if (name === "assign_item_to_box") {
    const item = items.find((i) => i.id === args.item_id);
    if (!item) return `rejected: unknown item ${args.item_id}`;
    const box = boxes.find((b) => b.box_id === args.box_id);
    if (!box) return `rejected: unknown box ${args.box_id}`;
    if (isCartonForbidden(item.category)) {
      return "rejected: large furniture is pad-wrapped and moved, not packed in a carton";
    }
    if (padWrapped.includes(args.item_id)) return "rejected: item is already pad-wrapped for move";
    if (boxes.some((b) => b.items.includes(args.item_id))) return "rejected: item is already in a box (one item, one box)";
    if (item.fragile && !box.fragile) return "rejected: fragile item must go in a box marked fragile";
    if (box.items.length >= 12) return "rejected: box is at the 12-item cap";
    box.items.push(args.item_id);
    return `${item.category} in ${args.box_id}`;
  }
  if (name === "pad_wrap_item") {
    const item = items.find((i) => i.id === args.item_id);
    if (!item) return `rejected: unknown item ${args.item_id}`;
    if (!isCartonForbidden(item.category)) {
      return "rejected: only large furniture is pad-wrapped; pack this item in a carton";
    }
    if (boxes.some((b) => b.items.includes(args.item_id))) return "rejected: item is already in a box (one item, one box)";
    if (padWrapped.includes(args.item_id)) return "rejected: item is already pad-wrapped for move";
    padWrapped.push(args.item_id);
    return `${item.category} pad-wrapped for move (not boxed)`;
  }
  if (name === "flag_missing_info") {
    flags.push({ item_id: args.item_id, field: args.field });
    return `flagged ${args.item_id} missing ${args.field}`;
  }
  if (name === "request_photo") {
    flags.push({ item_id: args.item_id, request_photo: args.reason });
    return `requested photo for ${args.item_id}`;
  }
  if (name === "write_room_summary") {
    finished.done = true;
    finished.summary = args.summary;
    return "summary recorded (boxes still need a person to approve)";
  }
  return `rejected: unknown tool ${name}`;
}
