// Text-only Muse Ember helpers for a search phrase and a product pick. No other model.
import { EmberClient } from "./ember-client.ts";
import type { ShoppingCandidate } from "./product-lookup.ts";

export interface PhraseItem {
  category: string;
  description: string;
  brand: string | null;
  model: string | null;
}

export const SEARCH_PHRASE_PROMPT = "prompts/product-search-phrase.md";
export const PRODUCT_PICK_PROMPT = "prompts/product-pick.md";

const phraseSchema = {
  name: "product_search_phrase",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["search_phrase"],
    properties: { search_phrase: { type: "string" } },
  },
};

const pickSchema = {
  name: "product_pick",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["index", "reason"],
    properties: {
      index: { type: "integer", minimum: 0, maximum: 5 },
      reason: { type: "string" },
    },
  },
};

function itemBlurb(item: PhraseItem): string {
  return [
    item.category && `Category: ${item.category}`,
    item.brand && `Brand: ${item.brand}`,
    item.model && `Model: ${item.model}`,
    item.description && `Description: ${item.description}`,
  ]
    .filter(Boolean)
    .join("\n");
}

export function searchPhraseFromItem(item: PhraseItem): string {
  const brand = item.brand?.trim() ?? "";
  const model = item.model?.trim() ?? "";
  if (brand && model) return `${brand} ${model}`.replace(/\s+/g, " ").trim();
  const words = [brand, model, item.description || item.category]
    .filter((part): part is string => Boolean(part && part.trim()))
    .join(" ")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter((word) => word.length >= 2)
    .slice(0, 8);
  return words.join(" ").trim();
}

export async function emberSearchPhrase(item: PhraseItem, ember: EmberClient): Promise<string> {
  const result = await ember.respond({
    feature: "product-search-phrase",
    promptFile: SEARCH_PHRASE_PROMPT,
    input: [{ role: "user", content: [{ type: "input_text", text: itemBlurb(item) }] }],
    reasoningEffort: "minimal",
    jsonSchema: phraseSchema,
    maxOutputTokens: 64,
  });
  try {
    const parsed = JSON.parse(result.text) as { search_phrase?: unknown };
    const phrase = typeof parsed.search_phrase === "string" ? parsed.search_phrase.trim() : "";
    return phrase || searchPhraseFromItem(item);
  } catch {
    return searchPhraseFromItem(item);
  }
}

export interface PickResult {
  candidate: ShoppingCandidate;
  reason: string;
  index: number;
}

export function parsePickPayload(text: string, candidates: ShoppingCandidate[]): PickResult | null {
  const raw = text.trim();
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  const slice = start >= 0 && end > start ? raw.slice(start, end + 1) : raw;
  try {
    const parsed = JSON.parse(slice) as { index?: unknown; reason?: unknown };
    const index = typeof parsed.index === "number" ? parsed.index : Number(parsed.index);
    const reason = typeof parsed.reason === "string" && parsed.reason.trim() ? parsed.reason.trim() : "Picked by Muse Ember.";
    if (!Number.isInteger(index) || index === 0) return null;
    const candidate = candidates[index - 1];
    if (!candidate) return null;
    return { candidate, reason, index };
  } catch {
    return null;
  }
}

export async function emberPickCandidate(
  item: PhraseItem,
  candidates: ShoppingCandidate[],
  ember: EmberClient,
): Promise<PickResult | null> {
  if (candidates.length === 0) return null;
  const list = candidates
    .map((row, i) => `${i + 1}. ${row.product_name} — ${row.store} — ${row.price}`)
    .join("\n");
  const request = {
    feature: "product-pick",
    promptFile: PRODUCT_PICK_PROMPT,
    input: [{
      role: "user" as const,
      content: [{ type: "input_text" as const, text: `${itemBlurb(item)}\n\nCandidates:\n${list}` }],
    }],
    reasoningEffort: "minimal" as const,
    jsonSchema: pickSchema,
    maxOutputTokens: 256,
  };
  let result = await ember.respond(request);
  let picked = parsePickPayload(result.text, candidates);
  if (!picked) {
    result = await ember.respond(request);
    picked = parsePickPayload(result.text, candidates);
  }
  return picked;
}
