// R10: exactly six screens. Read-only.
import { listDir, read, report } from "./lib.mjs";
const SIX = ["Job", "Run", "Review", "Pack", "Export", "Trace"];
const problems = [];
const screens = listDir("web/src/screens").filter((f) => f.endsWith(".tsx")).map((f) => f.split("/").pop().replace(".tsx", ""));
for (const s of SIX) if (!screens.includes(s)) problems.push(`missing screen ${s}`);
for (const s of screens) if (!SIX.includes(s)) problems.push(`extra screen ${s} (six screens only)`);
const app = read("web/src/App.tsx");
for (const s of SIX) if (!app.includes(`"${s}"`)) problems.push(`App.tsx navigation does not list ${s}`);
report("check-screens (R10 six screens)", problems, [`screens found: ${screens.join(", ")}`]);
