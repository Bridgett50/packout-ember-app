// Shared read-only helpers for checkers. Nothing here writes, deletes, or uses the network.
import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, relative } from "node:path";

export const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const GIT_READ_ONLY = new Set(["ls-files", "log", "rev-list", "show", "cat-file"]);

export function git(args) {
  if (!GIT_READ_ONLY.has(args[0])) throw new Error(`git ${args[0]} is not a read-only command`);
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });
}

// Files the checker should see: tracked files plus untracked, non-ignored files.
export function repoFiles() {
  const out = git(["ls-files", "--cached", "--others", "--exclude-standard"]);
  return [...new Set(out.split("\n").filter(Boolean))].filter((f) => existsSync(join(ROOT, f)));
}

export function read(file) {
  return readFileSync(join(ROOT, file), "utf8");
}

export function exists(file) {
  return existsSync(join(ROOT, file));
}

export function listDir(dir) {
  const abs = join(ROOT, dir);
  if (!existsSync(abs)) return [];
  const out = [];
  for (const name of readdirSync(abs)) {
    const p = join(abs, name);
    if (statSync(p).isDirectory()) out.push(...listDir(relative(ROOT, p)));
    else out.push(relative(ROOT, p));
  }
  return out;
}

export const TEXT_EXT = /\.(m?[jt]sx?|json|md|csv|html|css|ya?ml|toml|txt|example|gitignore)$/i;

export function report(name, problems, notes = []) {
  for (const n of notes) console.log(`  note: ${n}`);
  if (problems.length === 0) {
    console.log(`PASS ${name}`);
    process.exitCode = 0;
  } else {
    for (const p of problems) console.log(`  FAIL: ${p}`);
    console.log(`FAIL ${name} (${problems.length} problem${problems.length === 1 ? "" : "s"})`);
    process.exitCode = 1;
  }
}
