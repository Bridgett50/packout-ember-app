// R1: Ember only. Read-only.
import { repoFiles, read, TEXT_EXT, report } from "./lib.mjs";

const SKIP = (f) => f === "RULES.md" || f.startsWith("checkers/") || f.endsWith("package-lock.json");
const FORBIDDEN = [
  /gemini/i, /\bgpt-?[0-9o]/i, /openai\//i, /\bclaude\b/i, /anthropic/i, /ai\.gateway\.lovable/i,
  /lovable\.dev\/v1/i, /@ai-sdk\//i, /muse-spark/i, /muse-wonder/i, /muse-voice/i, /muse-image/i,
  /\bsam-3/i, /\bllama\b/i, /mistral/i, /deepseek/i, /\bgroq\b/i, /whisper/i, /transcribe-1/i,
];
const FORBIDDEN_DEPS = [/^openai$/, /^@anthropic-ai\//, /^ai$/, /^@ai-sdk\//, /^@google\/generative-ai$/, /^@google\/genai$/, /^groq-sdk$/];

const problems = [];
let emberRefs = 0;
for (const f of repoFiles()) {
  if (SKIP(f) || !TEXT_EXT.test(f)) continue;
  const text = read(f);
  text.split("\n").forEach((line, i) => {
    for (const re of FORBIDDEN) if (re.test(line)) problems.push(`${f}:${i + 1} mentions a non-Ember model or gateway (${re})`);
    const ids = line.match(/muse-[a-z]+-[0-9.]+/gi) || [];
    for (const id of ids) if (id !== "muse-ember-1.0") problems.push(`${f}:${i + 1} model ID ${id} is not muse-ember-1.0`);
    if (line.includes("muse-ember-1.0")) emberRefs++;
  });
  if (f.endsWith("package.json")) {
    const pkg = JSON.parse(text);
    const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
    for (const d of Object.keys(deps)) if (FORBIDDEN_DEPS.some((re) => re.test(d))) problems.push(`${f} depends on AI SDK ${d}`);
  }
}
if (emberRefs === 0) problems.push("no reference to muse-ember-1.0 found in the product code");
report("check-models (R1 Ember only)", problems, [`muse-ember-1.0 referenced on ${emberRefs} line(s)`]);
