// R6: open-license photos only, every one attributed. Read-only.
import { read, exists, listDir, report } from "./lib.mjs";

const problems = [];
const LICENSE = "https://creativecommons.org/licenses/by/2.0/";
if (!exists("photos/manifest.csv")) {
  report("check-photos (R6 open-license photos)", ["photos/manifest.csv is missing"]);
} else {
  const lines = read("photos/manifest.csv").trim().split("\n");
  const header = parseCsvLine(lines[0]);
  const need = ["file", "image_id", "label", "license_url", "author", "author_profile_url", "landing_url", "source_dataset"];
  for (const n of need) if (!header.includes(n)) problems.push(`manifest header missing column ${n}`);
  const idx = Object.fromEntries(header.map((h, i) => [h, i]));
  const files = new Set();
  const attribution = exists("photos/ATTRIBUTION.md") ? read("photos/ATTRIBUTION.md") : "";
  if (!attribution) problems.push("photos/ATTRIBUTION.md is missing");
  lines.slice(1).forEach((l, n) => {
    const r = parseCsvLine(l);
    const row = n + 2;
    if (r[idx.license_url] !== LICENSE) problems.push(`manifest row ${row}: license is not CC BY 2.0 (${r[idx.license_url]})`);
    if (!r[idx.author]) problems.push(`manifest row ${row}: author missing`);
    if (!/^https:\/\/www\.flickr\.com\//.test(r[idx.landing_url] || "")) problems.push(`manifest row ${row}: landing_url missing`);
    if (!exists(r[idx.file])) problems.push(`manifest row ${row}: file ${r[idx.file]} not found`);
    if (attribution && !attribution.includes(r[idx.image_id])) problems.push(`ATTRIBUTION.md does not credit ${r[idx.image_id]}`);
    // R16: the credit line for this photo must name the photographer.
    const creditLine = attribution.split("\n").find((line) => line.includes(r[idx.image_id])) || "";
    if (attribution && r[idx.author] && creditLine && !creditLine.includes(r[idx.author])) {
      problems.push(`ATTRIBUTION.md does not name the photographer (${r[idx.author]}) for ${r[idx.image_id]}`);
    }
    files.add(r[idx.file]);
  });
  // One Flickr owner id maps to one credited display name.
  const ownerAlias = new Map();
  const ownerName = new Map();
  if (exists("photos/flickr-owners.tsv")) {
    for (const line of read("photos/flickr-owners.tsv").split("\n")) {
      if (!line || line.startsWith("#")) continue;
      const [nsid, alias, display] = line.split("\t");
      if (!nsid || !display) continue;
      ownerAlias.set(nsid.toLowerCase(), nsid);
      if (alias) ownerAlias.set(alias.toLowerCase(), nsid);
      ownerName.set(nsid, display);
    }
  }
  const ownerToken = (url) => {
    const m = String(url || "").match(/flickr\.com\/(?:photos|people)\/([^/?#]+)/i);
    return m ? decodeURIComponent(m[1]) : "";
  };
  const namesByOwner = new Map();
  lines.slice(1).forEach((l) => {
    const r = parseCsvLine(l);
    const token = ownerToken(r[idx.author_profile_url]) || ownerToken(r[idx.landing_url]);
    if (!token) return;
    const owner = ownerAlias.get(token.toLowerCase()) || token;
    if (!namesByOwner.has(owner)) namesByOwner.set(owner, new Set());
    if (r[idx.author]) namesByOwner.get(owner).add(r[idx.author]);
    const expected = ownerName.get(owner);
    if (expected && r[idx.author] && r[idx.author] !== expected) {
      problems.push(`${r[idx.image_id]}: credited as ${r[idx.author]}, Flickr display name is ${expected}`);
    }
  });
  for (const [owner, names] of namesByOwner) {
    if (names.size > 1) problems.push(`Flickr owner ${owner} is credited under more than one name (${[...names].join(", ")})`);
  }
  // Each photo's Flickr landing page must have shown CC BY 2.0 when checked (photos/license-check.tsv).
  const verified = new Set(exists("photos/license-check.tsv") ? read("photos/license-check.tsv").split("\n").filter((l) => l && !l.startsWith("#")).map((l) => l.split("\t")).filter((p) => p[1] === "CC-BY-2.0").map((p) => p[0]) : []);
  if (verified.size === 0) problems.push("photos/license-check.tsv is missing or has no verified rows");
  for (const l of lines.slice(1)) { const id = parseCsvLine(l)[idx.image_id]; if (!verified.has(id)) problems.push(`${id}: license not verified on its Flickr page`); }
  // Each photo must also be on photos/reviewed.txt: looked at at full size and kept under the R6 home-contents policy.
  const reviewed = new Set(exists("photos/reviewed.txt") ? read("photos/reviewed.txt").split("\n").filter((l) => l && !l.startsWith("#")) : []);
  for (const l of lines.slice(1)) { const id = parseCsvLine(l)[idx.image_id]; if (!reviewed.has(id)) problems.push(`${id}: not on photos/reviewed.txt (visual review)`); }
  const excludedIds = new Set(exists("photos/excluded.txt") ? read("photos/excluded.txt").split("\n").filter((l) => l && !l.startsWith("#")).map((l) => l.split("\t")[0]) : []);
  for (const l of lines.slice(1)) { const id = parseCsvLine(l)[idx.image_id]; if (excludedIds.has(id)) problems.push(`${id}: is on photos/excluded.txt but still in the manifest`); }
  // photos/review-log.tsv is the full-size review evidence: every manifest photo must be a keep, and a drop must not be in the manifest.
  const logLines = exists("photos/review-log.tsv") ? read("photos/review-log.tsv").split("\n").filter((l) => l && !l.startsWith("#")).map((l) => l.split("\t")) : [];
  if (logLines.length === 0) problems.push("photos/review-log.tsv is missing or has no review rows");
  const log = new Map(logLines.map((p) => [p[0], p[1]]));
  for (const l of lines.slice(1)) {
    const id = parseCsvLine(l)[idx.image_id];
    const v = log.get(id);
    if (!v) problems.push(`${id}: not in photos/review-log.tsv`);
    else if (v !== "keep") problems.push(`${id}: review-log verdict is ${v}, but the photo is still in the manifest`);
  }
  for (const [id, v] of log) if (v === "keep" && !lines.slice(1).some((l) => parseCsvLine(l)[idx.image_id] === id)) problems.push(`${id}: review-log says keep, but it is not in the manifest`);
  const onDisk = listDir("photos").filter((f) => /\.(jpe?g|png|webp|heic)$/i.test(f));
  for (const f of onDisk) if (!files.has(f)) problems.push(`${f} is not in the manifest (possible client photo)`);
  for (const f of listDir(".").filter((f) => /\.(jpe?g|png|webp|heic)$/i.test(f) && !f.startsWith("photos/") && !f.startsWith("node_modules/") && !f.startsWith("web/dist/") && !f.startsWith("web/node_modules/")))
    problems.push(`${f}: image outside photos/ (all images must be in the attributed set)`);
  report("check-photos (R6 open-license photos)", problems, [`${files.size} manifest photo(s), ${onDisk.length} image file(s) on disk`]);
}

function parseCsvLine(line) {
  const out = []; let cur = ""; let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true; else if (c === ",") { out.push(cur); cur = ""; } else cur += c;
  }
  out.push(cur); return out;
}
