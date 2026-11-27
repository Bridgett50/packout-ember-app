/**
 * Live proof: five tune-split photos through the Serper + Muse Ember pipeline.
 * Loads SERPER_API_KEY from /home/box/.secrets/serper_api_key if needed.
 * Never prints, logs, or writes the key.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { EmberClient } from "../server/ember-client.ts";
import { Ledger } from "../server/ledger.ts";
import { DEFAULT_API_BASE, readSettings } from "../server/config.ts";
import { countSerperCredits, lookupSerperShopping, type ShoppingCandidate } from "../server/product-lookup.ts";
import { lookupProductMatch, type ProductMatch } from "../server/product-match.ts";

const PROOF_IDS = [
  "9fbfc457317811cf",
  "c65bef1decbceb5b",
  "2b64b976ad4eb667",
  "6c582f286b611dbb",
  "571e87b93aecab33",
] as const;

const SERPER_SECRET_PATH = "/home/box/.secrets/serper_api_key";
const MODEL_SECRET_PATH = "/home/box/.secrets/meta_model_api_key";
const OUT_PATH = "data/proof/product-lookup-ember-2026-11-27.json";
const RUN_CAP_USD = 0.50;

function loadSecret(envName: string, filePath: string): string {
  const existing = (process.env[envName] ?? "").trim();
  if (existing) return existing;
  return readFileSync(filePath, "utf8").trim();
}

function isBillingHalt(error: unknown): boolean {
  const raw = error instanceof Error ? error.message : String(error);
  return /\b401\b|\b402\b|unauthorized|payment required|insufficient credits|billing|quota|credit card/i.test(raw);
}

function redact(value: unknown): unknown {
  const text = JSON.stringify(value);
  const key = (process.env.SERPER_API_KEY ?? "").trim();
  const modelKey = (process.env.MODEL_API_KEY ?? "").trim();
  let safe = text;
  if (key) safe = safe.split(key).join("REDACTED");
  if (modelKey) safe = safe.split(modelKey).join("REDACTED");
  return JSON.parse(safe);
}

const ITEMS: Record<string, { category: string; description: string; item_id: string; photo: string }> = {
  "9fbfc457317811cf": { category: "Lamp", description: "Modern white pleated table lamp on black metal frame", item_id: "item-040", photo: "photos/openimages/9fbfc457317811cf.jpg" },
  "c65bef1decbceb5b": { category: "Lamp", description: "Table lamp with white domed shade and metal base, lit", item_id: "item-043", photo: "photos/openimages/c65bef1decbceb5b.jpg" },
  "2b64b976ad4eb667": { category: "Vase", description: "Clear glass vase with brown vertical stripe accents, shown against light background", item_id: "item-014", photo: "photos/openimages/2b64b976ad4eb667.jpg" },
  "6c582f286b611dbb": { category: "Bed", description: "Bed with black upholstered headboard, grey sheets and two grey pillows against white wall", item_id: "item-015", photo: "photos/openimages/6c582f286b611dbb.jpg" },
  "571e87b93aecab33": { category: "Couch", description: "Tan upholstered loveseat/sofa beside a small dark wood side table, in front of windows and a houseplant", item_id: "item-002", photo: "photos/openimages/571e87b93aecab33.jpg" },
};

async function main() {
  const serperKey = loadSecret("SERPER_API_KEY", SERPER_SECRET_PATH);
  const modelKey = loadSecret("MODEL_API_KEY", MODEL_SECRET_PATH);
  if (serperKey.length < 20) throw new Error("SERPER_API_KEY is missing or too short");
  if (modelKey.length < 20) throw new Error("MODEL_API_KEY is missing or too short");
  process.env.SERPER_API_KEY = serperKey;
  process.env.PRODUCT_LOOKUP = "serper";
  process.env.APP_MODE = process.env.APP_MODE === "live-demo" ? "live-demo" : "private";
  process.env.EMBER_LIVE_ENABLED = "yes";
  process.env.SERPER_CREDIT_LOG = process.env.SERPER_CREDIT_LOG || "trace/serper-ledger.jsonl";

  const settings = readSettings();
  const ledger = new Ledger(settings.ledgerPath);
  const spentBefore = ledger.totalUsd();
  const callsBefore = ledger.entries().length;
  const creditsBefore = countSerperCredits();
  const ember = new EmberClient({
    mode: settings.mode === "replay" ? "private" : settings.mode,
    liveEnabled: true,
    hasPasscode: settings.hasPasscode,
    apiKey: modelKey,
    apiBase: settings.apiBase || DEFAULT_API_BASE,
    ledger,
  });

  const matches: Record<string, ProductMatch> = {};
  const rows: Record<string, unknown>[] = [];
  const only = (process.env.PROOF_ONLY_IDS ?? "").split(/[\s,]+/).filter(Boolean);
  const photoIds = only.length ? only : [...PROOF_IDS];

  let halted: string | null = null;
  for (const photoId of photoIds) {
    const spentSoFar = ledger.totalUsd() - spentBefore;
    if (spentSoFar >= RUN_CAP_USD) {
      halted = `This-run cap: spent $${spentSoFar.toFixed(4)} of the $${RUN_CAP_USD.toFixed(2)} run cap. Stopped before the next photo.`;
      break;
    }
    const meta = ITEMS[photoId];
    const item = { category: meta.category, description: meta.description, brand: null, model: null };
    const candidates: ShoppingCandidate[] = [];
    let phrase = "";
    let match: ProductMatch;
    try {
    match = await lookupProductMatch(item, {
      allowLive: true,
      fetchImpl: fetch,
      ember,
      env: process.env,
      pick: async (found) => {
        if (candidates.length === 0) candidates.push(...found);
        const picked = await (await import("../server/product-ember.ts")).emberPickCandidate(item, found, ember);
        return picked ? { candidate: picked.candidate, reason: picked.reason } : null;
      },
    });
    } catch (error) {
      const safe = redact(error instanceof Error ? error.message : String(error));
      if (isBillingHalt(error)) {
        halted = `Stopped at once on a billing or auth error: ${String(safe)}`;
        break;
      }
      throw new Error(`Lookup failed for ${photoId}: ${String(safe)}`);
    }
    phrase = match.search_phrase || "";
    matches[meta.item_id] = match;
    rows.push({
      photo_id: photoId,
      item_id: meta.item_id,
      category: meta.category,
      description: meta.description,
      photo: meta.photo,
      split: "tune",
      search_phrase: phrase,
      candidates: candidates.map((c) => ({
        product_name: c.product_name,
        store: c.store,
        price: c.price,
        link: c.link_url,
        source_kind: c.source_kind,
      })),
      status: match.status,
      product_name: match.product_name,
      store: match.store,
      link: match.link_url,
      raw_link: match.source_kind ? match.link_url : "",
      price: match.price,
      price_date: match.price_date,
      price_as_of: match.price_as_of,
      attribution: match.attribution,
      pick_reason: match.pick_reason,
      link_resolution: match.link_resolution,
      live_check: match.live_check,
    });
  }

  if (only.length) {
    try {
      const prev = JSON.parse(readFileSync(OUT_PATH, "utf8")) as { rows?: Record<string, unknown>[]; matches?: Record<string, ProductMatch> };
      const rowByPhoto = new Map((prev.rows ?? []).map((row) => [String(row.photo_id), row]));
      for (const row of rows) rowByPhoto.set(String(row.photo_id), row);
      rows.length = 0;
      for (const id of PROOF_IDS) {
        const row = rowByPhoto.get(id);
        if (row) rows.push(row);
      }
      const fresh = { ...matches };
      Object.assign(matches, prev.matches ?? {}, fresh);
    } catch {
      // first write
    }
  }

  const spentAfter = ledger.totalUsd();
  const callsAfter = ledger.entries().length;
  const creditsAfter = countSerperCredits();
  const payload = {
    generated_at: new Date().toISOString(),
    zone: "America/Chicago",
    source: "Serper Shopping + Muse Ember (muse-ember-1.0) pick",
    attribution: "Results via Serper (Google Shopping)",
    split: "tune",
    holdout_used: false,
    halted,
    run_cap_usd: RUN_CAP_USD,
    serper_credits_before: creditsBefore,
    serper_credits_after: creditsAfter,
    serper_credits_used: creditsAfter - creditsBefore,
    ember_calls_before: callsBefore,
    ember_calls_after: callsAfter,
    ember_calls_this_run: callsAfter - callsBefore,
    ember_spent_usd_before: spentBefore,
    ember_spent_usd_after: spentAfter,
    ember_spent_usd_delta: Number((spentAfter - spentBefore).toFixed(8)),
    rows,
    matches,
  };
  mkdirSync(dirname(OUT_PATH), { recursive: true });
  writeFileSync(OUT_PATH, `${JSON.stringify(redact(payload), null, 2)}\n`);
  const summary = rows.map((row) => ({
    item: row.category,
    photo_id: row.photo_id,
    search_phrase: row.search_phrase,
    status: row.status,
    product_name: row.product_name,
    store: row.store,
    price: row.price,
    pick_reason: row.pick_reason,
    live_check: (row.live_check as { ok?: boolean; status?: number } | undefined)?.ok,
    live_status: (row.live_check as { status?: number } | undefined)?.status,
    link: row.link,
  }));
  console.log(JSON.stringify({
    wrote: OUT_PATH,
    halted,
    serper_credits_used: creditsAfter - creditsBefore,
    ember_calls_this_run: callsAfter - callsBefore,
    ember_spent_usd_delta: Number((spentAfter - spentBefore).toFixed(8)),
    ember_spent_usd_after: spentAfter,
    results: summary,
  }, null, 2));
}

await main().catch((error) => {
  const key = (process.env.SERPER_API_KEY ?? "").trim();
  const modelKey = (process.env.MODEL_API_KEY ?? "").trim();
  let message = error instanceof Error ? error.message : String(error);
  if (key) message = message.split(key).join("REDACTED");
  if (modelKey) message = message.split(modelKey).join("REDACTED");
  console.error(JSON.stringify({ failed: true, error: message }));
  process.exit(isBillingHalt(error) ? 2 : 1);
});
