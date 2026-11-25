// Writes data/splits/holdout.txt and data/splits/tune.txt from photos/manifest.csv using the frozen stratified rule. No AI calls.
import { readFileSync, writeFileSync } from "node:fs";
import { buildItemLabelSplit, openImagesRows, SPLIT_RULE_HEADER, TUNE_SIZE } from "./holdout-split.mjs";

const rows = openImagesRows(readFileSync("photos/manifest.csv", "utf8"));
const { tune, holdout } = buildItemLabelSplit(rows, TUNE_SIZE);
const tuneHeader = SPLIT_RULE_HEADER.replace(
  "Count of holdout.txt is the true item-label holdout size. Never use holdout ids for prompt tuning or the 50-photo run.",
  "These ids may be used for prompt tuning and the 50-photo run. Do not use data/splits/holdout.txt for those. Tune size is 50.",
);
writeFileSync("data/splits/holdout.txt", SPLIT_RULE_HEADER + holdout.join("\n") + "\n");
writeFileSync("data/splits/tune.txt", tuneHeader + tune.join("\n") + "\n");
console.log(`splits holdout ${holdout.length} tune ${tune.length}`);
