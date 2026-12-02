# PackOut Ember: No-Slop Rule Sheet

Every checker, reviewer, and build agent reads this file before each gate. A gate passes only when every automated checker exits 0 and both outside read-only code reviews return PASS (reviews happen outside the app; no reviewer is ever called by the app).

Source plan: "PackOut Muse Ember Winning Game Plan," Nov 24, 2026 (owner's Drive). Event rules: https://cerebralvalley.ai/e/muse-ember-hackathon/details (opened Nov 24, 2026).

## Rules

R1. Ember only. Every AI function in this product calls `muse-ember-1.0` through the Meta Model API (`https://api.meta.ai/v1`). The repo contains no other model ID, AI SDK, or AI gateway. Disclosure: Grok Bot, an AI assistant, was used offline to screen the public demo photos and to write the room-damage reference tags. It is a build-time data prep tool, never called by the app; its tags are never presented as Ember accuracy. Every line that names Grok must carry that disclosure. Checker: `check-models` (it also reads this file).

R2. Spend cap. The project's own ledger stops new calls at $6.00 total, which leaves $4.00 of the $10 event cap untouched. Before any request is sent, the client computes a positive worst-case cost (estimated input tokens, all uncached, plus the request's hard `max_output_tokens`, which every request sends) and reserves it in the ledger; the call is refused unless that worst case fits under the cap after counting spend and other reservations, so two calls in flight cannot both pass. A public deployment runs in `APP_MODE=live-demo`, which tags every call and applies a separate $0.50 cap; a request cannot opt out. Checkers: `check-ledger` and the unit tests.

R3. No live calls before credits and Gate 1. Until the owner's Go for live calls, the real ledger has zero entries, `EMBER_LIVE_ENABLED` defaults to `no`, and fixtures are labeled MOCK. Checker: `check-ledger`.

R4. Public means Replay. The default mode is `replay`. In replay mode the live Ember client cannot be created, so judges and visitors spend nothing. Checker: the unit tests.

R5. No secrets. No API key, token, password, private key, or `.env` file is ever committed, in any commit. Checker: `check-secrets`, which scans the whole git history.

R6. No client data. There are no real client photos, names, addresses, phone numbers, emails, claim numbers, or policy numbers. The Customer & Claim sample job uses only fictional values in a fixture labeled MOCK (555-01xx phone numbers, example.com emails, a made-up street), never a real person or claim. Every photo in `photos/` appears in `photos/manifest.csv` with an open license (CC BY 2.0), author, and source URL, and is credited in `photos/ATTRIBUTION.md`. The demo photos are for a home-contents inventory. Photo curation (choosing the public CC BY 2.0 demo photos, `photos/review-log.tsv`) was screened at full size by Grok Bot, a build-time data prep tool, never called by the app (Muse Ember is the only model the app calls) and excludes a photo that shows any of: real people or body parts (photos of people, and posters, portraits, magazine covers, or plaques that show a person, count as people); food or drink as the subject or visible in containers; flowers in water or vases with liquid (potted plants in soil may stay); live animals, or a picture of an animal; vehicles, real or toy; readable personal or sign text (handwriting, notes, whiteboards, signs, price stickers, watermarks, posters with words, screens that are on, engraved inscriptions, gift cards, posted papers, hang tags, plant tags, stakes, or labels, product packaging marketing text, any paper documents (including in the background or seen through windows), and media covers or titles); image overlays of any kind (including added borders, rounded-corner frames, and vignettes); decorative animal or person patterns, and figurines, on household objects. Floral and geometric patterns may stay. Brand names, model numbers, and control labels on appliances and equipment, maker's marks on furniture, and keyboard legends are allowed. Checker: `check-photos`.

R7. Every number is reproducible. Any number in the README, the UI copy, or the video comes from a file in this repo: a run log, the ledger, a test result, or a manifest. Mock numbers are labeled MOCK and never presented as results. Checker: `check-claims` (MOCK labels) and the reviewers.

R8. No untested claims. The repo makes no HUBZone, WOSB, 8(a), or finalist claims. It never says "Xactimate-compatible" or that a workbook was imported into Xactimate, because that live import has not been run here. The contents workbook uses PackOut's own column names and carries no vendor template content (no vendor sheet names, headings, formulas, or room and state lists); `tests/contents-import.test.ts` checks this (owner's Go t2205s10146, Nov 29, 2026, CT, which replaced the Nov 27 template-matching rule). It never generates an ESX file. It states no coverage or causation conclusion; a mold item is only flagged "possible resulting damage" for a person to decide. Checker: `check-claims`.

R9. A person approves every line and every box. No inventory line, box, or export becomes final without a human approval action in the UI. A line can be approved only after the Review screen has listed it; there is no "approve all". Every line, including confident lines, is approved one at a time. A box is final only after its own approval on Pack, once every line in it is approved. Export holds approved lines only and requires an explicit "Confirm export" human step before CSV download. Checkers: `check-server` and the unit tests; reviewers also check this.

R10. Seven core hackathon screens plus the launch screens. The core path is the seven screens in `web/src/screens/`: Job, Customer & Claim, Run, Review, Pack, Export, and Trace (owner's GO, Nov 24, 2026, 9:35 PM CT). The Customer & Claim screen must hold fictional MOCK sample data only, and a read-only claim header must show on all seven screens. The rest of the 41 App Map screens are launch screens in `web/src/launch/screens/`, merged to `main` in commit `41f093a` (pull request #1) after the owner's Go. They include e-sign, the throw-out (non-salvageable) gate, the NFIP contents schedule, customer and adjuster live links, and pack-back. Every launch screen must show a Works now / Not connected yet label, and any outside service that is not connected (email sending, emailed one-time codes, live card billing, hosted sign-in and database, portal messages, customer pickup, Freddie Mac Form 1013) must say so on its screen. Every App Map number from 1 to 41 must have a destination in `web/src/launch/registry.tsx`. A read-only tokenized adjuster share page is in scope after owner Go t2152u (Nov 27, 2026, CT). It is served at `/share/:token` by the server, not as a screen. Checker: `check-screens`.

R11. Checkers are read-only. Checker scripts never write, delete, or send anything, and never call the network. Checker: `check-readonly`.

R12. Honest history. The README separates what existed before Nov 23, 2026 (ported from the owner's private PackOut app) from what was built during the hackathon window.

R13. Times are in Central Time (CT) in human-facing docs. Owner-facing docs use no tables and show no public prices.

R14. Trace completeness. Each live call writes one ledger line with: time, feature, model, reasoning effort, input, cached, output, and reasoning tokens, computed cost at Meta's published rates, prompt file and hash, and response ID. Checker: `check-ledger` validates the schema.

R15. The server serves files only from `photos/` and the built web app (`web/dist/`). Paths are decoded once, resolved with realpath, and confined to those folders; `..`, encoded or double-encoded traversal, dotfiles such as `.env`, and symlinks that point outside are refused with 404. Checker: `check-server` and the unit tests.

R16. Originality & Named Attribution. Never take anyone's words or work. Remove every line, quote, or phrase copied from other teams' videos or write-ups in `README.md`, `docs/demo-script.md`, and `docs/game-plan.txt` (summarize general design patterns in our own words only, with zero quotes from other entries). Every kept photo in `photos/` must have `CC BY 2.0` verified on Flickr (`photos/license-check.tsv`) and carry named photographer credit in `photos/ATTRIBUTION.md`. Checker: `check-photos`.

R17. No Hallucinations. Every claim, number, name, date, or fact in the app, `README.md`, demo script, and game plan must trace to a real source (`file:line`, official doc URL, test output, or measured run log). Anything not yet measured stays a visible placeholder like `[MEASURED IN GATE 2]`; no invented results, quotes, users, customers, or metrics; the AI's item drafts stay labeled as drafts needing human approval. Checker: `check-facts` (plus `check-claims` and the reviewers).

R18. Frozen checks stay honest. The coding agent may not change the frozen holdout or tune split files (`data/splits/holdout.txt`, `data/splits/tune.txt`), their labels (`photos/manifest.csv`, and `data/splits/room-damage.txt` for the room-damage set), or the scoring code (`server/score.ts`) without a logged human Go. It may not weaken or delete any existing test assertion, and it may not copy hard-coded expected outputs into `server/`, `web/src/`, or `src/`. Checker: `check-integrity`.

R19. Product matches that pass the link and price checks are auto-accepted (owner Go, Bridgett Sanders, t2152u, Nov 27, 2026, CT; live store lookup approved t2158s9830, Nov 27, 2026, CT). This is a recorded human-approved spec change, not a weakening of frozen holdout, label, or scoring checks in R18. The lookup pipeline is: Muse Ember writes a short search phrase, Serper Shopping returns the top 5 results, Muse Ember picks one with a reason, and code checks for an https link and a numeric price, resolves a Google redirect when Serper returns one, and does one live page check. Source, price, and a price-as-of timestamp are saved. A visible "Auto-matched: similar item" label, with Ember's match reason next to it, and an edit history are required. The label means a similar replacement, not a claim that the exact item was found. When there is no match, the UI shows "No store match yet, add a link" and cost stays blank; the app never invents a product or price. The reviewer may reject or edit a match; a rejection triggers a new lookup or a manual URL. Auto-accepted and edited matches appear in the CSV, the companion Product Links report, and the tokenized adjuster share. A priced match still needs a source and a YYYY-MM-DD date. Default replay and CI leave `PRODUCT_LOOKUP` unset, so no live Serper or Best Buy calls run. Live lookup needs `PRODUCT_LOOKUP=serper` or `live` plus `SERPER_API_KEY`. An optional Best Buy Products adapter runs only when `BESTBUY_API_KEY` is set; when enabled, the UI shows the Best Buy logo and does not keep Best Buy prices longer than 72 hours. Serper results are attributed as "Results via Serper (Google Shopping)". Store result pages are not scraped for a price. Checker: the unit tests and `check-integrity` (assertion floors).

## Published prices used for cost math (Meta pricing page, opened Nov 24, 2026)

muse-ember-1.0, Standard mode, requests up to 200K input tokens:
- $0.10 per 1M input tokens
- $0.004 per 1M cached input tokens
- $0.50 per 1M output tokens

Requests over 200K input tokens:
- $0.30 per 1M input tokens
- $0.012 per 1M cached input tokens
- $1.50 per 1M output tokens

Assumption to confirm on the first live call: the usage object follows the OpenAI Responses shape, where reasoning tokens are counted inside `output_tokens` and cached tokens inside `input_tokens`.
