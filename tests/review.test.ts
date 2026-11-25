// R9 tests: no line or box becomes approved unless a person was shown it; no bulk "approve all"; export only approved lines.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ReviewState, ApprovalError } from "../server/review.ts";
import { toCsv } from "../server/export.ts";

const run = JSON.parse(readFileSync("data/fixtures/run.json", "utf8"));
const pack = JSON.parse(readFileSync("data/fixtures/pack.json", "utf8"));
const items = run.items;
const confident = items.filter((i: any) => !i.needs_review);
const closer = items.filter((i: any) => i.needs_review);
const box = pack.boxes[0];

test("a line that was never shown cannot be approved, alone or in a list", () => {
  const r = new ReviewState();
  assert.throws(() => r.decide(items[0], "approve"), ApprovalError);
  assert.throws(() => r.approveListed([confident[0].id], items), ApprovalError);
  assert.equal(r.status(items[0].id), "draft");
});

test("listed approval takes only shown, confident lines; a line that needs a closer look refuses the whole list", () => {
  const r = new ReviewState();
  r.markShown(items);
  assert.ok(closer.length > 0 && confident.length > 1);
  assert.throws(() => r.approveListed([confident[0].id, closer[0].id], items), ApprovalError);
  assert.equal(r.status(confident[0].id), "draft"); // nothing approved when the list is refused
  assert.throws(() => r.approveListed([], items), ApprovalError);
  assert.throws(() => r.approveListed(["item-999"], items), ApprovalError);
  r.approveListed([confident[0].id], items);
  assert.equal(r.status(confident[0].id), "approved");
});

test("a box is final only after its own approval, which needs every line approved and the box shown", () => {
  const r = new ReviewState();
  r.markShown(items);
  assert.throws(() => r.approveBox(box), ApprovalError); // not shown on Pack
  r.markBoxesShown(pack.boxes);
  assert.throws(() => r.approveBox(box), ApprovalError); // lines not approved
  for (const id of box.items) r.decide(items.find((i: any) => i.id === id), "approve");
  r.approveBox(box);
  assert.equal(r.boxStatus(box.box_id), "approved");
  r.decide(items.find((i: any) => i.id === box.items[0]), "reject");
  assert.equal(r.boxStatus(box.box_id), "draft"); // rejecting a line takes back the box approval
});

test("export holds approved lines only; box_id is blank until the box is approved", () => {
  const r = new ReviewState();
  r.markShown(items);
  r.markBoxesShown(pack.boxes);
  for (const id of box.items) r.decide(items.find((i: any) => i.id === id), "approve");
  const other = items.find((i: any) => !box.items.includes(i.id));
  r.decide(other, "reject");
  let rows = r.exportRows(items, pack.boxes);
  assert.deepEqual(rows.map((x) => x.id).sort(), [...box.items].sort());
  assert.ok(rows.every((x) => x.box_id === ""));
  r.approveBox(box);
  rows = r.exportRows(items, pack.boxes);
  assert.ok(rows.every((x) => x.box_id === box.box_id));
  const csv = toCsv(rows as any);
  assert.match(csv.split("\n")[0], /,status,box_id$/);
  assert.doesNotMatch(csv, new RegExp(`\\n${other.id},`));
});

test("server: no approve-all route; review lists every line; approvals before listing are refused", async () => {
  const { handle } = await import("../server/server.ts");
  assert.equal(handle("POST", "/api/review/approve-confident").status, 404);
  assert.equal(handle("POST", `/api/review/${confident[0].id}/approve`).status, 409); // not listed yet
  assert.equal(handle("POST", `/api/pack/box/${box.box_id}/approve`).status, 409);
  const listed = JSON.parse(String(handle("GET", "/api/review").body));
  assert.equal(listed.items.length, items.length);
  assert.equal(handle("POST", "/api/review/approve-listed", JSON.stringify({ ids: [closer[0].id] })).status, 409);
  assert.equal(handle("POST", "/api/review/approve-listed", JSON.stringify({ ids: [confident[1].id] })).status, 200);
  const csv = String(handle("GET", "/api/export.csv").body);
  assert.equal(csv.trim().split("\n").length, 2); // header + the one approved line
});
