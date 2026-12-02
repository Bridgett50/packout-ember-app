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

// Words that carry no shopping signal: filler, camera talk, and condition words (we shop for a replacement).
const QUERY_NOISE = new Set([
  "a", "an", "the", "of", "with", "and", "to", "in", "on", "at", "by", "for", "from", "is", "are", "its", "it", "this", "that",
  "visible", "including", "includes", "include", "shown", "showing", "appears", "appear", "lit", "open", "closed", "close", "up", "closeup", "view", "photo", "image", "picture",
  "old", "worn", "damaged", "broken", "dirty", "used", "some", "two", "three", "several", "various",
  "or", "photographed", "foreground", "background", "blurry", "focus",
]);

// Where the description stops describing the item and starts describing the room around it.
const SCENE_BREAK = /;|\b(?:next to|beside|besides|against|in front of|near|behind|on top of|placed on|sitting on|inside|in a room|in the room|with a view|in (?:the )?foreground|in (?:the )?background|with (?:a )?matching|to (?:its|the) (?:left|right)|photographed|out of focus)\b/;

function plainWords(text: string): string[] {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter((w) => w.length >= 2);
}

/**
 * Key shopping words from the AI-written item description (brand, model, size, material, color, and so on).
 * Brand and model come first, then the description with filler and room-scene words removed.
 * Falls back to the item name (category) only when there is no description.
 */
export function descriptionKeywords(item: PhraseItem, max = 12): string[] {
  const out: string[] = [];
  const add = (word: string) => {
    if (word && !out.includes(word)) out.push(word);
  };
  // Brand and model keep their own spelling (for example "L-200").
  `${item.brand ?? ""} ${item.model ?? ""}`.toLowerCase().split(/\s+/).map((w) => w.replace(/[^a-z0-9-]/g, "")).filter(Boolean).forEach(add);
  const description = (item.description ?? "").trim();
  if (!description) {
    plainWords(item.category ?? "").forEach(add);
    return out.slice(0, max);
  }
  const lower = description.toLowerCase();
  const cut = lower.search(SCENE_BREAK);
  const core = cut >= 12 ? lower.slice(0, cut) : lower;
  const coreWords = plainWords(core).filter((w) => !QUERY_NOISE.has(w));
  const category = plainWords(item.category ?? "");
  const stems = new Set(coreWords.map((w) => (w.endsWith("s") ? w.slice(0, -1) : w)));
  const missingCategory = category.filter((w) => !stems.has(w.endsWith("s") ? w.slice(0, -1) : w));
  if (out.length === 0) missingCategory.forEach(add); // keep the item type up front when the description never says it
  coreWords.forEach(add);
  return out.slice(0, max);
}

export function searchPhraseFromItem(item: PhraseItem): string {
  return descriptionKeywords(item, 12).join(" ").trim();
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
