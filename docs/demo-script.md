# PackOut Ember — 3-Minute Demo Video Script (v1, Gate 2 Prep)

- **Target runtime:** 2:45 to 2:55 (hard cap: 3:00 per Official Rules, https://cerebralvalley.ai/e/muse-ember-hackathon/details)
- **Model:** `muse-ember-1.0` via the Meta Model API (`https://api.meta.ai/v1`, Standard mode; zero other AI models)
- **Screens shown (all 7, in order or workflow flow):** `Job` -> `Customer & Claim` -> `Run` -> `Review` -> **`Pack` (main moment)** -> `Export` -> `Trace`
- **Persistent UI element visible on all 7 screens:** Read-only `ClaimHeader` (`Jordan Ellery` · `active` · `MOCK` · `Claim MOCK-CLM-2026-000417` · `Carrier Example Mutual Insurance` · `Adjuster Avery Quinlan`, `packout-ember/data/fixtures/claim.json`)
- **Note on numbers:** Any metric wrapped in `[MEASURED IN GATE 2: ...]` must be filled only from real Gate 2 run logs (`packout-ember/trace/ledger.jsonl`, `packout-ember/photos/manifest.csv`, and holdout/scale run outputs) before recording. Never speak unmeasured or fixture numbers as live results. Per-item cost spoken in the video comes from the usage numbers returned by Muse, not the worst-case ledger reservation floor.

---

## General Demo Design Patterns (Our Own Words, Zero Copied Quotes)

From reviewing Meta's official winners post (`https://dev.meta.ai/resources/blog/meet-the-winners-of-the-meta-global-ai-developer-hackathon`, summarized in `docs/game-plan.txt` §3), winning demos share seven structural habits (described here in our own words, with no lines or quotes taken from any other team):

1. **Working software on screen within the first 20 seconds, under 3 minutes.** Start inside the running app rather than on slides.
2. **Anchor on one concrete operational bottleneck.** Show real household contents and damaged-room inventory work after a fire or flood before items can be packed or billed.
3. **Demonstrate deterministic validation catching and repairing an AI error.** Show this twice: in **Review** (second single-photo Ember check flagging a shaky brand or high-value line for human approval) and in **Pack** (centerpiece: deterministic validator rejecting an invalid box move and feeding the error back to Ember to repair).
4. **State each model's role in one clear sentence.** Here `muse-ember-1.0` handles bulk item drafting, the single-photo verification pass, the Pack tool-calling loop, and the spreadsheet column-mapping adapter.
5. **Show real measured counts, unit cost from Muse usage, and public misses.** Point judges directly to **Trace**, the Meta Billing screenshot, and the repo's holdout misses list.
6. **Be explicit about hard boundaries.** State plainly that Ember drafts and suggests; it never guesses unseen serials, decides insurance coverage, or finalizes any line or box without human approval.
7. **Close with the public GitHub repository and live Replay URL.**

---

## Shot-by-Shot Script (Target 2:50)

### 0:00 – 0:15 | Hook & Screen 1: `Job` (15s)
- **Visual:** Start directly inside the live app on **1. Job** (`Job rooms` at 1920x1080). The read-only **ClaimHeader** (`Jordan Ellery`, `active`, `MOCK`, `MOCK-CLM-2026-000417`, `Example Mutual Insurance`, `Avery Quinlan`) is visible at the top. Click into a room (e.g., `Living room` and `Affected rooms`) to show intake photos of household contents and damaged rooms (`packout-ember/photos/manifest.csv`).
- **Narration:**
  > "After a house fire or flood, every item in every room has to be photographed, described, packed into tracked boxes, and handed to an insurance adjuster before anything leaves the home. Crews still type these lists by hand. I built PackOut Ember during this hackathon with AI coding help. Inside the app, every AI step runs on Muse Ember inside a $10 cap—and a person approves every line."

### 0:15 – 0:30 | Screen 2: `Customer & Claim` (15s)
- **Visual:** Click **2. Customer & Claim** in the left navigation. Notice the same **ClaimHeader** stays pinned above the workspace. Briefly scroll past the five read-only cards (**Customer**, **Claim**, **Adjuster**, **Company & crew**, **Schedule & scope**), highlighting the `MOCK` banner, the `NEW` field badges (phone, policy number, date of loss, type of loss `Fire (kitchen)`, adjuster phone), and `Rooms in scope` / `Client instructions` (`packout-ember/data/fixtures/claim.json`).
- **Narration:**
  > "Every job opens on the full claim record—insured, policy and loss details, adjuster, crew, and rooms in scope, shown here with clearly labeled MOCK sample data—and that read-only claim header stays visible on every screen so crews never mix up a file."

### 0:30 – 1:00 | Screen 3: `Run` — Bulk Drafts at Scale (30s)
- **Visual:** Click **3. Run**. ClaimHeader remains visible at top. Show the KPI cards (`Draft items`, `Closer look flagged`, `Demo photo pool`, batch size `8` at `512 px`, `minimal` reasoning effort with a fixed cached system prompt) and live/recorded counters for `[MEASURED IN GATE 2: target 2,000-photo scale run (or the true licensed count of 200 in photos/manifest.csv, if that is still the ready count by Sun Nov 29) — items processed, items/minute, total USD from Muse usage]`. Filter by `Living room` and `Affected rooms` to show structured draft rows (explicitly labeled as drafts needing human approval: description, category, observed condition, damage notes, fragile/electronics/high-value flags, confidence).
- **Narration:**
  > "Muse Ember processes room photos eight per request at 512 pixels using structured JSON output and a fixed cached system prompt. Across our `[MEASURED IN GATE 2: N]`-photo run, PackOut Ember drafted `[MEASURED IN GATE 2: items]` draft lines at `[MEASURED IN GATE 2: items/min]` items a minute for `[MEASURED IN GATE 2: $X.XX total / $0.000X per item from Muse usage]`."

### 1:00 – 1:25 | Screen 4: `Review` — Self-Check Pass & Human Sign-Off (25s)
- **Visual:** Click **4. Review**. ClaimHeader stays visible at top. Show a flagged item from the **Needs a closer look** section where Feature B (single-photo second Ember pass) disagreed with the first pass or flagged a low-confidence / high-value item (no "approve all" button; each row renders and sends `/api/review/shown` before Approve/Edit/Reject unlocks). Click **Edit** on one line, verify/correct a field, and click **Approve**.
- **Narration:**
  > "Low-confidence lines, high-value flags, and any brand or serial claim trigger a second single-photo Ember check. When the two passes disagree, the draft waits here in Review with the reason shown. There is no 'approve all' button—nothing becomes final until a person checks the photo and signs off."

### 1:25 – 2:05 | Screen 5: `Pack` — MAIN MOMENT: Checked Tool-Calling Agent (40s)
- **Visual (spend the most time and let the tool log breathe):** Click **5. Pack**. ClaimHeader stays visible at top. Show the Living room approved items entering the Pack agent (`muse-ember-1.0` tool-calling loop):
  1. `list_items(room: "Living room")`
  2. `create_box(box_id: "LR-01", size: "medium", fragile: true)`
  3. `assign_item_to_box` calls assigning items to `LR-01`
  4. **The caught mistake (red badge in the tool log):** `assign_item_to_box` rejected by deterministic code (e.g., item already in `LR-01` — one item, one box — or fragile item placed in an overweight box), with the rejection reason returned to Ember
  5. Ember corrects the assignment / calls `flag_missing_info` for an electronics item missing a serial photo, and finishes with `write_room_summary`
  6. Show the human **Approve box** button unlocking only once every line in that box is approved on Review, and click **Approve box**.
- **Narration:**
  > "This is the heart of PackOut Ember: the Pack agent. Over a room's approved items, Muse Ember calls six real tools—listing items, creating boxes, assigning items, flagging missing serial photos, and writing the room summary. Deterministic code checks every tool call. Here, code rejects putting an already-boxed or fragile item into the wrong box and sends the reason straight back to Ember to fix. And even then, a box only locks when a person approves it here."
  *(Leave a 2-second silent beat on the rejected -> recovered tool-log step so judges can read it.)*

### 2:05 – 2:25 | Screen 6: `Export` — Ember Coding Adapter & Human Confirm (20s)
- **Visual:** Click **6. Export**. ClaimHeader stays visible at top. Show the spreadsheet adapter flow (a sample adjuster spreadsheet layout uploaded -> Ember writes column mapping in the safe mapping DSL -> code validator catches an invalid column/type and sends it back to Ember to repair -> validation passes) and click **Confirm export**, showing the modal gate (`Approved inventory lines`, `Approved boxes`) before **Download CSV** / `.xlsx` unlocks.
- **Narration:**
  > "Next, Export. We upload a sample adjuster spreadsheet layout, Muse Ember writes the column mapping, and our validator checks required columns, types, and totals—feeding any error back to Ember to repair. Unapproved lines stay out, and downloading still requires an explicit human confirmation."

### 2:25 – 2:45 | Screen 7: `Trace` — Prompt/Token Ledger, Holdout & Honest Limits (20s)
- **Visual:** Click **7. Trace**. ClaimHeader stays visible at top. Show live `trace/ledger.jsonl` rows (`time` CT, `feature`, `model: muse-ember-1.0`, `reasoning_effort`, `input / cached / output / reasoning tokens`, `cost_usd`, `prompt_file` + SHA-256 hash, `response_id`) and the topbar spend meter (`[MEASURED IN GATE 2: $X.XX] / $6.00` hard stop). Flash the Gate 2 holdout summary (`[MEASURED IN GATE 2: overall, per-label, and macro accuracy on the item-label holdout in data/splits/holdout.txt (118 photos today; [TARGET 200-photo] remains a sourcing target)]` + public Misses list) and the Meta Billing screenshot under $10.
- **Narration:**
  > "Every single Ember call is written to the trace ledger with its prompt hash, token counts, cached hits, and cost behind a $6 hard stop. On our `[MEASURED IN GATE 2: N]`-photo holdout, accuracy was `[MEASURED IN GATE 2: XX%]`, and every miss is public in the repo. Plainly: PackOut Ember does not guess unseen serials, decide coverage, or replace a person."

### 2:45 – 2:55 | Close (10s)
- **Visual:** Show end card overlay or clean workspace footer with:
  - Total measured spend & unit cost from Muse usage (`[MEASURED IN GATE 2: $X.XX total / $0.000X per item]`)
  - Model: `muse-ember-1.0` only
  - Public GitHub repo: `github.com/Bridgett50/packout-ember`
  - Live Replay URL on Render: `[DEPLOYED AFTER OWNER GO]`
- **Narration:**
  > "Seven screens, one model—Muse Ember—and a person approving every line and box. Try the Replay demo and read the full trace and holdout misses in the repo below."

---

## Production & Publishing Notes (Free Tools on Box, Only After Owner Go)
- **Capture:** Playwright / headless Chrome at `1920x1080` against a recorded Replay / seeded Gate 2 run (`$0`).
- **Editing & subtitles:** `ffmpeg` cuts/joins clips and burns in `.srt` captions so silent reviewers can follow every beat.
- **Voiceover:** Piper (local, free open-source TTS) or Bridgett's own recording. No background music unless a confirmed free-license track is attached and credited.
- **YouTube description template:**
  - Title: `PackOut Ember — AI Insurance Contents Packout on Muse Ember (muse-ember-1.0)`
  - Chapters: `0:00 Hook & Job`, `0:15 Customer & Claim`, `0:30 Bulk Drafts (Run)`, `1:00 Self-Check & Human Review`, `1:25 Pack Agent Tool Loop`, `2:05 Export & Mapping Validator`, `2:25 Trace, Holdout & Limits`, `2:45 Close`
  - Model used: `muse-ember-1.0` via Meta Model API (all AI steps; no other models)
  - Public repo & Replay URL (added only after Bridgett's Go on Dec 1).
