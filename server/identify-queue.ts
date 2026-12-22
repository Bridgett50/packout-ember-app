// Batch identification queue: the glue between imported photos and draft
// items. Pure logic, $0, no model calls in this file. A describer is
// injected by the caller. The built in local describer identifies nothing,
// so on the $0 path every photo lands in the review queue with the reason
// stated plainly. Nothing is invented: a field the describer did not supply
// stays null, which the item record reads as Unknown.
//
// Routing rule, the same floor the claim gates use: a draft is ready only
// when the describer returned a real description AND a confidence at or
// above 0.8. Everything else goes to the human review queue with reasons.
// Failed intake photos are never described; they go to review with the
// intake failure as the reason. Duplicate photos never produce a second
// draft. Running the queue twice over the same records produces the same
// drafts, because draft ids derive from the photo record id.
import type { IntakeRecord } from "./photo-intake.ts";

export const REVIEW_CONFIDENCE_FLOOR = 0.8;

export interface DescribeResult {
  description: string | null;
  room: string | null;
  category: string | null;
  brand: string | null;
  model: string | null;
  condition: string | null;
  damage: string | null;
  /** 0 to 1, or null when the describer cannot honestly score itself. */
  confidence: number | null;
  source: "local_mock" | "injected";
}

export type Describer = (record: IntakeRecord) => DescribeResult;

/** The $0 local path. Identifies nothing, says so, costs nothing. */
export const localMockDescriber: Describer = () => ({
  description: null, room: null, category: null, brand: null, model: null,
  condition: null, damage: null, confidence: null, source: "local_mock",
});

export interface DraftItem {
  id: string;                    // stable: derived from the photo record id
  photoRecordId: string;
  photoName: string;
  photoSha256: string;
  capturedAt: string | null;
  description: string | null;    // null means Unknown, never guessed
  room: string | null;
  category: string | null;
  brand: string | null;
  model: string | null;
  condition: string | null;
  damage: string | null;
  confidence: number | null;
  describeSource: "local_mock" | "injected";
  status: "draft_ready" | "needs_review";
  reviewReasons: string[];
}

export interface IdentificationRun {
  drafts: DraftItem[];
  reviewQueue: DraftItem[];      // the needs_review drafts, in photo order
  readyCount: number;
  reviewCount: number;
  duplicatesSkipped: number;
  costUsd: 0;                    // this queue never spends
}

function blankReasons(r: DescribeResult): string[] {
  const reasons: string[] = [];
  if (r.source === "local_mock")
    reasons.push("Not identified yet. The free local path does not identify photos, so a person or an approved paid run still has to look at this one.");
  if (!r.description) reasons.push("No description was returned. Description stays Unknown, never guessed.");
  if (r.confidence === null) reasons.push("No confidence score was returned, so this cannot pass the review floor on its own.");
  else if (r.confidence < REVIEW_CONFIDENCE_FLOOR)
    reasons.push(`Confidence ${r.confidence} is below the review floor of ${REVIEW_CONFIDENCE_FLOOR}. A person checks this one.`);
  return reasons;
}

export function buildIdentificationQueue(
  records: IntakeRecord[],
  describe: Describer = localMockDescriber,
): IdentificationRun {
  const drafts: DraftItem[] = [];
  let duplicatesSkipped = 0;
  for (const record of records) {
    if (record.status === "duplicate") { duplicatesSkipped++; continue; }
    const base = {
      id: `item-from-${record.id}`,
      photoRecordId: record.id,
      photoName: record.name,
      photoSha256: record.sha256,
      capturedAt: record.capturedAt,
    };
    if (record.status === "failed") {
      drafts.push({
        ...base, description: null, room: null, category: null, brand: null,
        model: null, condition: null, damage: null, confidence: null,
        describeSource: "local_mock", status: "needs_review",
        reviewReasons: [`Photo did not finish intake${record.error ? `: ${record.error}` : "."} It cannot be identified until it is taken in again.`],
      });
      continue;
    }
    const r = describe(record);
    const reasons = blankReasons(r);
    drafts.push({
      ...base,
      description: r.description, room: r.room, category: r.category,
      brand: r.brand, model: r.model, condition: r.condition, damage: r.damage,
      confidence: r.confidence, describeSource: r.source,
      status: reasons.length === 0 ? "draft_ready" : "needs_review",
      reviewReasons: reasons,
    });
  }
  const reviewQueue = drafts.filter((d) => d.status === "needs_review");
  return {
    drafts,
    reviewQueue,
    readyCount: drafts.length - reviewQueue.length,
    reviewCount: reviewQueue.length,
    duplicatesSkipped,
    costUsd: 0,
  };
}
