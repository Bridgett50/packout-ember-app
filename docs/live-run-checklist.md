# Gate 2 Live-Run Checklist — First Real `muse-ember-1.0` Calls

**Status:** Gate 2 executed Wed Nov 25, 2026 (CT), after owner Go at 1:31 PM CT. `checkers/gate.json` has `"liveCallsAllowed": true`. The auditable export is `data/gate2-run/` (150 rows in `data/gate2-run/ledger.csv` and `data/gate2-run/summary.json`, including later product-lookup calls, the Nov 27 200-photo scale run, the two later Job/Run/Review flow calls, and the later same-room-type packout-day call): measured usage $0.058055196, reservation floor $0.231925813, usage_missing 0, usage_suspect 0, send_failed 1. A deliberate 20-token truncation probe on Nov 25, 2026, 7:00:25 PM CT (`resp_6b0784a9424d1e9e489a4d3c`) recorded Meta's cut-off signal as status `incomplete` with `incomplete_details.reason` `max_output_tokens` (`data/gate2-run/truncation-probe.json`). It picked the right item type, out of 21, for 97 of 118 held-out photos (primary overall 0.8220338983050848, macro 0.7952380952380952; secondary any-correct-label 100/118) (`data/gate2-run/holdout-results.json`, `server/score.ts`, `data/splits/holdout.txt`). Self-check: 15 flagged, 1 disagreement (`data/gate2-run/selfcheck-summary.json`). Pack agent: the official pack-practice run (output limit 2000) boxed lamps, vases, clocks, and keyboards and pad-wrapped a couch, piano, and bed. Ember had already created those boxes on turn 2; on turn 3 it called create_box again and the checker rejected both (`rejected: box already exists`); Ember carried on with the boxes it already had (`data/gate2-run/pack-practice.json`). Two earlier cut-off runs stopped on a call that used exactly 800 output tokens, the old per-answer limit (`data/gate2-run/ledger.csv`). Room-damage labels were tagged by us during sourcing, not by an outside person. The original four-type comparison matched those tags 25 of 32 times; rescored after merging Water and Flood, with no new live calls, it matched 31 of 32 times (`data/gate2-run/damage-results.json`). The 200-photo scale run was executed Friday, Nov 27, 2026 (CT), after owner Go t2169u (`data/gate2-run/scale-results.json`): 200 licensed photos in 67702 ms (177.24734867507607 items/min), this-run measured usage $0.0184731 ($0.0000923655 per photo), this-run reservation floor increment $0.087058001. Item-label score on the 168 item photos: 133/168, overall 0.7916666666666666, macro 0.7571428571428571, any-correct-label 139/168. Room-damage four-type comparison 3/32; rescored after merging Water and Flood, no new live calls, 30/32. Hard stop remains $6.00. No 401, 402, or billing halt. No Serper calls in the scale run.

---

## 0. Pre-flight (Before Any Key or Flag Changes)

1. Confirm Meta Model API account shows the **$10.00 hackathon credit** in billing (expected batch drop ~9:00 AM or ~2:00 PM CT, Wed Nov 25).
2. **Set Meta Billing spend alert at `$5.00`** on the Meta Billing dashboard before making the first API call (gives early email warning well under the `$6.00` code hard stop and `$10.00` event cap).
3. Verify clean repo baseline on `packout-ember-app`:
   - `npm test` -> exit 0
   - `npm run check` -> exit 0 (11/11 checkers in `checkers/run-all.mjs`, including `check-facts`)
   - `npm run build` -> exit 0
   - `npm run typecheck` -> exit 0
4. Keep `.env` untracked (`git status` must never show `.env` staged; `check-secrets` scans all commits). Configure server env only on the box/owner machine:
   - `APP_MODE=private` (never `live-demo` on a free-tier ephemeral disk)
   - `EMBER_LIVE_ENABLED=yes`
   - `MODEL_API_BASE=https://api.meta.ai/v1`
   - `MODEL_API_KEY=<from Meta Model API>`
   - `LEDGER_PATH=trace/ledger.jsonl`

---

## 1. Spend Guards Already Enforced in Code (Verify Before Calling)

- **Hard stop (`HARD_STOP_USD = 6.0` in `server/config.ts:8`):** `Ledger.reserve()` (`server/ledger.ts:70-89`) checks `totalUsd() + pendingUsd() + worstCaseUsd >= 6.00` synchronously before every request and throws `BudgetExceededError` if reached. Leaves **$4.00 untouched reserve** of the $10 cap.
- **Live-demo cap (`LIVE_DEMO_CAP_USD = 0.50` in `server/config.ts:10`):** Public deployments MUST default to `APP_MODE=replay` (`EmberClient` refuses to construct in `replay` mode, `server/ember-client.ts:35`). If `APP_MODE=live-demo` is ever enabled, `assertLiveDemoStorage()` (`server/config.ts:37-56`) requires `LIVE_PASSCODE`, `LEDGER_PERSISTENT=1`, and a writable persistent `LEDGER_PATH` (not Render's free-tier ephemeral disk), and caps `live_demo` spend at **$0.50**.
- **Output cap (`MAX_OUTPUT_TOKENS_LIMIT = 8_000` in `server/config.ts:12`):** Every call must supply an integer `maxOutputTokens` (`1..8000`).
- **Image & schema sanitization (`server/pricing.ts`):** Every image is decoded and re-encoded via `sharp` to a single-frame baseline JPEG (`SOF0`, `<= 512 px`, metadata stripped) *before* `estimateInputTokens()` and `reserve()`; `jsonSchema` must be `<= 16 KB` (`SCHEMA_MAX_BYTES = 16384`).
- **Failure accounting (`server/ember-client.ts:77-97`):** Pre-send failures release the reservation; post-send failures (5xx, timeout, non-JSON) charge full `reservation.usd` to `trace/ledger.jsonl` with `send_failed: true`.

---

## 2. Needed Repo Code Changes Before UI/Pipeline Live Runs (List Only — Do NOT Change Yet)

Inspecting the current Gate 1 codebase surfaced these concrete wiring gaps to fix when Gate 2 opens:
1. **`server/server.ts:265-268`:** `/api/live/*` currently returns `503 Live calls are not wired in Gate 1.` in non-replay modes; Gate 2 needs the live orchestration endpoints (run batch, self-check, pack agent, spreadsheet adapter) plus `LIVE_PASSCODE` check when `APP_MODE=live-demo`.
2. **`server/pricing.ts:40` (`RebuiltPart` / `rebuildPart`):** Currently only allows `type: "input_text"` and `type: "input_image"`. If Feature C (voice notes as audio input to `muse-ember-1.0`) passes the day-one smoke test, `RebuiltPart` and `estimateInputTokens()` must explicitly support and bound `input_audio` safely.
3. **`checkers/gate.json`:** Update `"gate": 2, "liveCallsAllowed": true` only at Gate 2 after Bridgett's Go (so `check-ledger` allows live entries in `trace/ledger.jsonl`).
4. **Viewport-level shown-ack (`README.md:12`):** Upgrade `/api/review/shown` trigger in `web/src/screens/Review.tsx` from render-mount to `IntersectionObserver` so rows ack when visible in the viewport.
5. **Token-estimate calibration (`server/pricing.ts:359-360`):** Verify whether `IMAGE_TOKENS_MAX = 2_000` and `SAFETY_FACTOR = 1.5` need tuning after Call #1 (see §3 #4 below for the safety ceiling rule).

---

## 3. Call #1: Single-Photo Smoke Test & Token Calibration (Target < $0.01)

Run **one** standalone script/request in `APP_MODE=private` with `prompts/item-draft.md`, **1** resized 512px CC BY 2.0 photo, `reasoningEffort: "minimal"`, `maxOutputTokens: 500`, and the `item_draft` JSON schema.

Check these **6 things immediately** on the response and the single row written to `trace/ledger.jsonl`:
1. **Endpoint & schema acceptance:** Does `POST https://api.meta.ai/v1/responses` accept `model: "muse-ember-1.0"`, `instructions`, `input` (`input_image` data URL), `reasoning: { effort: "minimal" }`, and `text.format` (`json_schema`, `strict: true`)?
2. **Response text extraction:** Confirm `extractText(json)` (`server/ember-client.ts:165-171`) returns valid JSON matching the schema (check `json.output_text` vs `json.output[].content[].text`).
3. **Usage object shape (`RULES.md` §Published prices, `server/pricing.ts:16-21`):**
   - Confirm `usage.input_tokens` **includes** `input_tokens_details.cached_tokens`.
   - Confirm `usage.output_tokens` **includes** `output_tokens_details.reasoning_tokens`.
   - Confirm `usage_missing` and `usage_suspect` are NOT triggered.
4. **Ledger floor vs actual billing calibration (`IMAGE_TOKENS_MAX` tuning rule — CRITICAL):**
   - Today `estimateInputTokens()` reserves `(textBytes/3 + 1 * 2000) * 1.5` input tokens per single image (`IMAGE_TOKENS_MAX = 2_000`, `SAFETY_FACTOR = 1.5`, `server/pricing.ts:359-360`).
   - Because `server/ember-client.ts:128` records `charge = Math.max(reservation.usd, computed)`, at the current reservation a [TARGET 2,000-photo] scale run could show `~$0.80` in the ledger (over its `$0.50` planned budget) vs `~$0.23` real spend. Therefore, **plan the scale run's budget check after calibration**.
   - **Hard calibration rule:** Never set the reservation (`IMAGE_TOKENS_MAX` / `SAFETY_FACTOR`) below the largest real per-photo token count seen on the first calls, plus the safety margin, so the `$6.00` hard stop stays a true ceiling.
   - **Unit-cost reporting rule:** Per-item cost in the demo video and `README.md` comes from the usage numbers Muse returns (`trace/ledger.jsonl` token counts at Meta's published rates), **not** the ledger's reservation floor.
5. **Prompt-prefix caching check (Call #2):** Done on Nov 25: a second identical calibration call returned 756 `cached_tokens` of 775 input tokens (`data/gate2-run/ledger.csv`). The later 118-photo holdout cached 372 of 39950 input tokens (0.93%) (`data/gate2-run/holdout-results.json`); do not treat that as a cached-prompt claim.
6. **Optional audio probe (for Feature C decision):** Run one 3-second spoken test note to `muse-ember-1.0` on day one to verify audio input works on `/v1/responses` *before* investing time building Feature C.

---

## 4. Gate 1 -> Gate 2 Run Sequence & Budget Envelope ($4.50 Planned / $6.00 Hard Stop)

Follow the build and test order from `docs/game-plan.txt` §§5, 7, 8, 10:

1. **[TARGET 50-photo] first batch run (Gate 1 exit milestone):**
   - 50 photos from the tune split in `data/splits/tune.txt` (never from `data/splits/holdout.txt`). 200 verified CC BY 2.0 photos are in `packout-ember-app/photos/manifest.csv` (`7` requests at 8 photos/request, `reasoning_effort: "minimal"`, fixed `prompts/item-draft.md` prefix).
   - Target cost: **< $0.05** (planned ~$0.006–$0.02 depending on `maxOutputTokens` calibration).
   - Verify: zero `usage_missing`, zero `send_failed`, 429 retry/backoff works if triggered, all 50 JSON lines parse cleanly, and `trace/ledger.jsonl` matches Meta Billing dashboard.
2. **Feature A + Feature B (Bulk inventory + Self-check pass):**
   - Run Feature B single-photo verification on items with `confidence < 0.80`, `high_value: true`, or non-null `brand`/`serial_number`.
   - Confirm disagreements between Pass 1 and Pass 2 route to `Review` with `needs_review: true` and an explicit `review_reason`. All AI output remains labeled as drafts needing human approval.
3. **Feature D (Pack agent):**
   - Run tool-calling loop (`list_items`, `create_box`, `assign_item_to_box`, `flag_missing_info`, `request_photo`, `write_room_summary`) over a room's drafted items. The official pack-practice log in `data/gate2-run/pack-practice.json` used drafted items; nobody approved those items first.
   - Expectation, not a measured result: verify that deterministic code checks reject invalid moves (for example a fragile item in a non-fragile box, or an item already in a box) and return the rejection string to Ember so Ember can change the plan if a later live run produces one. The official pack-practice log in `data/gate2-run/pack-practice.json` does not include a rejected packing move that Ember then fixed.
4. **Feature F (Trace & ledger reconciliation):**
   - Verify `Trace` screen renders live `trace/ledger.jsonl` rows, CT timestamps, prompt hashes, and exact totals matching Meta Billing.
   - Save JSONL + CSV trace exports and a Meta Billing screenshot.
5. **Feature E (Spreadsheet adapter, scoped per Gate 1 Evidence Report):**
   - Build for one clearly labeled sample adjuster layout (do NOT use a third-party estimating-template name unless the official template is downloaded, opened, and passes an import test; RULES.md R8).
   - Expectation, not a measured result: when the spreadsheet adapter is built, verify Ember emits the safe column-mapping DSL, a validator catches bad columns/types/totals/blank cells, and Ember can change the mapping in <= 3 tries. The adapter is not built yet, and `data/gate2-run/` has no live mapping-repair run.
6. **Feature C (Voice notes):**
   - Build ONLY if the day-one audio probe on `muse-ember-1.0` succeeded; otherwise omit rather than using any non-Ember transcription model.
7. **Holdout run ([TARGET 200 labeled photos]; planned cap $0.50):**
   - The frozen item-label holdout is 118 Open Images photos with human-verified labels in `data/splits/holdout.txt`, cut by a deterministic stratified rule (documented in that file's header) so every label with two or more photos appears in both holdout and `data/splits/tune.txt`. Tune stays 50. Do not use holdout ids for prompt tuning or the 50-photo run. Damaged-room photos are scored separately as a room-damage-type set (`data/splits/room-damage.txt`) and are not counted in the item-label holdout. The demo pool is 206 photos in `photos/manifest.csv` (168 Open Images, 32 damaged-room, 6 exterior). 200 of those (168 Open Images V7 + 32 damaged-room) were the Nov 27 scale set. The [TARGET 200-photo] holdout is a sourcing target; the true holdout size is the count in `data/splits/holdout.txt`.
   - Score item-label holdout predictions against Open Images human labels only, reporting overall accuracy, a per-label breakdown, and macro (per-label-averaged) accuracy (`server/score.ts`). Score damaged-room photos separately against their room-damage-type labels.
   - Record true measured overall, per-label, and macro accuracy (never invented or mock) and publish the complete **Misses** list in `README.md`.
8. **Scale run ([TARGET 2,000 photos]; budget check planned after Call #1/#2 calibration, planned cap $0.50 real spend):**
   - The scale target is [TARGET 2,000 photos] (250 batches of 8). The licensed pool is 206 photos in `photos/manifest.csv` (168 Open Images, 32 damaged-room, 6 exterior). The Nov 27 scale run used 200 of them (168 item + 32 damaged), not 2,000.
   - Plan the scale run's budget check *after* Call #1/#2 `IMAGE_TOKENS_MAX` calibration (note: uncalibrated `IMAGE_TOKENS_MAX = 2_000` would reserve `~$0.80` in the ledger vs `~$0.23` real).
   - Record exact measured items/minute, total tokens, total USD, and USD/item (from Muse's returned usage numbers, not the ledger reservation floor) for `README.md` and the 3-minute demo video.
9. **Freeze to Replay mode & Gate 2 double-check:**
   - Capture recorded outputs from the live run into replay fixtures/snapshots so public deployment runs with `APP_MODE=replay` and `$0` visitor spend.
   - Run `npm test`, `npm run check`, `npm run build`, `npm run typecheck`, and send diff + logs to both read-only reviewers.

---

## 5. Abort / Stop Rules

Stop live runs immediately and escalate if ANY of these happen:
- `trace/ledger.jsonl` total approaches `$5.00` (Meta Billing alert) or hits `$6.00` hard stop.
- Meta Billing page shows higher spend than `trace/ledger.jsonl` (reconcile before continuing).
- Any `usage_missing` or repeated `usage_suspect` flag appears on real responses.
- Any model ID other than `muse-ember-1.0` or non-Meta endpoint appears anywhere.
