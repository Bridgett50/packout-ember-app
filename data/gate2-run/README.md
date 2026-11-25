# Gate 2 auditable export (committed)

These files are a scrubbed export of the Nov 25, 2026 (CT) owner live `muse-ember-1.0` runs.
The machine-local `trace/ledger.jsonl` and `trace/runs/` stay gitignored. Cite the files in this folder when quoting measured results.

- `ledger.csv` — one row per call. `cost_usd` is the reservation-floor charge. `measured_usd_from_usage` is computed from returned tokens at Meta's published rates and is the figure to use for unit cost.
- `summary.json` — call counts, flags, token totals, spend.
- `holdout-results.json` — 118-photo item-type predictions, primary and any-correct-label scores, and misses.
- `tune-results.json` — 50-photo tune-split score (not the holdout headline).
- `selfcheck-summary.json` — Feature B disagreement count.
- `pack-results.json` — pack-agent tool logs, including rejection counts from each live scenario. pack-practice.json is the completed furniture pad-wrap run. pack-practice-first.json and pack-practice-second.json are earlier incomplete attempts from the same evening.
- `damage-results.json` — 32-photo room-damage comparison against our own sourcing labels (not called accuracy). Includes the original four-type count and the rescore after merging Water and Flood.

The export was scrubbed before commit: no API key, no Authorization headers, no image data URLs, and no claim-contact personal data (inventory rows use only public CC BY 2.0 photo ids).
