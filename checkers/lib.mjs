// Shared read-only helpers for checkers. Nothing here writes, deletes, or uses the network.
import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = fileURLToPath(new URL("..", import.meta.url)).replace(/[\\/]+$/, "");
const GIT_READ_ONLY = new Set(["ls-files", "log", "rev-list", "show", "cat-file"]);

export function toPosixPath(p) {
  return String(p).split(sep).join("/").replace(/\\/g, "/");
}

export function stripCr(text) {
  return String(text).replace(/\r\n/g, "\n").replace(/\r/g, "");
}

export function git(args) {
  if (!GIT_READ_ONLY.has(args[0])) throw new Error(`git ${args[0]} is not a read-only command`);
  return stripCr(execFileSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 512 * 1024 * 1024 }));
}

// Files the checker should see: tracked files plus untracked, non-ignored files.
export function repoFiles() {
  const out = git(["ls-files", "--cached", "--others", "--exclude-standard"]);
  return [...new Set(out.split("\n").filter(Boolean))].map(toPosixPath).filter((f) => existsSync(join(ROOT, f)));
}

export function read(file) {
  return stripCr(readFileSync(join(ROOT, file), "utf8"));
}

export function readResolved(file) {
  return stripCr(readFileSync(resolve(ROOT, file), "utf8"));
}

export function exists(file) {
  return existsSync(join(ROOT, file));
}

export function existsResolved(file) {
  return existsSync(resolve(ROOT, file));
}

export function listDir(dir) {
  const abs = join(ROOT, dir);
  if (!existsSync(abs)) return [];
  const out = [];
  for (const name of readdirSync(abs)) {
    const p = join(abs, name);
    const rel = toPosixPath(relative(ROOT, p));
    if (statSync(p).isDirectory()) out.push(...listDir(rel));
    else out.push(rel);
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
