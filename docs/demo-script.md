# PackOut Ember — 3-Minute Demo Video Script (v1, Gate 2 Prep)

- **Target runtime:** 2:45 to 2:55 (hard cap: 3:00 per Official Rules, https://cerebralvalley.ai/e/muse-ember-hackathon/details)
- **Model:** `muse-ember-1.0` via the Meta Model API (`https://api.meta.ai/v1`, Standard mode; zero other AI models)
- **Screens shown (all 7, in order or workflow flow):** `Job` -> `Customer & Claim` -> `Run` -> `Review` -> **`Pack` (main moment)** -> `Export` -> `Trace`
- **Persistent UI element visible on all 7 screens:** Read-only `ClaimHeader` (`Jordan Ellery` · `active` · `MOCK` · `Claim MOCK-CLM-2026-000417` · `Carrier Example Mutual Insurance` · `Adjuster Avery Quinlan`, `packout-ember-app/data/fixtures/claim.json`)
- **Note on numbers:** Any metric wrapped in `[MEASURED IN GATE 2: ...]` must be filled only from the committed Gate 2 export (`data/gate2-run/`, especially `data/gate2-run/holdout-results.json` and `data/gate2-run/ledger.csv`) and `photos/manifest.csv` before recording. Never speak unmeasured or fixture numbers as live results. Per-item cost spoken in the video comes from the usage numbers returned by Muse, not the worst-case ledger reservation floor.

---

## General Demo Design Patterns (Our Own Words, Zero Copied Quotes)

From reviewing Meta's official winners post (`https://dev.meta.ai/resources/blog/meet-the-winners-of-the-meta-global-ai-developer-hackathon`, summarized in `docs/game-plan.txt` §3), winning demos share seven structural habits (described here in our own words, with no lines or quotes taken from any other team):

1. **Working software on screen within the first 20 seconds, under 3 minutes.** Start inside the running app rather than on slides.
2. **Anchor on one concrete operational bottleneck.** Show real household contents and damaged-room inventory work after a fire or flood before items can be packed or billed.
3. **Demonstrate deterministic validation.** Show this in **Review** (the second single-photo Ember check that disagreed on one of 15 flagged tune drafts, `data/gate2-run/selfcheck-summary.json`, plus close-call item types a person catches) and in **Pack** (the deterministic tool checker is in the loop; narrate only what the live log in `data/gate2-run/pack-results.json` actually shows).
4. **State each model's role in one clear sentence.** Here `muse-ember-1.0` handles bulk item drafting, the single-photo verification pass, and the Pack tool-calling loop. A spreadsheet column-mapping adapter is planned; `data/gate2-run/` has no live mapping-repair run.
5. **Show real measured counts, unit cost from Muse usage, and public misses.** Point judges directly to **Trace**, the Meta Billing screenshot, and the repo's holdout misses list.
6. **Be explicit about hard boundaries.** State plainly that Ember drafts and suggests; it never guesses unseen serials, decides insurance coverage, or finalizes any line or box without human approval.
7. **Close with the public GitHub repository and live Replay URL.**

---

## Shot-by-Shot Script (Target 2:50)

### 0:00 – 0:15 | Hook & Screen 1: `Job` (15s)
- **Visual:** Start directly inside the live app on **1. Job** (`Job rooms` at 1920x1080). The read-only **ClaimHeader** (`Jordan Ellery`, `active`, `MOCK`, `MOCK-CLM-2026-000417`, `Example Mutual Insurance`, `Avery Quinlan`) is visible at the top. Show the exterior-first gate first: the six required single-family types, including driveway / loading access, address, and entry stills with time and date, and GPS labeled fictional. Those stills are licensed CC BY 2.0 stand-ins, not photos of the fictional loss address (`data/fixtures/ops.json`). Then show the additions beyond Lovable: the fictional assignment-email intake (every field confirmed by a person), the inspection appointment, staging teams on separate locations, and a room placard on record (`data/fixtures/claim.json`). Click into a room (e.g., `Living room`) to show the generated MOCK placard (not a photo of a real house) and the licensed intake photos (`photos/manifest.csv`).
- **Narration:**
  > "After a house fire or flood, every item in every room has to be photographed, described, packed into tracked boxes, and handed to an insurance adjuster before anything leaves the home. Crews still type these lists by hand. I built PackOut Ember during this hackathon with AI coding help, around the gates already designed in my Lovable PackOut app. Inside the app, every AI step runs on Muse Ember inside a $6 hard stop inside the $10 hackathon cap—and a person approves every line. The job starts outside the house: required driveway, address, and entry photos with the time and date. The assignment arrives as a fictional email, a person confirms every field, each room gets a placard that stays until packout is done, and teams stage at separate locations."

### 0:15 – 0:30 | Screen 2: `Customer & Claim` (15s)
- **Visual:** Click **2. Customer & Claim** in the left navigation. Notice the same **ClaimHeader** stays pinned above the workspace. Briefly scroll past the read-only cards (**Customer**, **Claim**, **Adjuster**, **Company & crew**, **Schedule & scope**, **Staging locations**), highlighting the `MOCK` banner, the confirmed inspection appointment (`Nov 14, 2026, 10:00 AM–12:00 PM CT` from `data/fixtures/claim.json`), the `NEW` field badges, and `Rooms in scope`. Then show the consent packet (Work, Packout, Discard, Offsite Storage, Final Review / Completion Signoff) with MOCK SignaturePad receipts, the recorded send-to-carrier (`MOCK-SEND-001`, no live mailbox), and the carrier-rules note that those rules are never auto-applied (`data/fixtures/ops.json`).
- **Narration:**
  > "Every job opens on the full claim record—insured, policy and loss details, adjuster, crew, the inspection appointment, rooms in scope, and staging teams, shown here with clearly labeled MOCK sample data—and that read-only claim header stays visible on every screen so crews never mix up a file. The Lovable consent packet is MOCK e-signed here, sent to the carrier on the record, and carrier rules are shown, never auto-applied."

### 0:30 – 1:00 | Screen 3: `Run` — Bulk Drafts at Scale (30s)
- **Visual:** Click **3. Run**. ClaimHeader remains visible at top. Show the MOCK approval room-scan materials_needed draft (contents, condition, boxes, wrap, picture boxes, wardrobe boxes, dish packs, tools, and labor or vendor) from the recorded `muse-ember-1.0` call in `data/gate2-run/lovable-flow-results.json`, replayed in `data/fixtures/ops.json`, clearly labeled as a MOCK approval estimate, not a live vendor order. Then show the KPI cards (`Draft items`, `Closer look flagged`, `Demo photo pool`, batch size `8` at `512 px`, `minimal` reasoning effort) and the measured 200-photo scale counters from `data/gate2-run/scale-results.json`: 200 photos, 67702 ms, 177.24734867507607 items/min, this-run measured usage $0.0184731, $0.0000923655 per photo. Also put the exact held-out cost on screen: $0.010980788 total, $0.00009306 per photo from Muse usage (`data/gate2-run/holdout-results.json`). Filter by `Living room` and `Affected rooms` to show structured draft rows (explicitly labeled as drafts needing human approval: description, category, observed condition, damage notes, fragile/electronics/high-value flags, confidence).
- **Narration:**
  > "Muse Ember processes room photos eight per request at 512 pixels using structured JSON output. After the inspection, a recorded muse-ember-1.0 room-scan drafts contents, condition, and materials needed—boxes, wrap, picture boxes, wardrobe boxes, dish packs, tools, and labor or vendor—and a person approves that estimate (`data/fixtures/ops.json`, `data/gate2-run/lovable-flow-results.json`). Those two Job/Run/Review flow calls measured $0.0010949 (`data/gate2-run/lovable-flow-results.json`). On the 200 licensed photos, it drafted the set in 68 seconds, about 177 items a minute, at $0.0000923655 per photo from Muse usage — $0.0184731 for that run (`data/gate2-run/scale-results.json`). On the frozen 118-photo holdout, it picked the right item type, out of 21, for 97 of 118 photos (`data/gate2-run/holdout-results.json`)."

### 1:00 – 1:25 | Screen 4: `Review` — Self-Check Pass & Human Sign-Off (25s)
- **Visual:** Click **4. Review**. ClaimHeader stays visible at top. Show the packout-day check first (`data/fixtures/ops.json`): a Bedroom pair of licensed tune-set stills with Ember's own flag `different room, check the pairing` labeled as Ember's result (`data/gate2-run/same-room-packout-day-results.json`, response `resp_6b0a10b19de605ab49b44225`, measured $0.0002163). Then the Living room, Bedroom, and Kitchen pairs, which a person relabeled `different room, check the pairing` after Ember found those stills did not match; the Kitchen pair was not re-run through Ember. Accept and Reject buttons are on each flag. Then show Discard Authorization (Lovable): the hold photo and both insured and carrier MOCK SignaturePad sign-offs, clearly labeled as a demo receipt, not a legal e-sign (`data/fixtures/ops.json`). Then show a flagged item from the **Needs a closer look** section where Feature B (single-photo second Ember pass) disagreed with the first pass or flagged a low-confidence / high-value item (no "approve all" button; each row renders and sends `/api/review/shown` before Approve/Edit/Reject unlocks). Click **Edit** on one line, verify/correct a field, and click **Approve**.
- **Note:** Store links are auto-matched and labeled, and a person can reject any of them. The on-screen label is "Auto-matched: similar item," with Ember's reason shown next to it. These are similar replacements for pricing, not a claim that the exact item was found. In the video, do not imply that the exact item was found.
- **Narration:**
  > "On packout day, Muse Ember compares the later still with the original inspection photo. Ember found the first Living room and Bedroom stills did not match; a person then relabeled those flags, and the Kitchen pair was not re-run through Ember (`data/fixtures/ops.json`). A later same-room-type Bedroom compare of two licensed tune-set stills is shown as Ember's own result: different room, check the pairing (`data/fixtures/ops.json`, `data/gate2-run/same-room-packout-day-results.json`). A person still has to accept or reject each flag. Discard Authorization stays on hold until both the insured and the carrier have signed, with a photo on the hold. Low-confidence lines, high-value flags, and any brand or serial claim also trigger a second single-photo Ember check. When the two passes disagree, the draft waits here in Review with the reason shown. Store links are auto-matched and labeled, and a person can reject any of them. The label is Auto-matched: similar item, with Ember's reason next to it — a similar replacement for pricing, not a claim that the exact item was found. There is no 'approve all' button—nothing becomes final until a person checks the photo and signs off."

- **Note on this Pack log:** The Review shot may show a person approving one line before Pack. The official Pack log in `data/gate2-run/pack-practice.json` used drafted items; nobody approved those items first. Pack narration must say drafted items, not approved items.

### 1:25 – 2:05 | Screen 5: `Pack` — MAIN MOMENT: Checked Tool-Calling Agent (40s)
- **Visual (spend the most time and let the tool log breathe):** Click **5. Pack**. ClaimHeader stays visible at top. Show the supplies/trucks/storage estimate plan first (plan only, not a vendor order), the MOCK paper QR labels, and the chain-of-custody log (`data/fixtures/ops.json`). Then show pack-back as its own phase: In storage, Cleaning, Ready for pack-back, On the truck, Delivered to room, Closed, with a licensed still to advance and the insured's MOCK signature on delivery and close. Then show the Living room drafted items entering the Pack agent (`muse-ember-1.0` tool-calling loop):
  1. `list_items(room: "Living room")`
  2. `create_box` for `box-fragile-1` (medium, fragile) and `box-standard-1` (medium, not fragile)
  3. On turn 2 Ember created `box-fragile-1` and `box-standard-1`. On turn 3 it called `create_box` again for those same ids; the checker rejected both (`rejected: box already exists`). On turn 4 Ember carried on with the boxes it already had: it assigned the lamps, vases, and clocks to `box-fragile-1` and the keyboards to `box-standard-1`, and `pad_wrap_item` for the couch, piano, and bed. That sequence is in the official log `data/gate2-run/pack-practice.json`. The earlier cut-off runs (`data/gate2-run/pack-practice-first.json`, `data/gate2-run/pack-practice-second.json`) stopped on a call that used exactly 800 output tokens, the old per-answer limit, and are not this demo's log.
  4. Show `flag_missing_info` for electronics items missing a serial, and finish with `write_room_summary`. The same deterministic checker is unit-tested in `tests/pack-tools.test.ts`.
  5. Show the human **Approve box** button unlocking only once every line in that box is approved on Review, and click **Approve box**.
- **Narration:**
  > "Paper QR labels and a chain-of-custody log travel with each box. Pack-back is a later phase of its own, from In storage through Closed, and a photo plus the insured's signature close the loop. The supplies plan is an estimate only, not a live order. Then the Pack agent: over a room's drafted items, Muse Ember calls real tools—listing items, creating boxes, assigning carton items, pad-wrapping large furniture, flagging missing serial photos, and writing the room summary. Deterministic code checks every tool call. In this live run Ember opened a fragile box and a standard box. Ember tried to open the same two boxes a second time, the checker refused the duplicates, and Ember carried on with the boxes it already had: it boxed the lamps, vases, clocks, and keyboards in those boxes, and pad-wrapped the couch, piano, and bed. That sequence is in data/gate2-run/pack-practice.json. A box still only locks when a person approves it here."

### 2:05 – 2:25 | Screen 6: `Export` — Approved Lines & Human Confirm (20s)
- **Visual:** Click **6. Export**. ClaimHeader stays visible at top. Show **Carrier Review (hides internal notes)** first, then toggle **Insured view**. Point out that internal notes are hidden and that paid or Sponsored links are never in the adjuster packet (`data/fixtures/ops.json`). Then show approved inventory lines only, the **Confirm export** human gate, and the official-template XactContents contents import (`server/export.ts`). The spreadsheet column-mapping adapter is not built yet, and `data/gate2-run/` has no live mapping-repair run. Put a visible placeholder on screen: `[MEASURED IN GATE 2: mapping repair run, if one occurs]`.
- **Narration:**
  > "Next, Export. Carrier Review hides internal notes, and paid links never go in the adjuster packet. The official-template XactContents file holds only approved lines, and downloading still requires an explicit human confirmation. A spreadsheet mapping adapter is not built yet. There is no measured live mapping-repair run in data/gate2-run/."

### 2:25 – 2:45 | Screen 7: `Trace` — Prompt/Token Ledger, Holdout & Honest Limits (20s)
- **Visual:** Click **7. Trace**. ClaimHeader stays visible at top. Show the committed ledger export `data/gate2-run/ledger.csv` (and Trace replay fixture) with rows for `time` CT, `feature`, `model: muse-ember-1.0`, `reasoning_effort`, `input / cached / output / reasoning tokens`, `cost_usd`, `prompt_file` + SHA-256 hash, `response_id` and the topbar spend meter (ledger reservation floor $0.231925813 / $6.00 hard stop; measured usage $0.058055196). Flash the Gate 2 holdout summary from `data/gate2-run/holdout-results.json` (It picked the right item type, out of 21, for 97 of 118 held-out photos; primary overall 0.8220338983050848, macro 0.7952380952380952; secondary any-correct-label 100/118 or 0.8474576271186441; close-call Review cases: five chests of drawers called cabinetry, three sofa beds called couches) plus the public misses list. Also flash the 200-photo scale summary from `data/gate2-run/scale-results.json`: 133/168 item photos correct, overall 0.7916666666666666, $0.0000923655 per photo. Also show the Meta Billing screenshot under the $10 hackathon cap.
- **Narration:**
  > "Every single Ember call is written to the trace ledger with its prompt hash, token counts, and cost behind a $6 hard stop. Measured usage across 150 calls is $0.058055196 (`data/gate2-run/summary.json`). It picked the right item type, out of 21, for 97 of 118 held-out photos (`data/gate2-run/holdout-results.json`). On the 200-photo scale run, 133 of 168 item photos were right, at $0.0000923655 each (`data/gate2-run/scale-results.json`). Every miss is public in the repo. Most of the misses are close calls a person catches in Review — chests of drawers called cabinetry, sofa beds called couches. Plainly: PackOut Ember does not guess unseen serials, decide coverage, or replace a person."

### 2:45 – 2:55 | Close (10s)
- **Visual:** Show end card overlay or clean workspace footer with:
  - Total measured spend & unit cost from Muse usage ($0.058055196 total across 150 calls in `data/gate2-run/summary.json`, including $0.0010949 for the two Job/Run/Review flow calls in `data/gate2-run/lovable-flow-results.json` and $0.0002163 for the later same-room-type packout-day call in `data/gate2-run/same-room-packout-day-results.json`, already included in that 150-call export; scale-run unit cost $0.0000923655 per photo in `data/gate2-run/scale-results.json`)
  - Model: `muse-ember-1.0` only
  - Public GitHub repo: `github.com/Bridgett50/packout-ember-app`
  - Public GitHub repo only in this cut (a live Replay URL is added only after it is deployed). A Meta Billing screenshot is not in this cut; spend figures on screen come from `data/gate2-run/summary.json`.
- **Narration:**
  > "Seven screens, one model—Muse Ember—and a person approving every line and box. After this ships, PackOut can be paid when the insured buys a replacement from their own replace screen, and can show vetted Sponsored help for housing, movers, storage, and cleanup. Ember never picks a match for a commission, and those paid links never go in the adjuster packet. That money model is a roadmap, not built in this demo. Try the Replay demo and read the full trace and holdout misses in the repo below."

---


---

## Spoken narration for the assembled cut (Nov 27, 2026, CT)

The quoted paragraphs in the shot-by-shot script above are the full source wording. The 3:00 official cap cannot fit that wording at a clear speaking pace, so the assembled video uses this tightened spoken cut. Voice says in plain words what muse-ember-1.0 is looking at and deciding. Exact measured costs and response IDs appear in burned-in captions and on-screen callouts, traced to data/gate2-run/. This cut is a $0 replay of already-recorded live calls. Captions follow the wording below (captions also print the dollar amounts and IDs).

Assembled files (v1 kept untouched):
- v1 stills cut: submission/video/packout-ember-demo.mp4 (170.164 s, Piper en_US-kristin-medium)
- v2 screen-recording cut: submission/video/packout-ember-demo-v2.mp4 (173.733 s / 2:54, 1920x1080 H.264, Piper en_GB-cori-high, no music). Same spoken words as below.

### 0:00 Job
> "This is a zero-dollar replay of PackOut Ember on muse-ember-1.0 — the live calls were already recorded. The spend cap is 6 dollars, inside the 10 dollar hackathon cap. Licensed stills stand in for a fictional loss: Jordan Ellery, claim MOCK-CLM-2026-000417. Assignment intake and the inspection appointment are MOCK confirmed."

### 0:26 Customer & Claim
> "The consent packet uses MOCK SignaturePad receipts, not legal e-signs. Send to carrier is a recorded MOCK send. Carrier rules are never auto-applied."

### 0:36 Run
> "On Run, muse-ember-1.0 looks at room photos and drafts contents, condition, and materials needed. The recorded room-scan cost and response ID are on the callout. Dana Whitfield's approval is a MOCK estimate, not a vendor order. A later scale run covered 200 photos. On holdout, Ember typed 97 of 118 item photos." (data/gate2-run/scale-results.json, data/gate2-run/holdout-results.json)

Callout (room-scan): measured $0.0006626, resp_6b09eb9fc9e8280cd4ec40a2, 2:44:15 PM CT Nov 27, 2026, data/gate2-run/lovable-flow-results.json.
Callout (scale / holdout): scale 200 photos, 68 seconds, ~177 items/min, measured $0.0184731, $0.0000923655 per item photo (data/gate2-run/scale-results.json); holdout 97 of 118, measured $0.010980788 (data/gate2-run/holdout-results.json).

### 0:59 Review
> "On Review, Ember compares inspection stills with later stills and flags what changed. The first packout-day compare cost and response ID are on the callout. A person later relabeled Living, Bedroom, and Kitchen as different room, check the pairing. The Kitchen pair was not re-run. We then ran one same-room-type compare on two credited Bedroom stills. Ember's own flag is different room, check the pairing. Cost and response ID are on the callout. A person can accept or reject. Discard needs both MOCK sign-offs. On this replay job, product lines have no store match yet. When Ember auto-matches a link, it is labeled similar item, not the exact item."

Callout (first packout-day): measured $0.0004323, resp_6b09eba17407046286cf437f, 2:44:17 PM CT Nov 27, 2026, lovable-flow-results.json.
Callout (same-room-type): measured $0.0002163, resp_6b0a10b19de605ab49b44225, 5:22:26 PM CT Nov 27, 2026, same-room-packout-day-results.json. Ember's flag: different_room_check_pairing. Licensed tune-set stand-ins, not two visits to the same house.
Callout (product lookup): ledger totals only — 17 product-search-phrase $0.000739400; 23 product-pick $0.002951640. This replay job has no store match yet; no per-item response ID is shown.

### 1:42 Pack
> "Pack uses paper QR labels and a chain of custody. Pack-back is a later phase. Ember can call tools on drafted items, one item per box. A checker refused duplicate IDs. The official pack-practice run was 7 muse-ember-1.0 calls. The measured total and first and last response IDs are on the callout."

Callout (official pack-practice): 7 pack_agent calls at 6:02 PM CT Nov 25, 2026, measured $0.002174088, first resp_6b07771c3bd7b64f21ff4ec3, last resp_6b07772527a579f7ad794fdf, ledger.csv; tool log in pack-practice.json.

### 2:02 Export
> "Export hides crew-only notes on the server. There are no paid links in this demo. A person still confirms before anything leaves."

### 2:10 Trace / cost summary
> "Cost summary, from the official ledger: 150 recorded muse-ember-1.0 calls. The measured total is on the callout. Hard stop 6 dollars, inside the 10 dollar hackathon cap. That includes the room-scan, both packout-day compares, and the pack-practice run. Public links hide names and addresses. The app never stores serials or coverage amounts."

Callout (cost summary): 150 calls, measured $0.058055196, reservation floor $0.231925813, $6 hard stop inside the $10 cap, ledger.csv and summary.json.

### 2:34 Close (held through 2:54 in v2)
> "Seven screens, one model, muse-ember-1.0 — the money model is a roadmap, not built. The public repo is Bridgett50 packout-ember-app on GitHub."

End card shows https://github.com/Bridgett50/packout-ember-app, @ 11ba459, 150 calls, measured $0.058055196, and the $6 hard stop. No undeployed Replay URL is promised.

## Production & Publishing Notes (Free Tools on Box, Only After Owner Go)
- **Capture (v2):** Playwright + headless Chrome at 1920x1080 records the live replay app (APP_MODE=replay) on packout-ember-app @ 11ba459 as it clicks the seven screens, scrolls, opens the Ember result card, clicks Accept, shows Discard Authorization, Pack stages, Export Carrier vs Insured views, and Trace. $0; no new Ember calls. Dense Run and Pack-agent-log moments use in-page zoom/highlight on the relevant cost and tool-check lines rather than a full-screen raw JSON dump. v1 was a stills slideshow and is kept on disk, unmodified.
- **Editing & subtitles:** ffmpeg composites the recording with cost callouts, a caption bar, an end card, and burned-in captions so silent reviewers can follow every beat. Captions match this spoken cut and print the recorded costs and response IDs.
- **Voiceover:** Piper (local, MIT-licensed engine). v2 uses the public-domain en_GB-cori-high voice (LibriVox-sourced, trained from scratch; model card license: public domain), slightly retimed (length-scale 1.08). v1 used en_US-kristin-medium (also public domain). The Lessac voice was rejected (research-only licence) and is not used. No music. Credits: submission/video/CREDITS-AND-LICENSES-v2.txt.
- **Gaps, not invented:** no Meta Billing screenshot; no live Replay URL; this replay job does not show an "Auto-matched: similar item" badge (the cut shows "No store match yet" and states the labeling rule).
- **YouTube / form:** do not upload to YouTube or submit the hackathon form until Bridgett's Go. Drive copy is a working file only.
- **YouTube description template (only after Go):**
  - Title: `PackOut Ember — AI Insurance Contents Packout on Muse Ember (muse-ember-1.0)`
  - Chapters: `0:00 Job`, `0:26 Customer & Claim`, `0:36 Run`, `0:59 Review`, `1:42 Pack`, `2:02 Export`, `2:10 Trace / cost summary`, `2:34 Close`
  - Model used: `muse-ember-1.0` via Meta Model API (all AI steps; no other models)
  - Public repo: https://github.com/Bridgett50/packout-ember-app
