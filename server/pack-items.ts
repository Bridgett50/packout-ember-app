// The recorded pack log (data/fixtures/pack.json, from data/gate2-run/pack-practice.json) numbers its items
// item-001..item-011, and the Review list (data/fixtures/run.json) numbers its items item-001..item-050. The numbers
// collide but mean different things: pack item-001 is a lamp, Review item-001 is a couch. Both lists come from the
// same licensed photos, so the app maps each pack item to the Review line for the same photo (image_id). The
// recorded files are never rewritten; the mapping happens here, in the app layer.
import type { Box, DraftItem } from "./review.ts";

export interface PackLine { id: string; source_id: string; image_id: string; category: string; description: string; fragile: boolean; room: string }
export interface PackFixture { boxes: { box_id: string; size?: string; fragile?: boolean; items: string[] }[]; items: any[]; padWrapped?: string[]; [k: string]: unknown }

/** Pack id -> the Review line for the same photo. Throws if a pack item has no Review line, so a gap is never hidden. */
export function packToReviewIds(pack: PackFixture, runItems: DraftItem[]): Map<string, string> {
  const byImage = new Map<string, string>();
  for (const i of runItems) if (typeof i.image_id === "string") byImage.set(i.image_id, i.id);
  const m = new Map<string, string>();
  for (const p of pack.items ?? []) {
    const id = byImage.get(p.image_id);
    if (!id) throw new Error(`Pack item ${p.id} (photo ${p.image_id}) has no Review line.`);
    m.set(p.id, id);
  }
  return m;
}

/** Pack lines keyed by pack id, carrying the Review id they stand for. */
export function packLines(pack: PackFixture, runItems: DraftItem[]): Map<string, PackLine> {
  const ids = packToReviewIds(pack, runItems);
  const m = new Map<string, PackLine>();
  for (const p of pack.items ?? []) {
    m.set(p.id, { id: ids.get(p.id)!, source_id: p.id, image_id: String(p.image_id), category: String(p.category ?? ""), description: String(p.description ?? ""), fragile: Boolean(p.fragile), room: String(p.room ?? "") });
  }
  return m;
}

/** Boxes whose items are Review ids, so box approval and export refer to the right lines. */
export function appPackBoxes(pack: PackFixture, runItems: DraftItem[]): (Box & { size?: string; fragile?: boolean })[] {
  const ids = packToReviewIds(pack, runItems);
  return (pack.boxes ?? []).map((b) => ({ ...b, items: (b.items ?? []).map((id) => ids.get(id) ?? `unmapped:${id}`) }));
}

export function boxLines(pack: PackFixture, runItems: DraftItem[], box: { items: string[] }): PackLine[] {
  const lines = packLines(pack, runItems);
  return box.items.map((id) => lines.get(id)!).filter(Boolean);
}

export function padWrappedLines(pack: PackFixture, runItems: DraftItem[]): PackLine[] {
  const lines = packLines(pack, runItems);
  return (pack.padWrapped ?? []).map((id) => lines.get(id)).filter((l): l is PackLine => Boolean(l));
}
