# Gate 2 auditable export (committed)

These files are a scrubbed export of the owner live `muse-ember-1.0` ledger. Gate 2 runs were on Nov 25, 2026 (CT). Later product-lookup calls are included so this folder matches the current ledger totals.
The machine-local `trace/ledger.jsonl` and `trace/runs/` stay gitignored. Cite the files in this folder when quoting measured results. Use the figures in summary.json and ledger.csv for the 147-call export. Later Job/Run/Review room-scan and packout-day calls are recorded in lovable-flow-results.json and were not written into summary.json.

Current totals (from this export): 147 ledger rows, measured usage $0.056743996, reservation floor $0.223866813, flags usage_missing 0, usage_suspect 0, send_failed 1.

- `ledger.csv` — one row per call. `cost_usd` is the reservation-floor charge. `measured_usd_from_usage` is computed from returned tokens at Meta's published rates and is the figure to use for unit cost.
- `summary.json` — call counts, flags, token totals, spend.
- `holdout-results.json` — 118-photo item-type predictions, primary and any-correct-label scores, and misses.
- `lovable-flow-results.json` — two recorded `muse-ember-1.0` calls on Nov 27, 2026 (CT) for the Job/Run/Review rebuild: room-scan materials_needed and packout-day compare. This-run measured usage $0.0010949. These rows are also in the machine-local ledger, but they were not added to the 147-call summary.json totals.
- `scale-results.json` — 200-photo scale run (168 item photos + 32 room-damage photos): timing, measured unit cost, frozen item-label scores and misses, and the room-damage four-type and merged Water/Flood rescore.
- `tune-results.json` — 50-photo tune-split score (not the holdout headline).
- `selfcheck-summary.json` — Feature B disagreement count.
- `pack-results.json` — pack-agent tool logs, including rejection counts from each live scenario. pack-practice.json is the official Pack demo after the output limit was raised to 2000. pack-practice-first.json and pack-practice-second.json are earlier cut-off runs (both stopped on a call that used exactly 800 output tokens, the old limit; verified in ledger.csv). pack-practice-800-limit.json is the finished run from the same evening that came within 3 tokens of that 800 limit.
- `damage-results.json` — 32-photo room-damage comparison against our own sourcing labels (not called accuracy). Includes the original four-type count and the rescore after merging Water and Flood.
- `truncation-probe.json` — one deliberate live call with a 20-token output limit, saved to record the raw cut-off signal Meta actually sends. Secrets and headers stripped.

The export was scrubbed before commit: no API key, no Authorization headers, no image data URLs, and no claim-contact personal data (inventory rows use only public CC BY 2.0 photo ids).
