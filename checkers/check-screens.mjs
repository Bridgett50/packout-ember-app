// R10: exactly seven screens. Read-only.
import { listDir, read, report } from "./lib.mjs";
// File name in web/src/screens/ -> label that App.tsx navigation must list.
const SEVEN = [["Job", "Job"], ["CustomerClaim", "Customer & Claim"], ["Run", "Run"], ["Review", "Review"], ["Pack", "Pack"], ["Export", "Export"], ["Trace", "Trace"]];
const FILES = SEVEN.map(([f]) => f);
const problems = [];
const screens = listDir("web/src/screens").filter((f) => f.endsWith(".tsx")).map((f) => f.split("/").pop().replace(".tsx", ""));
for (const f of FILES) if (!screens.includes(f)) problems.push(`missing screen ${f}`);
for (const s of screens) if (!FILES.includes(s)) problems.push(`extra screen ${s} (seven screens only)`);
const app = read("web/src/App.tsx");
for (const [, label] of SEVEN) if (!app.includes(`"${label}"`)) problems.push(`App.tsx navigation does not list ${label}`);
report("check-screens (R10 seven screens)", problems, [`screens found: ${screens.join(", ")}`]);
