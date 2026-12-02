// The Pack screen box cards must list exactly what the recorded pack log put in each box.
// The pack log and the Review list both number items item-001.., but mean different items. Both come from the same
// licensed photos, so the app maps each pack item to the Review line for the same photo (image_id).
// Fixtures are read, never rewritten. Fictional MOCK data only; no live calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { OWNER_ROLE_HDR } from "./owner-headers.ts";

const raw = readFileSync("data/fixtures/pack.json", "utf8");
const pack = JSON.parse(raw);
const run = JSON.parse(readFileSync("data/fixtures/run.json", "utf8"));
const practice = JSON.parse(readFileSync("data/gate2-run/pack-practice.json", "utf8"));
const JSON_HDR = { "content-type": "application/json", ...OWNER_ROLE_HDR };

// What the pack log says went in each box: every accepted assign_item_to_box step.
function loggedContents(): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const s of pack.tool_log) {
    if (s.tool !== "assign_item_to_box" || String(s.check).startsWith("rejected")) continue;
    m.set(s.args.box_id, [...(m.get(s.args.box_id) ?? []), s.args.item_id]);
  }
  return m;
}
const packItem = (id: string) => pack.items.find((i: any) => i.id === id);

async function session() {
  const { handle } = await import("../server/server.ts");
  const rev = handle("GET", "/api/review");
  const cookie = rev.headers!["Set-Cookie"].split(";")[0];
  const token = JSON.parse(String(rev.body)).reviewToken;
  return { handle, cookie, token, hdr: { ...JSON_HDR, cookie } };
}

test("each box card lists exactly the items the pack log put in that box (box-fragile-1 = lamps, vases, clocks)", async () => {
  const before = createHash("sha256").update(raw).digest("hex");
  const { handle, cookie } = await session();
  const res = handle("GET", "/api/pack", "", { cookie });
  assert.equal(res.status, 200);
  const view = JSON.parse(String(res.body));
  const logged = loggedContents();
  assert.deepEqual([...logged.keys()].sort(), view.boxes.map((b: any) => b.box_id).sort());
  for (const b of view.boxes) {
    const want = logged.get(b.box_id)!;
    assert.deepEqual(b.lines.map((l: any) => l.source_id), want, b.box_id);
    assert.deepEqual(b.lines.map((l: any) => l.description), want.map((id) => packItem(id).description), b.box_id);
    assert.deepEqual(b.lines.map((l: any) => l.category), want.map((id) => packItem(id).category), b.box_id);
  }
  const fragile = view.boxes.find((b: any) => b.box_id === "box-fragile-1");
  assert.deepEqual(fragile.lines.map((l: any) => l.category), ["Lamp", "Lamp", "Vase", "Vase", "Clock", "Clock"]);
  const standard = view.boxes.find((b: any) => b.box_id === "box-standard-1");
  assert.deepEqual(standard.lines.map((l: any) => l.category), ["Computer keyboard", "Computer keyboard"]);
  // Same as the recorded live practice log.
  assert.deepEqual(fragile.lines.map((l: any) => l.source_id), practice.boxes.find((b: any) => b.box_id === "box-fragile-1").items);
  // Each line is the Review line for the same photo, never the Review line that merely shares the number.
  const runById = new Map(run.items.map((i: any) => [i.id, i]));
  for (const b of view.boxes) for (const l of b.lines) {
    assert.equal((runById.get(l.id) as any).image_id, packItem(l.source_id).image_id, l.source_id);
    assert.equal((runById.get(l.id) as any).description, packItem(l.source_id).description, l.source_id);
  }
  assert.notEqual(fragile.lines[0].id, "item-001");
  assert.deepEqual(fragile.source_items, logged.get("box-fragile-1"));
  // Pad-wrapped furniture is listed as not boxed.
  assert.deepEqual(view.padWrappedLines.map((l: any) => l.category), ["Couch", "Piano", "Bed"]);
  assert.equal(createHash("sha256").update(readFileSync("data/fixtures/pack.json", "utf8")).digest("hex"), before);
  assert.deepEqual(pack.boxes[0].items.slice(0, 1), ["item-001"]);
});

test("box approval follows the right Review lines: approving Review item-001 (a couch) does nothing for the lamp box", async () => {
  const { handle, cookie, token, hdr } = await session();
  let view = JSON.parse(String(handle("GET", "/api/pack", "", { cookie }).body));
  const std = view.boxes.find((b: any) => b.box_id === "box-standard-1");
  const approve = (id: string) => {
    assert.equal(handle("POST", "/api/review/shown", JSON.stringify({ id, reviewToken: token }), hdr).status, 200);
    assert.equal(handle("POST", `/api/review/${id}/approve`, JSON.stringify({ reviewToken: token }), hdr).status, 200);
  };
  approve("item-001");
  view = JSON.parse(String(handle("GET", "/api/pack", "", { cookie }).body));
  assert.equal(view.boxes.find((b: any) => b.box_id === "box-fragile-1").lines[0].status, "draft");
  // The keyboard box needs its own two keyboard lines approved on Review first.
  assert.equal(handle("POST", "/api/pack/box/box-standard-1/approve", JSON.stringify({ reviewToken: token }), hdr).status, 409);
  for (const l of std.lines) approve(l.id);
  assert.equal(handle("POST", "/api/pack/box/box-standard-1/approve", JSON.stringify({ reviewToken: token }), hdr).status, 200);
  view = JSON.parse(String(handle("GET", "/api/pack", "", { cookie }).body));
  const after = view.boxes.find((b: any) => b.box_id === "box-standard-1");
  assert.equal(after.status, "approved");
  assert.deepEqual(after.lines.map((l: any) => [l.category, l.status]), [["Computer keyboard", "approved"], ["Computer keyboard", "approved"]]);
  // Export: the keyboards carry box-standard-1; the couch (Review item-001) is in no box.
  assert.equal(handle("POST", "/api/export/confirm", JSON.stringify({ reviewToken: token }), hdr).status, 200);
  const csv = String(handle("GET", "/api/export.csv", "", { cookie }).body);
  const rows = csv.trim().split("\n").slice(1);
  for (const l of std.lines) assert.match(rows.find((r) => r.startsWith(`${l.id},`)) ?? "", /,box-standard-1,/);
  assert.doesNotMatch(rows.find((r) => r.startsWith("item-001,")) ?? "", /box-/);
});
