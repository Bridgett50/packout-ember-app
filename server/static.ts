// Static files: only photos/ and the built web app (web/dist/). Never dotfiles, never anything else in the repo.
import { existsSync, realpathSync, statSync } from "node:fs";
import { resolve, sep } from "node:path";

// Returns an absolute file path inside an allowed folder, or null. Handles encoded and double-encoded traversal.
export function resolveStatic(urlPath: string, root: string): string | null {
  let p: string;
  try {
    p = decodeURIComponent(urlPath);
    if (/%[0-9a-f]{2}/i.test(p)) return null; // double-encoded input is refused, not decoded again
  } catch {
    return null; // malformed percent-encoding
  }
  if (p.includes("\0") || p.includes("\\") || p.includes(":")) return null;
  const parts = p.split("/").filter(Boolean);
  // No "..", no ".", no colon (NTFS ::$DATA streams), and no dotfiles such as .env, .git, or .env.local, anywhere in the path.
  if (parts.some((seg) => seg.startsWith(".") || seg.includes(":"))) return null;
  let baseRel: string;
  let rest: string[];
  if (parts[0] === "photos") { baseRel = "photos"; rest = parts.slice(1); }
  else { baseRel = "web/dist"; rest = parts.length ? parts : ["index.html"]; }
  if (rest.length === 0) return null;
  const base = resolve(root, baseRel);
  if (!existsSync(base)) return null;
  const candidate = resolve(base, ...rest);
  if (!existsSync(candidate)) return null;
  // realpath defeats symlinks that point outside the allowed folder.
  const realBase = realpathSync(base);
  const real = realpathSync(candidate);
  if (!real.startsWith(realBase + sep)) return null;
  // Check dot-segments only below realBase so parent deploy folders containing a dot (e.g. .deploy) are allowed.
  const rel = real.slice(realBase.length + sep.length);
  if (!rel || rel.split(sep).some((s) => s.startsWith("."))) return null;
  // A directory serves its index.html, so /packout/ opens the PackOut app.
  const target = statSync(real).isDirectory() ? resolve(real, "index.html") : real;
  if (!existsSync(target) || !statSync(target).isFile()) return null;
  const realTarget = realpathSync(target);
  if (!realTarget.startsWith(realBase + sep)) return null;
  return realTarget;
}
