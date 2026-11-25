// Deterministic pack-agent validator. No live calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execPackTool, type PackItem, type PackBox } from "../server/pack-tools.ts";

function setup() {
  const items: PackItem[] = [
    { id: "item-001", category: "Couch", fragile: false, room: "Living room" },
    { id: "item-002", category: "Piano", fragile: true, room: "Living room" },
  ];
  const boxes: PackBox[] = [{ box_id: "box-standard-1", size: "large", fragile: false, items: ["item-001"] }];
  const flags: any[] = [];
  const finished = { done: false, summary: "" };
  return { items, boxes, flags, finished };
}

test("the validator rejects assigning an item that is already in a box", () => {
  const s = setup();
  const result = execPackTool("assign_item_to_box", { item_id: "item-001", box_id: "box-standard-1" }, s.items, s.boxes, s.flags, s.finished);
  assert.equal(result, "rejected: item is already in a box (one item, one box)");
  assert.deepEqual(s.boxes[0].items, ["item-001"]);
});

test("the validator rejects a fragile item in a non-fragile box, then allows a repaired fragile box", () => {
  const s = setup();
  const rejected = execPackTool(
    "assign_item_to_box",
    { item_id: "item-002", box_id: "box-standard-1" },
    s.items,
    s.boxes,
    s.flags,
    s.finished,
  );
  assert.equal(rejected, "rejected: fragile item must go in a box marked fragile");
  const created = execPackTool("create_box", { box_id: "box-fragile-1", size: "large", fragile: true }, s.items, s.boxes, s.flags, s.finished);
  assert.equal(created, "box box-fragile-1 created");
  const ok = execPackTool(
    "assign_item_to_box",
    { item_id: "item-002", box_id: "box-fragile-1" },
    s.items,
    s.boxes,
    s.flags,
    s.finished,
  );
  assert.equal(ok, "Piano in box-fragile-1");
});

test("the validator rejects a 13th item in a box that is already at the 12-item cap", () => {
  const items: PackItem[] = Array.from({ length: 13 }, (_, i) => ({
    id: `item-${String(i + 1).padStart(3, "0")}`,
    category: "Chair",
    fragile: false,
  }));
  const boxes: PackBox[] = [
    {
      box_id: "box-standard-1",
      size: "large",
      fragile: false,
      items: items.slice(0, 12).map((i) => i.id),
    },
  ];
  const flags: any[] = [];
  const finished = { done: false };
  const result = execPackTool(
    "assign_item_to_box",
    { item_id: "item-013", box_id: "box-standard-1" },
    items,
    boxes,
    flags,
    finished,
  );
  assert.equal(result, "rejected: box is at the 12-item cap");
});
