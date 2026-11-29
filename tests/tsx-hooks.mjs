import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { transformSync } from "esbuild";

export async function load(url, context, nextLoad) {
  const clean = url.split("?")[0];
  if (clean.endsWith(".tsx")) {
    const source = readFileSync(fileURLToPath(clean), "utf8");
    const { code } = transformSync(source, {
      loader: "tsx",
      jsx: "automatic",
      format: "esm",
      sourcemap: "inline",
      sourcefile: fileURLToPath(clean),
    });
    return { format: "module", source: code, shortCircuit: true };
  }
  return nextLoad(url, context);
}
