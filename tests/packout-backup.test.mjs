// PWA items backup test with plain stubs. No browser, no network.
// Proves the backup file the phone app downloads and restores: a backup
// round trips, restore never overwrites an item already on the device,
// repeats inside one backup are added once, and a bad file is refused whole.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const src = readFileSync(new URL("../web/public/packout/app.js", import.meta.url), "utf8");
function load() {
  const els = {};
  const el = (id) => (els[id] ??= { id, innerHTML: "", textContent: "", style: {},
    addEventListener() {}, click() {}, remove() {}, scrollIntoView() {} });
  const store = new Map();
  const ctx = {
    console, URL, Blob, Date, Math, JSON, Promise, Number, String, Array, Object,
    setTimeout, confirm: () => true,
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
    document: { getElementById: el, querySelectorAll: () => [], addEventListener() {},
      createElement: () => el("made"), body: { appendChild() {} } },
    navigator: { onLine: true }, location: { protocol: "file:" },
  };
  ctx.window = { addEventListener() {}, scrollTo() {}, crypto: undefined };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(src + `
    ;globalThis.__t = { buildBackup, parseBackup, restoreBackup,
      setItems: function (v) { items = v; }, getItems: function () { return items; } };`, ctx);
  return ctx.__t;
}
const t = load();
const item = (id, name) => ({ id, name: name || ("Item " + id), sample: false, quantity: 1,
  photoNames: [], paid: { status: "Unknown", amount: null } });

test("backup round trips: build, parse, restore into an empty device", () => {
  t.setItems([item("A1"), item("A2")]);
  const text = t.buildBackup();
  const parsed = JSON.parse(text);
  assert.equal(parsed.kind, "packout-items-backup");
  assert.equal(parsed.itemCount, 2);
  t.setItems([]);
  const r = t.restoreBackup(text);
  assert.deepEqual([r.added, r.skipped], [2, 0]);
  assert.deepEqual(t.getItems().map((i) => i.id), ["A1", "A2"]);
});

test("restore never overwrites: the copy already on the device stands", () => {
  t.setItems([item("A1", "Edited on this device")]);
  const backup = JSON.stringify({ kind: "packout-items-backup", version: 1,
    items: [item("A1", "Older backup copy"), item("A3")] });
  const r = t.restoreBackup(backup);
  assert.deepEqual([r.added, r.skipped], [1, 1]);
  assert.equal(t.getItems().find((i) => i.id === "A1").name, "Edited on this device");
});

test("a repeated id inside one backup is added once, and restoring twice adds nothing", () => {
  t.setItems([]);
  const backup = JSON.stringify({ kind: "packout-items-backup", version: 1,
    items: [item("B1"), item("B1", "Second copy in same file")] });
  { const r = t.restoreBackup(backup); assert.deepEqual([r.added, r.skipped], [1, 1]); }
  { const r = t.restoreBackup(backup); assert.deepEqual([r.added, r.skipped], [0, 2]); }
  assert.equal(t.getItems().length, 1);
});

test("bad backups are refused whole, nothing half loads", () => {
  t.setItems([item("KEEP")]);
  for (const bad of ["not json", "{}", JSON.stringify({ kind: "other", version: 1, items: [] }),
                     JSON.stringify({ kind: "packout-items-backup", version: 2, items: [] }),
                     JSON.stringify({ kind: "packout-items-backup", version: 1, items: [{ name: "No id" }] })])
    assert.throws(() => t.restoreBackup(bad), /Nothing was restored/);
  assert.deepEqual(t.getItems().map((i) => i.id), ["KEEP"]);
});
