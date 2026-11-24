// R11: checkers never write, delete, send, or use the network. Read-only.
import { listDir, read, report } from "./lib.mjs";
const BAD = [/writeFile/, /appendFile/, /\bunlink/, /\brmSync|\brm\(/, /mkdir/, /\bfetch\(/, /node:https?\b/, /node:net\b/, /XMLHttpRequest/, /\bexecSync\b/, /\bspawn\(/];
const problems = [];
for (const f of listDir("checkers").filter((f) => f.endsWith(".mjs"))) {
  if (f.endsWith("check-readonly.mjs")) continue;
  const text = read(f);
  text.split("\n").forEach((line, i) => {
    if (line.trim().startsWith("//")) return;
    for (const re of BAD) if (re.test(line)) problems.push(`${f}:${i + 1} uses ${re}`);
  });
  if (/execFileSync/.test(text) && !f.endsWith("lib.mjs")) problems.push(`${f} runs processes directly (only lib.mjs may, with read-only git)`);
}
report("check-readonly (R11 checkers are read-only)", problems);
