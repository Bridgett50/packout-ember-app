// Item-label holdout scoring. Pure: no I/O, no network, no Ember calls.
// overall = correct / n. macro = unweighted mean of per-label accuracies.
// A missing prediction for a gold id counts as incorrect.

export type GoldLabel = { image_id: string; label: string };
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
};

export function scoreItemLabels(gold: GoldLabel[], predictions: Prediction[]): ScoreReport {
  const predById = new Map<string, string>();
  for (const p of predictions) predById.set(p.image_id, p.predicted_label);

  const byLabel = new Map<string, { n: number; correct: number }>();
  const misses: ScoreReport["misses"] = [];
  const missingPredictions: string[] = [];
  let correct = 0;
  for (const g of gold) {
    if (!byLabel.has(g.label)) byLabel.set(g.label, { n: 0, correct: 0 });
    const bucket = byLabel.get(g.label)!;
    bucket.n += 1;
    const predicted = predById.has(g.image_id) ? predById.get(g.image_id)! : null;
    if (predicted === null) missingPredictions.push(g.image_id);
    if (predicted === g.label) {
      bucket.correct += 1;
      correct += 1;
    } else {
      misses.push({ image_id: g.image_id, label: g.label, predicted_label: predicted });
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
  };
}
