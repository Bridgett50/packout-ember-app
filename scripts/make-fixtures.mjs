// Builds MOCK fixtures for the Job, Run, Review, Pack, Export, and Trace screens from photos/manifest.csv. Deterministic. No AI calls. (data/fixtures/claim.json for Customer & Claim is hand-written MOCK data and is not touched here.)
// Every value here is either copied from the Open Images / Flickr CC BY 2.0 label or a fixed mock value.
// Nothing in these files is Muse Ember output, and the screens label them MOCK.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";

const rows = readFileSync("photos/manifest.csv", "utf8").trim().split("\n").map(parse);
const H = Object.fromEntries(rows[0].map((h, i) => [h, i]));
const photos = rows.slice(1).map((r) => ({ file: r[H.file], image_id: r[H.image_id], label: r[H.label] }));
const tuneIds = new Set(readFileSync("data/splits/tune.txt", "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#")));
const tunePhotos = photos.filter((p) => tuneIds.has(p.image_id));
const damagedPhotos = photos.filter((p) => p.file.startsWith("photos/damaged/"));
// MOCK UI pool: Open Images only from the tune split (never holdout). Damaged-room photos are a separate room-damage-type set, not in the item-label holdout.
const fixturePhotos = [...tunePhotos, ...damagedPhotos];

const ROOMS = {
  Kitchen: ["Refrigerator", "Oven", "Microwave oven", "Toaster", "Kettle", "Blender", "Coffeemaker", "Teapot", "Mug", "Cabinetry", "Wine glass"],
  "Living room": ["Couch", "Television", "Coffee table", "Lamp", "Piano", "Guitar", "Clock", "Picture frame", "Vase", "Houseplant", "Bookcase", "Ceiling fan", "Sofa bed", "Pillow", "Mirror"],
  Bedroom: ["Bed", "Nightstand", "Chest of drawers"],
  Office: ["Laptop", "Computer monitor", "Computer keyboard", "Printer", "Desk", "Chair", "Stool", "Table"],
  Laundry: ["Washing machine"],
  "Affected rooms": ["Fire damage", "Smoke damage", "Flood damage", "Water damage"],
};
const ELECTRONICS = new Set(["Television", "Laptop", "Computer monitor", "Computer keyboard", "Printer", "Microwave oven", "Refrigerator", "Oven", "Toaster", "Kettle", "Blender", "Coffeemaker", "Washing machine", "Ceiling fan", "Lamp"]);
const FRAGILE = new Set(["Vase", "Mirror", "Picture frame", "Wine glass", "Mug", "Teapot", "Lamp", "Television", "Computer monitor", "Clock"]);
const HIGH_VALUE = new Set(["Piano", "Television", "Laptop", "Guitar", "Refrigerator"]);
const roomOf = (label) => Object.entries(ROOMS).find(([, l]) => l.includes(label))?.[0] ?? "Other";
const mockConfidence = (id) => 0.55 + (parseInt(createHash("sha256").update(id).digest("hex").slice(0, 4), 16) % 45) / 100;
const MOCK = { mock: true, label: "MOCK fixture for UI testing. Derived from Open Images and Flickr CC BY 2.0 labels. Not Muse Ember output." };

mkdirSync("data/fixtures", { recursive: true });
const rooms = Object.keys(ROOMS).concat("Other");
writeFileSync("data/fixtures/job.json", JSON.stringify({ ...MOCK, job: { name: "Demo job (MOCK)", rooms: rooms.map((r) => ({ name: r, photos: fixturePhotos.filter((p) => roomOf(p.label) === r).map((p) => p.file) })).filter((r) => r.photos.length) } }, null, 2) + "\n");

const samplePhotos = [
  ...tunePhotos.slice(0, 40),
  ...damagedPhotos.slice(0, 8),
];
const items = samplePhotos.map((p, i) => {
  const confidence = Math.round(mockConfidence(p.image_id) * 100) / 100;
  const high_value = HIGH_VALUE.has(p.label);
  const isDamaged = p.file.startsWith("photos/damaged/");
  return {
    id: `item-${String(i + 1).padStart(3, "0")}`, photo: p.file, room: roomOf(p.label),
    description: `MOCK draft: ${p.label.toLowerCase()}`, category: p.label, brand: null, model: null, serial_number: null,
    condition_observed: isDamaged ? `MOCK: ${p.label.toLowerCase()} visible` : "MOCK: not assessed", damage_notes: isDamaged ? `MOCK: ${p.label.toLowerCase()} sample frame` : null,
    fragile: FRAGILE.has(p.label), electronics: ELECTRONICS.has(p.label), high_value, confidence,
    needs_review: confidence < 0.7 || high_value || isDamaged,
    review_reason: high_value ? "High-value item: a person confirms every field" : isDamaged ? "Damaged-room sample: a person checks condition" : confidence < 0.7 ? "Low confidence" : null,
    status: "draft",
  };
});
writeFileSync("data/fixtures/run.json", JSON.stringify({ ...MOCK, batch_size: 8, photos_total: photos.length, items }, null, 2) + "\n");

const living = items.filter((i) => i.room === "Living room").slice(0, 6);
const pack = [
  { step: 1, tool: "list_items", args: { room: "Living room" }, result: `${living.length} approved items`, check: "ok" },
  { step: 2, tool: "create_box", args: { box_id: "LR-01", size: "medium", fragile: true }, result: "box LR-01 created", check: "ok" },
  ...living.slice(0, 3).map((it, k) => ({ step: 3 + k, tool: "assign_item_to_box", args: { item_id: it.id, box_id: "LR-01" }, result: `${it.category} in LR-01`, check: "ok" })),
  { step: 6, tool: "assign_item_to_box", args: { item_id: living[0]?.id, box_id: "LR-02" }, result: "rejected", check: "rejected: item is already in LR-01 (one item, one box)" },
  { step: 7, tool: "flag_missing_info", args: { item_id: living.find((i) => i.electronics)?.id ?? living[0]?.id, field: "serial_number" }, result: "flagged for a serial photo", check: "ok" },
  { step: 8, tool: "write_room_summary", args: { room: "Living room" }, result: "MOCK summary text", check: "ok" },
];
// Boxes proposed by the (MOCK) tool log. A person approves each box on the Pack screen before it is final.
const boxes = [{ box_id: "LR-01", size: "medium", fragile: true, items: living.slice(0, 3).map((it) => it.id) }];
writeFileSync("data/fixtures/pack.json", JSON.stringify({ ...MOCK, room: "Living room", tool_log: pack, boxes }, null, 2) + "\n");

// Synthetic token counts for the Trace screen layout only. They are NOT measurements and are excluded from spend totals.
const trace = items.slice(0, 6).map((it, k) => ({ time: "MOCK", feature: k < 5 ? "item_draft" : "pack_agent", model: "muse-ember-1.0", reasoning_effort: k < 5 ? "minimal" : "low", input_tokens: 0, cached_tokens: 0, output_tokens: 0, reasoning_tokens: 0, cost_usd: 0, prompt_file: k < 5 ? "prompts/item-draft.md" : "prompts/pack-agent.md", prompt_sha256: "MOCK", response_id: `MOCK-${k + 1}` }));
writeFileSync("data/fixtures/trace.json", JSON.stringify({ ...MOCK, note: "Zero tokens and $0: no Muse Ember call has been made yet. Real entries come from trace/ledger.jsonl.", entries: trace }, null, 2) + "\n");
console.log(`fixtures: ${items.length} items, ${pack.length} tool steps, ${trace.length} trace rows`);

function parse(line) {
  const o = []; let c = ""; let s = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (s) { if (ch === '"' && line[i + 1] === '"') { c += '"'; i++; } else if (ch === '"') s = false; else c += ch; }
    else if (ch === '"') s = true; else if (ch === ",") { o.push(c); c = ""; } else c += ch;
  }
  o.push(c); return o;
}
