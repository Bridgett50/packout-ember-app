// Builds the open-license demo photo set from Open Images V7 (validation split).
// No client photos. Each image's own license field must be CC BY 2.0; author and source are recorded.
// Usage: node scripts/source-photos.mjs <open-images-metadata-dir> [count=200]
// Full-size downloads go to RAW_DIR (default ../oi-raw, outside the repo); only resized copies enter photos/.
// Metadata files (download once, outside the repo):
//   https://storage.googleapis.com/openimages/2018_04/validation/validation-images-with-rotation.csv
//   https://storage.googleapis.com/openimages/v7/oidv7-val-annotations-human-imagelabels.csv
//   https://storage.googleapis.com/openimages/v7/oidv7-class-descriptions.csv
// Images: https://s3.amazonaws.com/open-images-dataset/validation/<ImageID>.jpg (Open Images CVDF mirror)
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

const [metaDir, countArg] = process.argv.slice(2);
if (!metaDir) throw new Error("usage: node scripts/source-photos.mjs <metadata-dir> [count]");
const COUNT = Number(countArg || 200);
const LICENSE = "https://creativecommons.org/licenses/by/2.0/";
const HOUSEHOLD = ["Chair", "Table", "Couch", "Bed", "Lamp", "Television", "Microwave oven", "Refrigerator", "Oven", "Toaster",
  "Laptop", "Computer monitor", "Computer keyboard", "Bookcase", "Vase", "Mug", "Coffee table", "Clock", "Picture frame", "Mirror",
  "Pillow", "Teapot", "Piano", "Guitar", "Washing machine", "Ceiling fan", "Wine glass", "Kettle", "Blender", "Coffeemaker",
  "Printer", "Desk", "Chest of drawers", "Nightstand", "Houseplant", "Sofa bed", "Stool", "Cabinetry"];
// Off-topic or personal content is excluded: people, food, animals, vehicles, screens with text.
const PEOPLE = ["Person", "Man", "Woman", "Boy", "Girl", "Human face", "Human head", "Human body", "Human hand", "Human", "Face",
  "Smile", "Hair", "Clothing", "Crowd", "Team", "Event", "Fashion", "Food", "Dish", "Cuisine", "Recipe", "Ingredient", "Animal",
  "Dog", "Cat", "Mammal", "Carnivore", "Vehicle", "Car", "Land vehicle", "Text", "Font", "Screenshot", "Poster", "Drink", "Alcohol"];

const csv = (f) => readFileSync(join(metaDir, f), "utf8").split("\n").filter(Boolean).map(parse);
const classes = new Map(csv("oidv7-class-descriptions.csv").slice(1).map(([id, name]) => [id, name]));
const nameToId = new Map([...classes].map(([id, n]) => [n, id]));
const wanted = new Map(HOUSEHOLD.filter((n) => nameToId.has(n)).map((n) => [nameToId.get(n), n]));
const peopleIds = new Set(PEOPLE.map((n) => nameToId.get(n)).filter(Boolean));

const positives = new Map(); // ImageID -> Set(household names)
const hasPeople = new Set();
for (const [img, , label, conf] of csv("oidv7-val-annotations-human-imagelabels.csv").slice(1)) {
  if (conf !== "1") continue;
  if (peopleIds.has(label)) hasPeople.add(img);
  if (wanted.has(label)) { if (!positives.has(img)) positives.set(img, new Set()); positives.get(img).add(wanted.get(label)); }
}
const rows = csv("validation-images-with-rotation.csv");
const H = Object.fromEntries(rows[0].map((h, i) => [h, i]));
const meta = new Map(rows.slice(1).map((r) => [r[H.ImageID], r]));

// Eligible: human-verified household label, no people labels, CC BY 2.0, no rotation. Round-robin by class, sorted by ID.
const excluded = new Set(existsSync("photos/excluded.txt") ? readFileSync("photos/excluded.txt", "utf8").split("\n").filter((l) => l && !l.startsWith("#")).map((l) => l.split("\t")[0]) : []);
const byClass = new Map();
for (const [img, names] of [...positives].sort(([a], [b]) => a.localeCompare(b))) {
  const m = meta.get(img);
  if (!m || excluded.has(img) || hasPeople.has(img) || m[H.License] !== LICENSE || (m[H.Rotation] && m[H.Rotation] !== "0" && m[H.Rotation] !== "0.0")) continue;
  const primary = [...names].sort()[0];
  if (!byClass.has(primary)) byClass.set(primary, []);
  byClass.get(primary).push({ img, names: [...names].sort(), m });
}
const picked = [];
for (let round = 0; picked.length < COUNT; round++) {
  let added = false;
  for (const name of [...byClass.keys()].sort()) {
    const list = byClass.get(name);
    if (list[round] && picked.length < COUNT) { picked.push({ ...list[round], primary: name }); added = true; }
  }
  if (!added) break;
}

const RAW_DIR = process.env.RAW_DIR || "../oi-raw";
mkdirSync(RAW_DIR, { recursive: true });
mkdirSync("photos/openimages", { recursive: true });
const out = [];
for (const p of picked) {
  const raw = `${RAW_DIR}/${p.img}.jpg`;
  const file = `photos/openimages/${p.img}.jpg`;
  if (!existsSync(raw)) execFileSync("curl", ["-sSfL", "-o", raw, `https://s3.amazonaws.com/open-images-dataset/validation/${p.img}.jpg`]);
  if (!existsSync(file)) execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-i", raw, "-vf", "scale='if(gt(iw,ih),512,-2)':'if(gt(iw,ih),-2,512)'", "-q:v", "4", file]);
  out.push({ file, image_id: p.img, label: p.primary, all_labels: p.names.join("|"), license_url: p.m[H.License], author: p.m[H.Author], author_profile_url: p.m[H.AuthorProfileURL], landing_url: p.m[H.OriginalLandingURL], title: p.m[H.Title], source_dataset: "Open Images V7 validation (human-verified image-level labels, CC BY 4.0 annotations by Google LLC)" });
}
const cols = ["file", "image_id", "label", "all_labels", "license_url", "author", "author_profile_url", "landing_url", "title", "source_dataset"];
writeFileSync("photos/manifest.csv", [cols.join(","), ...out.map((r) => cols.map((c) => q(r[c])).join(","))].join("\n") + "\n");
writeFileSync("photos/ATTRIBUTION.md", [
  "# Photo attribution",
  "",
  "These demo photos come from the Open Images Dataset V7 (validation split). Open Images states that its images are listed as having a CC BY 2.0 license and asks users to verify each image's license; this repo keeps only images whose own license field is CC BY 2.0 (https://creativecommons.org/licenses/by/2.0/). Images were resized to 512 px on the long edge; no other changes. Labels are Open Images human-verified image-level labels (annotations CC BY 4.0, Google LLC). Images with people, food, or screen-text content were excluded, along with any image whose Flickr page did not show CC BY 2.0 when checked (see photos/excluded.txt and photos/license-check.tsv). No client photos are used anywhere in this project.",
  "",
  "Source: https://storage.googleapis.com/openimages/web/factsfigures_v7.html",
  "",
  ...out.map((r) => `- ${r.image_id}: "${r.title || "untitled"}" by ${r.author}, ${r.landing_url}, CC BY 2.0. Label: ${r.label}.`),
  "",
].join("\n"));
console.log(`picked ${out.length} photos across ${new Set(out.map((r) => r.label)).size} classes`);

function q(v = "") { v = String(v); return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; }
function parse(line) {
  const o = []; let c = ""; let s = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (s) { if (ch === '"' && line[i + 1] === '"') { c += '"'; i++; } else if (ch === '"') s = false; else c += ch; }
    else if (ch === '"') s = true; else if (ch === ",") { o.push(c); c = ""; } else c += ch;
  }
  o.push(c.replace(/\r$/, "")); return o;
}
