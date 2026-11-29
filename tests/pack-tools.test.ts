// Deterministic pack-agent validator. No live calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execPackTool, type PackItem, type PackBox } from "../server/pack-tools.ts";

function setup() {
  const items: PackItem[] = [
    { id: "item-001", category: "Computer keyboard", fragile: false, room: "Living room" },
    { id: "item-002", category: "Vase", fragile: true, room: "Living room" },
    { id: "item-003", category: "Couch", fragile: false, room: "Living room" },
    { id: "item-004", category: "Piano", fragile: true, room: "Living room" },
  ];
  const boxes: PackBox[] = [{ box_id: "box-standard-1", size: "large", fragile: false, items: ["item-001"] }];
  const flags: any[] = [];
  const finished = { done: false, summary: "" };
  const padWrapped: string[] = [];
  return { items, boxes, flags, finished, padWrapped };
}

test("the validator rejects assigning an item that is already in a box", () => {
  const s = setup();
  const result = execPackTool("assign_item_to_box", { item_id: "item-001", box_id: "box-standard-1" }, s.items, s.boxes, s.flags, s.finished, s.padWrapped);
  assert.equal(result, "rejected: item is already in a box (one item, one box)");
  assert.deepEqual(s.boxes[0].items, ["item-001"]);
});

test("the validator rejects a fragile carton item in a non-fragile box, then allows a repaired fragile box", () => {
  const s = setup();
  const rejected = execPackTool(
    "assign_item_to_box",
    { item_id: "item-002", box_id: "box-standard-1" },
    s.items,
    s.boxes,
    s.flags,
    s.finished,
    s.padWrapped,
  );
  assert.equal(rejected, "rejected: fragile item must go in a box marked fragile");
  const created = execPackTool("create_box", { box_id: "box-fragile-1", size: "medium", fragile: true }, s.items, s.boxes, s.flags, s.finished, s.padWrapped);
  assert.equal(created, "box box-fragile-1 created");
  const ok = execPackTool(
    "assign_item_to_box",
    { item_id: "item-002", box_id: "box-fragile-1" },
    s.items,
    s.boxes,
    s.flags,
    s.finished,
    s.padWrapped,
  );
  assert.equal(ok, "Vase in box-fragile-1");
});

test("the validator rejects a 13th item in a box that is already at the 12-item cap", () => {
  const items: PackItem[] = Array.from({ length: 13 }, (_, i) => ({
    id: `item-${String(i + 1).padStart(3, "0")}`,
    category: "Clock",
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

test("large furniture cannot go in a carton and must be pad-wrapped instead", () => {
  const s = setup();
  const couch = execPackTool(
    "assign_item_to_box",
    { item_id: "item-003", box_id: "box-standard-1" },
    s.items,
    s.boxes,
    s.flags,
    s.finished,
    s.padWrapped,
  );
  assert.equal(couch, "rejected: large furniture is pad-wrapped and moved, not packed in a carton");
  assert.ok(!s.boxes[0].items.includes("item-003"));

  const lampWrap = execPackTool("pad_wrap_item", { item_id: "item-001" }, s.items, s.boxes, s.flags, s.finished, s.padWrapped);
  assert.equal(lampWrap, "rejected: only large furniture is pad-wrapped; pack this item in a carton");

  const wrapped = execPackTool("pad_wrap_item", { item_id: "item-003" }, s.items, s.boxes, s.flags, s.finished, s.padWrapped);
  assert.equal(wrapped, "Couch pad-wrapped for move (not boxed)");
  assert.deepEqual(s.padWrapped, ["item-003"]);

  const again = execPackTool("pad_wrap_item", { item_id: "item-003" }, s.items, s.boxes, s.flags, s.finished, s.padWrapped);
  assert.equal(again, "rejected: item is already pad-wrapped for move");

  const pianoBox = execPackTool(
    "assign_item_to_box",
    { item_id: "item-004", box_id: "box-standard-1" },
    s.items,
    s.boxes,
    s.flags,
    s.finished,
    s.padWrapped,
  );
  assert.equal(pianoBox, "rejected: large furniture is pad-wrapped and moved, not packed in a carton");
  const pianoWrap = execPackTool("pad_wrap_item", { item_id: "item-004" }, s.items, s.boxes, s.flags, s.finished, s.padWrapped);
  assert.equal(pianoWrap, "Piano pad-wrapped for move (not boxed)");
});

test("B1: the recorded Pack demo puts several items in one box, and no doc or prompt claims one item per box", async () => {
  const { readFileSync } = await import("node:fs");
  const log = JSON.parse(readFileSync(new URL("../data/gate2-run/pack-practice.json", import.meta.url), "utf8"));
  const fragile = log.boxes.find((b: PackBox) => b.box_id === "box-fragile-1");
  const standard = log.boxes.find((b: PackBox) => b.box_id === "box-standard-1");
  assert.equal(fragile.items.length, 6);
  assert.equal(standard.items.length, 2);
  assert.deepEqual(log.padWrapped, ["item-009", "item-010", "item-011"]);
  for (const f of ["../docs/demo-script.md", "../scripts/run-live.ts", "../README.md", "../docs/full-product-demo-notes.md"]) {
    assert.doesNotMatch(readFileSync(new URL(f, import.meta.url), "utf8"), /one item per box/i, f);
  }
  const script = readFileSync(new URL("../docs/demo-script.md", import.meta.url), "utf8");
  assert.match(script, /lamps, vases, and clocks shared one fragile box/);
  assert.match(script, /pad-wrapped/);
});
