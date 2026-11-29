// R10: seven core hackathon screens plus the launch screens, 41 App Map screens in all. Read-only.
// Checks: the seven core files and their nav labels; every App Map number 1-41 has a destination in
// web/src/launch/registry.tsx; every launch component is exported by its screen file and shows a
// Works now / Not connected yet label (<Honest>); and the outside services that are not connected say so.
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { listDir, read, report } from "./lib.mjs";

// File name in web/src/screens/ -> label that App.tsx navigation must list.
const SEVEN = [["Job", "Job"], ["CustomerClaim", "Customer & Claim"], ["Run", "Run"], ["Review", "Review"], ["Pack", "Pack"], ["Export", "Export"], ["Trace", "Trace"]];
// [file, phrase] pairs: each outside service that is not connected must keep its plain note on screen.
export const REQUIRED_NOT_CONNECTED = [
  ["web/src/launch/screens/Signing.tsx", "Email one-time codes and IP capture"],
  ["web/src/launch/screens/Packages.tsx", "send from your verified business mailbox"],
  ["web/src/launch/screens/Admin.tsx", "Live card billing"],
  ["web/src/launch/screens/Admin.tsx", "until hosted sign-in is connected"],
  ["web/src/launch/screens/Portals.tsx", "until a hosted database is connected"],
  ["web/src/launch/screens/Portals.tsx", "In-app messages are not connected yet"],
  ["web/src/launch/screens/Money.tsx", "Customer pickup"],
  ["web/src/launch/screens/Programs.tsx", "Freddie Mac Form 1013 stays disabled"],
];

/**
 * Pure check. `override` replaces file text by path (used by tests); `registry` replaces registry.tsx.
 * @param {{ registry?: string, override?: Record<string, string> }} [opts]
 */
export function screenProblems(opts = {}) {
  const { registry, override = {} } = opts;
  const src = (f) => (f in override ? override[f] : read(f));
  const problems = [];
  const notes = [];
  const screens = listDir("web/src/screens").filter((f) => f.endsWith(".tsx")).map((f) => f.split("/").pop().replace(".tsx", ""));
  const files = SEVEN.map(([f]) => f);
  for (const f of files) if (!screens.includes(f)) problems.push(`missing core screen ${f}`);
  for (const s of screens) if (!files.includes(s)) problems.push(`extra file in web/src/screens: ${s} (launch screens belong in web/src/launch/screens)`);
  const app = src("web/src/App.tsx");
  for (const [, label] of SEVEN) if (!app.includes(`"${label}"`)) problems.push(`App.tsx navigation does not list ${label}`);

  const reg = registry ?? src("web/src/launch/registry.tsx");
  const imports = new Map();
  for (const m of reg.matchAll(/import \{([^}]+)\} from "\.\/screens\/(\w+)\.tsx"/g)) {
    for (const name of m[1].split(",").map((s) => s.trim()).filter(Boolean)) imports.set(name, `web/src/launch/screens/${m[2]}.tsx`);
  }
  const entries = [...reg.matchAll(/\{ key: "(\w+)", mapIds: \[([\d, ]+)\], label: "[^"]+", Component: ([^}]+?) \}/g)]
    .map((m) => ({ key: m[1], ids: m[2].split(",").map((n) => Number(n.trim())), component: m[3].trim() }));
  const hack = [...reg.matchAll(/\{ id: (\d+), name: "[^"]+", screen: "([^"]+)" \}/g)].map((m) => ({ id: Number(m[1]), screen: m[2] }));
  const covered = new Set([...entries.flatMap((e) => e.ids), ...hack.map((h) => h.id)]);
  for (let id = 1; id <= 41; id++) if (!covered.has(id)) problems.push(`App Map screen ${id} has no destination in registry.tsx`);
  for (const id of covered) if (id < 1 || id > 41) problems.push(`registry.tsx lists App Map screen ${id}, which is not on the map`);
  for (const h of hack) if (!SEVEN.some(([, label]) => label === h.screen)) problems.push(`${h.screen} is not a core screen`);
  const launchIds = entries.flatMap((e) => e.ids);
  if (new Set(launchIds).size !== launchIds.length) problems.push("a launch map number is listed twice");

  let labeled = 0;
  let total = 0;
  for (const e of entries) {
    total++;
    let file;
    let name = e.component;
    if (e.key === "24") {
      // Project home is rendered by App.tsx directly.
      if (!/launch === "24" \? <ProjectHomeScreen/.test(app)) problems.push("App.tsx does not render ProjectHomeScreen for map screen 24");
      file = "web/src/launch/screens/ProjectHome.tsx";
      name = "ProjectHomeScreen";
    } else {
      file = imports.get(name);
      if (!file) { problems.push(`registry entry ${e.key} uses ${name}, which is not imported from a screen file`); continue; }
    }
    const text = src(file);
    const start = text.indexOf(`export function ${name}(`);
    if (start === -1) { problems.push(`${name} is not exported by ${file}`); continue; }
    const next = text.indexOf("\nexport function ", start + 1);
    const body = text.slice(start, next === -1 ? undefined : next);
    if (!body.includes("<Honest")) problems.push(`${name} has no <Honest> Works now / Not connected yet label (${file})`);
    else labeled++;
  }
  for (const [file, phrase] of REQUIRED_NOT_CONNECTED) if (!src(file).includes(phrase)) problems.push(`${file} no longer says "${phrase}" (Not connected yet note)`);

  notes.push(`core screens found: ${screens.join(", ")}`);
  notes.push(`App Map screens covered: ${[...covered].filter((n) => n >= 1 && n <= 41).length} of 41`);
  notes.push(`launch screen components with an honest label: ${labeled} of ${total}`);
  return { problems, notes, covered: [...covered].filter((n) => n >= 1 && n <= 41).length };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { problems, notes } = screenProblems();
  report("check-screens (R10 seven core screens + launch screens, 41 App Map screens)", problems, notes);
}
