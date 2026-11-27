/**
 * Serper-only candidate proof when MODEL_API_KEY is not available.
 * Does not invent an Ember pick. Never prints the Serper key.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  countSerperCredits,
  liveCheckUrl,
  lookupSerperShopping,
  resolveProductLink,
} from "../server/product-lookup.ts";
import { searchPhraseFromItem } from "../server/product-ember.ts";

const PROOF_IDS = [
  "9fbfc457317811cf",
  "c65bef1decbceb5b",
  "2b64b976ad4eb667",
  "6c582f286b611dbb",
  "571e87b93aecab33",
] as const;

const SECRET_PATH = "/home/box/.secrets/serper_api_key";
const OUT_PATH = "data/proof/product-lookup-2026-11-27.json";

const ITEMS: Record<string, { category: string; description: string; item_id: string; photo: string }> = {
  "9fbfc457317811cf": { category: "Lamp", description: "Modern white pleated table lamp on black metal frame", item_id: "item-040", photo: "photos/openimages/9fbfc457317811cf.jpg" },
  "c65bef1decbceb5b": { category: "Lamp", description: "Table lamp with white domed shade and metal base, lit", item_id: "item-043", photo: "photos/openimages/c65bef1decbceb5b.jpg" },
  "2b64b976ad4eb667": { category: "Vase", description: "Clear glass vase with brown vertical stripe accents, shown against light background", item_id: "item-014", photo: "photos/openimages/2b64b976ad4eb667.jpg" },
  "6c582f286b611dbb": { category: "Bed", description: "Bed with black upholstered headboard, grey sheets and two grey pillows against white wall", item_id: "item-015", photo: "photos/openimages/6c582f286b611dbb.jpg" },
  "571e87b93aecab33": { category: "Couch", description: "Tan upholstered loveseat/sofa beside a small dark wood side table, in front of windows and a houseplant", item_id: "item-002", photo: "photos/openimages/571e87b93aecab33.jpg" },
};

async function main() {
  const key = (process.env.SERPER_API_KEY ?? "").trim() || readFileSync(SECRET_PATH, "utf8").trim();
  if (key.length < 20) throw new Error("SERPER_API_KEY is missing or too short");
  process.env.SERPER_API_KEY = key;
  process.env.PRODUCT_LOOKUP = "serper";
  process.env.SERPER_CREDIT_LOG = process.env.SERPER_CREDIT_LOG || "trace/serper-ledger.jsonl";
  const creditsBefore = countSerperCredits();
  const rows = [];
  for (const photoId of PROOF_IDS) {
    const meta = ITEMS[photoId];
    const phrase = searchPhraseFromItem({ category: meta.category, description: meta.description, brand: null, model: null });
    const candidates = await lookupSerperShopping(phrase, { fetchImpl: fetch, apiKey: key });
    const checked = [];
    for (const candidate of candidates) {
      const resolved = await resolveProductLink(candidate.link_url, { fetchImpl: fetch });
      const live_check = await liveCheckUrl(resolved.url, { fetchImpl: fetch });
      checked.push({
        product_name: candidate.product_name,
        store: candidate.store,
        price: candidate.price,
        raw_link: candidate.raw_link,
        link: resolved.url,
        link_resolution: resolved.resolution,
        redirected_from_google: resolved.redirected_from_google,
        live_check,
        attribution: candidate.attribution,
      });
    }
    rows.push({
      photo_id: photoId,
      item_id: meta.item_id,
      category: meta.category,
      description: meta.description,
      photo: meta.photo,
      split: "tune",
      search_phrase: phrase,
      search_phrase_source: "code fallback (brand/model or plain words); Muse Ember phrase call was not run because MODEL_API_KEY was not available on this box",
      ember_pick: null,
      candidates: checked,
    });
  }
  const creditsAfter = countSerperCredits();
  const payload = {
    generated_at: new Date().toISOString(),
    zone: "America/Chicago",
    source: "Serper Shopping candidate proof",
    attribution: "Results via Serper (Google Shopping)",
    limitation: "The packout-ember .env (MODEL_API_KEY) was not present on this box, so the Muse Ember search-phrase and pick calls were not run. This file lists real Serper candidates and one live page check per candidate. It does not record an Auto-matched Ember pick.",
    split: "tune",
    holdout_used: false,
    serper_credits_before: creditsBefore,
    serper_credits_after: creditsAfter,
    serper_credits_used: creditsAfter - creditsBefore,
    ember_spent_usd_delta: 0,
    rows,
  };
  const text = JSON.stringify(payload, null, 2).split(key).join("REDACTED");
  mkdirSync(dirname(OUT_PATH), { recursive: true });
  writeFileSync(OUT_PATH, `${text}\n`);
  const summary = rows.map((row) => ({
    item: row.category,
    phrase: row.search_phrase,
    candidate_count: row.candidates.length,
    first_store: row.candidates[0]?.store ?? null,
    first_price: row.candidates[0]?.price ?? null,
    first_link: row.candidates[0]?.link ?? null,
    first_live_ok: row.candidates[0]?.live_check?.ok ?? null,
    first_live_status: row.candidates[0]?.live_check?.status ?? null,
  }));
  console.log(JSON.stringify({
    wrote: OUT_PATH,
    serper_credits_used: creditsAfter - creditsBefore,
    ember_spent_usd_delta: 0,
    results: summary,
  }, null, 2));
}

await main();
