// R1: Ember only. Read-only.
// Muse Ember (muse-ember-1.0) is the only AI model the app calls. Any other model name, SDK, or gateway is flagged.
// Grok Bot was used offline at build time to screen photos and tag damage types; every line that names it must
// carry the plain disclosure GROK_DISCLOSURE, or it is flagged. RULES.md is scanned like every other file.
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { repoFiles, read, TEXT_EXT, report } from "./lib.mjs";

export const GROK_DISCLOSURE = "build-time data prep tool, never called by the app";
// checkers/ holds these patterns, and tests/check-models.test.ts holds deliberate bad examples for them.
const SKIP = (f) => f.startsWith("checkers/") || f === "tests/check-models.test.ts" || f.endsWith("package-lock.json");
const FORBIDDEN = [
  /gemini/i, /\bgpt-?[0-9o]/i, /openai\//i, /\bclaude\b/i, /anthropic/i, /ai\.gateway\.lovable/i,
  /lovable\.dev\/v1/i, /@ai-sdk\//i, /muse-spark/i, /muse-wonder/i, /muse-voice/i, /muse-image/i,
  /\bsam-3/i, /\bllama\b/i, /mistral/i, /deepseek/i, /\bgroq\b/i, /whisper/i, /transcribe-1/i,
  /api\.x\.ai/i, /\bxai-sdk\b/i, /@ai-sdk\/xai/i, /\bgrok-[0-9]/i,
];
const GROK = /\bgrok\b/i;
const FORBIDDEN_DEPS = [/^openai$/, /^@anthropic-ai\//, /^ai$/, /^@ai-sdk\//, /^@google\/generative-ai$/, /^@google\/genai$/, /^groq-sdk$/, /^xai/, /^@xai/];

/** Pure check over { file, text } pairs. Returns problems and the count of muse-ember-1.0 lines. */
export function modelProblems(entries) {
  const problems = [];
  let emberRefs = 0;
  for (const { file: f, text } of entries) {
    text.split("\n").forEach((line, i) => {
      for (const re of FORBIDDEN) if (re.test(line)) problems.push(`${f}:${i + 1} mentions a non-Ember model or gateway (${re})`);
      if (GROK.test(line) && !line.includes(GROK_DISCLOSURE)) problems.push(`${f}:${i + 1} mentions Grok without the disclosure "${GROK_DISCLOSURE}"`);
      const ids = line.match(/muse-[a-z]+-[0-9]+(?:\.[0-9]+)*/gi) || [];
      for (const id of ids) if (id !== "muse-ember-1.0") problems.push(`${f}:${i + 1} model ID ${id} is not muse-ember-1.0`);
      if (line.includes("muse-ember-1.0")) emberRefs++;
    });
    if (f.endsWith("package.json")) {
      let pkg = null;
      try { pkg = JSON.parse(text); } catch { pkg = null; }
      const deps = pkg ? { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) } : {};
      if (!pkg) for (const m of text.matchAll(/"([^"]+)"\s*:/g)) deps[m[1]] = true;
      for (const d of Object.keys(deps)) if (FORBIDDEN_DEPS.some((re) => re.test(d))) problems.push(`${f} depends on AI SDK ${d}`);
    }
  }
  return { problems, emberRefs };
}

function main() {
  const entries = [];
  for (const f of repoFiles()) {
    if (SKIP(f) || !(TEXT_EXT.test(f) || f.endsWith(".tsv"))) continue;
    entries.push({ file: f, text: read(f) });
  }
  const { problems, emberRefs } = modelProblems(entries);
  if (emberRefs === 0) problems.push("no reference to muse-ember-1.0 found in the product code");
  report("check-models (R1 Ember only; Grok only as a disclosed build-time tool)", problems, [`muse-ember-1.0 referenced on ${emberRefs} line(s)`]);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
