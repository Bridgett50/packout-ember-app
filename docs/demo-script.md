# PackOut Ember — 3-Minute Demo Video Script (v3)

- **Target runtime:** about 2:51 (hard cap: 3:00 per Official Rules, https://cerebralvalley.ai/e/muse-ember-hackathon/details)
- **Model:** `muse-ember-1.0` via the Meta Model API (`https://api.meta.ai/v1`, Standard mode; zero other AI models)
- **Spoken cut:** this is the approved v3 story-first cut. Speak the lines below exactly. Do not narrate a contest spend cap, a reservation floor, a ledger total, or a call count
- **On-screen only (not spoken):** a small opening label `Fictional claim, licensed stand-in photos`; a small room-scan cost tag `$0.0006626` from `data/gate2-run/lovable-flow-results.json`; a small same-room cost tag `$0.0002163` from `data/gate2-run/same-room-packout-day-results.json`; and a `MOCK e-sign` tag on the consent packet
- **Screens shown (all 7, in story order):** `Job` exteriors, `Run` room scan, `Job` placards and staging then `Customer & Claim` consent, `Review` packout-day compare, `Pack` tools / QR / custody / pack-back, `Export` carrier vs family, `Trace` per-call rows, then a short close card
- **Persistent UI:** read-only `ClaimHeader` (`Jordan Ellery` · `active` · `MOCK` · `Claim MOCK-CLM-2026-000417` · `Carrier Example Mutual Insurance` · `Adjuster Avery Quinlan`, `data/fixtures/claim.json`)
- **Recording:** a real 1920×1080 Playwright capture of the replay app (`APP_MODE=replay`). This cut is a $0 replay of already-recorded live calls. No new Ember calls. Zoom and highlight the key UI so the text is readable. Burn in captions synced to the spoken lines. No music unless it is CC0 and credited
- **Close card:** the money-model roadmap line and the public repo link https://github.com/Bridgett50/packout-ember-app

Every spoken number below is already in the committed repo. Cite the source on the same beat. Do not invent counts.

---

## Spoken cut (exact wording)

### 0:00 | Hook, on `Job`

When a home floods, a family has to hand everything they own to strangers. Every item has to be seen, listed, photographed and packed before it leaves, or the claim turns into an argument later. PackOut Ember gives the packout crew a second set of eyes.

**Picture:** start on the Job screen with the fictional-claim label visible. The opening hook may run a second or two past 0:15; begin the exterior zoom around 0:15 so the house is on screen as the last hook sentence finishes.

### 0:15 | `Job` exteriors

The assignment comes in, and the job starts with the house itself: the front, the address, the driveway, all photographed before anyone carries a box.

**Picture:** Job exterior photos and address verification (`[data-testid=exterior-gate]`): front of house, house number, street, entry, driveway. Licensed stand-in stills, not photos of a real loss address.

### 0:28 | `Run` room scan

Then Muse Ember walks the rooms with us. From the photos, it lists what is in each room, notes the condition, and works out what the crew needs: seven boxes, eight rolls of wrap, a picture box, a wardrobe box and three dish packs. On photos it had never seen, it got the item type right on 97 of 118.

**Sources:** materials totals (boxes 7, wrap 8, picture_boxes 1, wardrobe_boxes 1, dish_packs 3) are the official room-scan rooms in `data/gate2-run/lovable-flow-results.json`, also `data/fixtures/ops.json` materials.totals and estimate_plan.supplies, and the Run `[data-testid=room-scan]` `.materials-counts` row. Holdout "97 of 118" is `data/gate2-run/holdout-results.json` (`score.correct` 97, `score.n` 118). Room-scan tag only, not spoken: `$0.0006626`, `resp_6b09eb9fc9e8280cd4ec40a2`, 2026-11-27, 2:44:15 PM CT, `data/gate2-run/lovable-flow-results.json`.

**Picture:** zoom the materials counts so 7 / 8 / 1 / 1 / 3 are readable, with the small room-scan cost tag on screen.

### 0:55 | Placards, staging, and `Customer & Claim` consent

Rooms get placards, staging areas get their own teams, and the family signs the packet before day one. Carrier rules show up for the crew, but nothing is applied without a person.

**Picture:** on Job, open a room gallery and show a `.placard-frame` / `.placard-image` (MOCK room placard), then the staging list. On Customer & Claim, show the consent packet (`[data-testid=consent-packet]`) with the `MOCK e-sign` tag, and the carrier-rules note. Receipts are a MOCK SignaturePad demo, not a legal e-sign.

### 1:15 | `Review` packout-day compare

On packout day, Ember compares what it sees now with the inspection photos, flags anything moved or damaged, and puts the original photo right beside it. Here it caught that two bedroom photos are not even the same room, and asked a person to check the pairing. Every flag waits for a person to accept or reject. Nothing is thrown away unless both the carrier and the family sign off.

**Sources:** Ember flag `different_room_check_pairing` on `MOCK-FLAG-BEDROOM-EMBER-001`, `ember_result` true, Accept / Reject at `flag-accept-` / `flag-reject-` `MOCK-FLAG-BEDROOM-EMBER-001`, photos side by side in `.compare-photos` (Inspection still / Packout-day still). Same-room tag only, not spoken: `$0.0002163`, `resp_6b0a10b19de605ab49b44225`, 2026-11-27, 5:22:26 PM CT, `data/gate2-run/same-room-packout-day-results.json`. Discard Authorization shows `Cleared (both sign-offs)`.

**Picture:** keep the original inspection photo beside the packout-day still. Show Ember's same-room flag, the Accept / Reject controls (click Accept), the same-room cost tag, then Discard Authorization with both MOCK sign-offs. Accept / Reject in replay stays in the browser session; it is not written back to the fixture.

### 1:45 | `Pack` tools, QR, custody, pack-back

Ember packs with tools: the lamps, vases, and clocks shared one fragile box, the two keyboards shared another, and the couch, piano, and bed were pad-wrapped. When Ember tried to create the same two boxes a second time, the checker refused it. Each box gets a QR label and a chain of custody, from the house to storage and back home in pack-back.

**Sources:** box contents are in `data/gate2-run/pack-practice.json` (`box-fragile-1` holds item-001 to item-006: two lamps, two vases, two clocks; `box-standard-1` holds item-007 and item-008: two keyboards; `padWrapped` is item-009 couch, item-010 piano, item-011 bed). The packing rule in `server/pack-tools.ts` is: an item can be in only one box, and a box stops at 12 items. Duplicate box refusal is in `data/fixtures/pack.json` and `data/gate2-run/pack-practice.json`: on turn 3 Ember retried `create_box` for `box-fragile-1` and `box-standard-1`, and the checker rejected both (`rejected: box already exists`). Visible as `li.timeline-item.bad` on Pack.

**Picture:** zoom the rejected tool-log steps so "rejected: box already exists" is readable, then paper QR labels, chain of custody, and pack-back.

### 2:10 | `Export` carrier vs family

Export builds the carrier's file in the XactContents format, with crew notes kept off it, and a separate view for the family.

**Sources:** Export page copy "official-template contents import workbook follows XactContents Import Template v4.2"; `server/contents-import.ts`; `tests/contents-import.test.ts`; `data/official-xactcontents-v42-headings.json`. Download is `.xlsx`. This repository never builds an ESX file. A live import into Xactimate has not been run. The export gate may stay Locked until a Review line is approved (0 approved in this replay unless a line was approved in the session). The intro text still names the format. Carrier Review hides crew notes; Insured view is the family view.

**Picture:** highlight the XactContents intro copy, then Carrier Review, then Insured view.

### 2:25 | `Trace`, then close card

Every Ember step is on the record, with what it saw and what it cost, a fraction of a cent each. Next, we connect families to vetted help like housing, movers and storage, always labeled. PackOut Ember: everything seen, everything counted, everything comes home. The code is at Bridgett50 packout-ember-app on GitHub.

**Sources:** "a fraction of a cent each" refers to the tagged recorded per-call costs (`$0.0006626` room scan in `data/gate2-run/lovable-flow-results.json`; `$0.0002163` same-room check in `data/gate2-run/same-room-packout-day-results.json`). The vetted-help / money-model line is a roadmap, not a built feature; the close card states that plainly. Official recorded run totals live in `data/gate2-run/ledger.csv` and `data/gate2-run/summary.json` and are not spoken or shown as contest-cap, floor, ledger-total, or call-count talk in this cut.

**Picture:** on Trace, show later-flow and same-room per-call rows only. Do not show the spend-meter, KPI totals, or a ledger-timeline block. Then a short close card: "everything seen, everything counted, everything comes home"; "That money model is a roadmap, not built."; and https://github.com/Bridgett50/packout-ember-app.

---

## Gaps (do not invent over these)

- No Meta Billing usage screenshot.
- No live Replay URL is deployed; the close card points to the public repo only.
- This replay job does not show an "Auto-matched: similar item" badge.
- Export gate is Locked in this replay until a person approves a Review line.
- Accept / Reject on an Ember flag is session-only in replay.
