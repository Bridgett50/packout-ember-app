// Runs every checker in order and summarizes. Each checker is read-only (see check-readonly).
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const CHECKS = ["check-readonly", "check-secrets", "check-models", "check-photos", "check-splits", "check-integrity", "check-claims", "check-facts", "check-ledger", "check-screens", "check-server"];
let failed = 0;
for (const c of CHECKS) {
  console.log(`\n== ${c}`);
  const r = spawnSync(process.execPath, [fileURLToPath(new URL(`./${c}.mjs`, import.meta.url))], { stdio: "inherit" });
  if (r.status !== 0) failed++;
}
console.log(`\nSUMMARY: ${CHECKS.length - failed}/${CHECKS.length} checkers passed`);
process.exitCode = failed ? 1 : 0;
