// R5: No secrets in any commit or working file. Read-only.
import { git, repoFiles, read, TEXT_EXT, report } from "./lib.mjs";

const PATTERNS = [
  [/AKIA[0-9A-Z]{16}/, "AWS access key"],
  [/\bsk-[A-Za-z0-9_-]{20,}/, "sk- style API key"],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}/, "GitHub token"],
  [/github_pat_[A-Za-z0-9_]{30,}/, "GitHub fine-grained token"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "private key"],
  [/eyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}/, "JWT (for example a Supabase key)"],
  [/\b(MODEL_API_KEY|LIVE_PASSCODE|SUPABASE_[A-Z_]*KEY|LOVABLE_API_KEY)\s*=\s*["']?[A-Za-z0-9_\-]{8,}/, "assigned secret value"],
  [/Bearer\s+[A-Za-z0-9_\-.]{20,}/, "hard-coded bearer token"],
];
const problems = [];

// 1. Every path ever committed.
const everPaths = git(["log", "--all", "--name-only", "--pretty=format:"]).split("\n").filter(Boolean);
for (const p of new Set(everPaths)) {
  const base = p.split("/").pop();
  if ((base === ".env" || (base.startsWith(".env.") && base !== ".env.example")) ) problems.push(`history contains env file ${p}`);
  if (/\.(pem|key)$/.test(base)) problems.push(`history contains key file ${p}`);
}
// 2. Full patch history.
const history = git(["log", "--all", "-p", "--no-color", "--pretty=format:@@commit %H"]);
let commit = "";
for (const line of history.split("\n")) {
  if (line.startsWith("@@commit ")) { commit = line.slice(9, 16); continue; }
  if (!line.startsWith("+")) continue;
  for (const [re, label] of PATTERNS) if (re.test(line)) problems.push(`commit ${commit}: ${label}`);
}
// 3. Working tree (tracked + untracked, not ignored).
for (const f of repoFiles()) {
  if (!TEXT_EXT.test(f) || f.startsWith("checkers/")) continue;
  read(f).split("\n").forEach((line, i) => {
    for (const [re, label] of PATTERNS) if (re.test(line)) problems.push(`${f}:${i + 1}: ${label}`);
  });
}
const commits = git(["rev-list", "--all", "--count"]).trim();
report("check-secrets (R5 no secrets, full history)", [...new Set(problems)], [`scanned ${commits} commit(s)`]);
