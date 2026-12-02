// Test helper: record one Ledger entry against a PGlite data directory, then close
// the store. Used by the PR 1 HTTP restart test so Ledger.record runs in its own
// process (the same isolation as a live Ember path) and the hook cannot leak into
// the test runner.
import { join } from "node:path";
import { Ledger } from "../server/ledger.ts";
import { openServerStore, closeServerStore } from "../server/persist/wiring.ts";

const dir = process.argv[2];
const responseId = process.argv[3] ?? "ledger-restart-item-draft";
const cost = Number(process.argv[4] ?? "0.012345");
if (!dir) {
  console.error("usage: record-ledger-once.ts <dataDir> [responseId] [cost]");
  process.exit(1);
}

await openServerStore(dir);
try {
  const ledger = new Ledger(join(dir, "ledger.jsonl"));
  ledger.record({
    feature: "item_draft",
    reasoning_effort: "minimal",
    usage: { input_tokens: 10, cached_tokens: 0, output_tokens: 20, reasoning_tokens: 0 },
    prompt_file: "prompts/item-draft.md",
    prompt_text: "MOCK ledger restart",
    response_id: responseId,
    cost_usd_override: cost,
  });
  const mod = await import("../server/ledger.ts");
  const flush = (mod as { flushLedgerSpend?: () => Promise<void> }).flushLedgerSpend;
  if (typeof flush === "function") await flush();
} finally {
  await closeServerStore();
}
