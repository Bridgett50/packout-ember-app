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
// Household contents a packout crew inventories. Gate 1 review: drink vessels (mugs, wine glasses, teapots), screens
// (TVs, monitors, laptops) and mirrors were dropped as primary classes because their photos often showed drinks,
// readable screen text, people on screens, or car mirrors.
const HOUSEHOLD = ["Chair", "Table", "Couch", "Bed", "Lamp", "Microwave oven", "Refrigerator", "Oven", "Toaster",
  "Computer keyboard", "Bookcase", "Vase", "Coffee table", "Clock", "Picture frame",
  "Pillow", "Piano", "Guitar", "Washing machine", "Ceiling fan", "Kettle", "Blender", "Coffeemaker",
  "Printer", "Desk", "Chest of drawers", "Nightstand", "Houseplant", "Sofa bed", "Stool", "Cabinetry"];
// Off-topic or personal content is excluded by any human-verified label: people and body parts, food and drink,
// animals, vehicles and car parts, gambling, toys, and screens or signs with text.
const EXCLUDE_LABELS = ["Person", "Man", "Woman", "Boy", "Girl", "Human", "Face", "Smile", "Hair", "Clothing", "Crowd", "Team",
  "Event", "Fashion", "Selfie", "Portrait", "Human face", "Human head", "Human body", "Human hand", "Human arm", "Human leg",
  "Human foot", "Human ear", "Human eye", "Human mouth", "Human nose", "Human hair", "Human skin", "Leg", "Arm", "Finger", "Foot",
  "Food", "Dish", "Cuisine", "Recipe", "Ingredient", "Drink", "Alcohol", "Alcoholic beverage", "Distilled beverage", "Liqueur",
  "Wine", "Wine bottle", "Wine glass", "Beer", "Cocktail", "Champagne", "Juice", "Tea", "Coffee cup", "Teacup", "Cup", "Mug",
  "Saucer", "Drinkware", "Barware", "Stemware", "Glass", "Bottle", "Glass bottle", "Egg", "Meat", "Ham", "Pork", "Fruit",
  "Vegetable", "Produce", "Snack", "Baked goods", "Dessert", "Cake", "Bread", "Cheese", "Breakfast", "Brunch", "Lunch", "Dinner",
  "Meal", "Fast food", "Junk food", "Plate", "Bowl", "Tableware", "Serveware",
  "Animal", "Pet", "Dog", "Dog breed", "Cat", "Mammal", "Carnivore", "Bird", "Fish", "Horse",
  "Vehicle", "Car", "Land vehicle", "Auto part", "Automotive mirror", "Automotive side-view mirror", "Rear-view mirror",
  "Gambling", "Casino", "Poker", "Card game", "Toy", "Stuffed toy", "Teddy bear",
  "Text", "Font", "Screenshot", "Poster", "Signage", "Banner", "Advertising", "Logo", "Website", "Web page", "Software",
  "Computer program", "Operating system", "Display device", "Mobile phone", "Telephone", "Television", "Computer monitor", "Laptop"];

const csv = (f) => readFileSync(join(metaDir, f), "utf8").split("\n").filter(Boolean).map(parse);
const classes = new Map(csv("oidv7-class-descriptions.csv").slice(1).map(([id, name]) => [id, name]));
const nameToId = new Map([...classes].map(([id, n]) => [n, id]));
const wanted = new Map(HOUSEHOLD.filter((n) => nameToId.has(n)).map((n) => [nameToId.get(n), n]));
const peopleIds = new Set(EXCLUDE_LABELS.map((n) => nameToId.get(n)).filter(Boolean));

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
// photos/reviewed.txt, when present, lists the photos that were looked at at full size and kept. Only those can be picked.
const reviewed = existsSync("photos/reviewed.txt") ? new Set(readFileSync("photos/reviewed.txt", "utf8").split("\n").filter((l) => l && !l.startsWith("#"))) : null;
const byClass = new Map();
for (const [img, names] of [...positives].sort(([a], [b]) => a.localeCompare(b))) {
  const m = meta.get(img);
  if (!m || excluded.has(img) || (reviewed && !reviewed.has(img)) || hasPeople.has(img) || m[H.License] !== LICENSE || (m[H.Rotation] && m[H.Rotation] !== "0" && m[H.Rotation] !== "0.0")) continue;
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
  "These demo photos come from the Open Images Dataset V7 (validation split). Open Images states that its images are listed as having a CC BY 2.0 license and asks users to verify each image's license; this repo keeps only images whose own license field is CC BY 2.0 (https://creativecommons.org/licenses/by/2.0/). Images were resized to 512 px on the long edge; no other changes. Labels are Open Images human-verified image-level labels (annotations CC BY 4.0, Google LLC). The set is for a home-contents inventory. Photo curation was screened at full size by Grok Bot as a dev-time tool (see photos/review-log.tsv); Muse Ember is the only model used in the product/run path. A photo is excluded if it shows any of: real people or body parts (photos of people, and posters, portraits, magazine covers, or plaques that show a person, count as people); food or drink as the subject or visible in containers; flowers in water or vases with liquid (potted plants in soil may stay); live animals, or a picture of an animal; vehicles, real or toy (cars, bikes); readable personal or sign text (handwriting, notes, whiteboards, signs, price stickers, watermarks, posters with words, screens that are on, engraved inscriptions, gift cards, posted papers, hang tags, plant tags, stakes, or labels, product packaging marketing text, any paper documents (including in the background or seen through windows), and media covers or titles); image overlays of any kind (including added borders, rounded-corner frames, and vignettes); decorative animal or person patterns, and figurines, on household objects (painted animals or people on pottery, embroidered animals, stuffed-animal toys, towel animals). Floral and geometric patterns may stay. Brand names, model numbers, and control labels on appliances and equipment, maker's marks on furniture, and keyboard legends are allowed. Reasons for exclusions are in photos/excluded.txt. Images whose Flickr page did not show CC BY 2.0 when checked are also excluded (photos/license-check.tsv). No client photos are used anywhere in this project.",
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
