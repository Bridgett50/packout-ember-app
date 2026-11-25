import { canonicalDamageType } from "./room-damage-schema.ts";
// Item-label holdout scoring. Pure: no I/O, no network, no Ember calls.
// Primary overall = primary-label correct / n. macro = unweighted mean of per-label accuracies.
// A missing prediction for a gold id counts as incorrect.
// Secondary any-correct-label: a prediction counts if it appears in the photo's all_labels
// (Open Images image-level labels). When all_labels is omitted, it defaults to [label],
// so the secondary score equals the primary score.

export type GoldLabel = { image_id: string; label: string; all_labels?: string[] };
export type Prediction = { image_id: string; predicted_label: string };

export type LabelAccuracy = {
  label: string;
  n: number;
  correct: number;
  accuracy: number;
};

export type ScoreReport = {
  n: number;
  correct: number;
  overall: number;
  macro: number;
  perLabel: LabelAccuracy[];
  misses: { image_id: string; label: string; predicted_label: string | null }[];
  missingPredictions: string[];
  /** Predictions that match the photo's primary label. This is the headline score. */
  anyCorrect: number;
  anyCorrectOverall: number;
  /** Primary-label misses whose prediction is still in all_labels. */
  anyCorrectHits: {
    image_id: string;
    label: string;
    predicted_label: string;
    all_labels: string[];
  }[];
};

function labelsFor(g: GoldLabel): string[] {
  if (g.all_labels && g.all_labels.length) return g.all_labels;
  return [g.label];
}

export function scoreItemLabels(gold: GoldLabel[], predictions: Prediction[]): ScoreReport {
  const predById = new Map<string, string>();
  for (const p of predictions) predById.set(p.image_id, p.predicted_label);

  const byLabel = new Map<string, { n: number; correct: number }>();
  const misses: ScoreReport["misses"] = [];
  const missingPredictions: string[] = [];
  const anyCorrectHits: ScoreReport["anyCorrectHits"] = [];
  let correct = 0;
  let anyCorrect = 0;
  for (const g of gold) {
    if (!byLabel.has(g.label)) byLabel.set(g.label, { n: 0, correct: 0 });
    const bucket = byLabel.get(g.label)!;
    bucket.n += 1;
    const predicted = predById.has(g.image_id) ? predById.get(g.image_id)! : null;
    if (predicted === null) missingPredictions.push(g.image_id);
    const allowed = labelsFor(g);
    if (predicted === g.label) {
      bucket.correct += 1;
      correct += 1;
      anyCorrect += 1;
    } else {
      misses.push({ image_id: g.image_id, label: g.label, predicted_label: predicted });
      if (predicted !== null && allowed.includes(predicted)) {
        anyCorrect += 1;
        anyCorrectHits.push({
          image_id: g.image_id,
          label: g.label,
          predicted_label: predicted,
          all_labels: allowed,
        });
      }
    }
  }
  const n = gold.length;
  const perLabel: LabelAccuracy[] = [...byLabel.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([label, s]) => ({ label, n: s.n, correct: s.correct, accuracy: s.n ? s.correct / s.n : 0 }));
  const macro = perLabel.length ? perLabel.reduce((sum, row) => sum + row.accuracy, 0) / perLabel.length : 0;
  return {
    n,
    correct,
    overall: n ? correct / n : 0,
    macro,
    perLabel,
    misses,
    missingPredictions,
    anyCorrect,
    anyCorrectOverall: n ? anyCorrect / n : 0,
    anyCorrectHits,
  };
}

/** Score room-damage drafts after merging Water damage and Flood damage into one type. */
export function scoreRoomDamage(gold: GoldLabel[], predictions: Prediction[]): ScoreReport {
  return scoreItemLabels(
    gold.map((g) => {
      const label = canonicalDamageType(g.label);
      return { ...g, label, all_labels: [label] };
    }),
    predictions.map((p) => ({ ...p, predicted_label: canonicalDamageType(p.predicted_label) })),
  );
}
