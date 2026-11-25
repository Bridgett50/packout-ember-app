# PackOut Ember

**Scaffold only. As of Nov 24, 2026 (CT), this repo makes no Muse Ember calls and has no working AI feature.** Every inventory line, confidence score, box, tool log, and trace row on screen is MOCK fixture data (`data/fixtures/*.json`, labeled `mock: true`), made from Open Images and Flickr CC BY 2.0 labels (`photos/manifest.csv`), not model output. The live run path and the pack agent are not built yet; they come in Gate 2, after credits land and the owner approves live calls.

PackOut Ember is being built for the Muse Ember Hackathon (Cerebral Valley and Meta, Nov 23 to Dec 2, 2026; https://cerebralvalley.ai/e/muse-ember-hackathon/details). The goal: after a fire or flood, turn room photos into a reviewed, boxed contents inventory, with every AI step on Muse Ember (`muse-ember-1.0`) through the Meta Model API (`https://api.meta.ai/v1`) and a person approving every line and box. All AI item drafts stay labeled as drafts needing human approval.

## Status: Gate 1 (scaffold), Nov 24, 2026 (CT)

What exists now:

- Seven screens, running on MOCK data (`data/fixtures/*.json`): Job, Customer & Claim, Run, Review, Pack, Export, and Trace (`web/src/`). Customer & Claim (approved Nov 24, 2026, 9:35 PM CT) is read-only and shows fictional sample customer, claim, adjuster, schedule and scope, and company and crew fields from `data/fixtures/claim.json` (MOCK; 555-01xx phones, example.com emails, a made-up street, MOCK- claim and policy numbers). A read-only claim summary header shows on all seven screens. There are no actual cash value or depreciation fields. Launch scope, not built and not part of the hackathon build: e-sign, the throw-out check, the NFIP inventory and actual cash value, live customer and adjuster links, and pack-back.
- Review lists every line and requires it to render before it can be approved, and there is no "approve all" (`server/review.ts`, `web/src/screens/Review.tsx`). The Review screen keeps its session token and acks each row once; it does not reload the list (or mint a new token) on every click. Pack has a per-box approval (and both pack approval and Confirm export require the session review token). Export holds approved lines only and requires an explicit "Confirm export" human step before CSV download (`server/export.ts`, `server/server.ts`). Viewport-level shown-ack (confirming a line was actually in the viewport, not only rendered in the document) is deferred to Gate 2. Honest limit: the server cannot prove a human looked at a line. A script in its own session can load the review, send a shown-ack for each line, and approve them. Cross-site attacks are blocked (`HttpOnly` `SameSite=Lax` session cookie, required `application/json` `Content-Type`, and a per-session review token). New review sessions are capped at 20 per socket remote address per minute (`server/server.ts`). `X-Forwarded-For` and `X-Real-IP` are honored only when `TRUST_PROXY` is explicitly set, and then the rightmost untrusted hop is used. A session that has any shown-acks or approvals is never evicted while an idle, unreviewed session exists.
- The Ember client (Responses API, structured output, reasoning effort, 429 backoff; `server/ember-client.ts`), unit-tested against a mocked fetch only (`tests/core.test.ts`, `tests/spend.test.ts`). It has never called the real API.
- The spend guard (`server/config.ts`, `server/ledger.ts`, `server/pricing.ts`). Every request must send `max_output_tokens`. Before sending, the client reserves a positive worst-case cost (estimated input tokens plus that output limit) and refuses the call unless it fits under the $6.00 hard stop (`HARD_STOP_USD` in `server/config.ts`). A public `live-demo` deployment also has a $0.50 cap (`LIVE_DEMO_CAP_USD` in `server/config.ts`). Every image is decoded with `sharp` and re-encoded to a fresh baseline JPEG (fit inside 512x512, metadata stripped, single frame) before `reserve()`; only that data URL is estimated and sent, never the original bytes (`server/pricing.ts`). `jsonSchema` UTF-8 bytes are included in the estimate, and a schema larger than 16 KB is refused before `reserve()`. Recorded ledger cost is `max(reservation, computed)`, while unit cost reported from live runs uses the usage numbers returned by Muse (`trace/ledger.jsonl`); implausibly low usage is flagged `usage_suspect`. The input-token estimate and the usage shape are assumptions to confirm on the first live call.
- The token and cost trace (`trace/ledger.jsonl`): one line per live call. It has zero lines today.
- Replay mode is the default (`server/config.ts`). In replay mode the live client cannot be created. The server serves files only from `photos/` and `web/dist/` (`server/server.ts`).
- The demo photo pool (`photos/manifest.csv`) has 200 CC BY 2.0 photos: 168 Open Images V7 validation photos (92 baseline plus 76 added) and 32 Flickr CC BY 2.0 damaged-room photos (fire, smoke, water, flood). Each photo's Flickr landing page was verified as CC BY 2.0 (`photos/license-check.tsv`), and every kept photo carries named photographer credit in `photos/ATTRIBUTION.md`. Photo curation (choosing and screening these public CC BY 2.0 photos, `photos/review-log.tsv`, `photos/reviewed.txt`) was screened at full size by Grok Bot as a dev-time tool; Muse Ember (`muse-ember-1.0`) is the only model used in the product/run path. Kept frames met the home-contents policy in `RULES.md` R6 (zero people or portraits, food or drink, flowers in water, animals, vehicles, readable personal/sign text, overlays/borders, or animal/person figurines). Removed photos and reasons are in `photos/excluded.txt`. The frozen item-label holdout is the 118 Open Images photos in `data/splits/holdout.txt`, cut by a deterministic stratified rule (documented in that file's header) so every label with two or more photos appears in both holdout and `data/splits/tune.txt` (tune stays 50; never use holdout ids for prompt tuning or the 50-photo run). Damaged-room photos are scored separately as a room-damage-type set (`data/splits/room-damage.txt`) and are not counted in that holdout. The [TARGET 200-photo] holdout remains a sourcing target; the true holdout size is the count in `data/splits/holdout.txt`. No client photos are used.
- Gate 2 measured results: overall, per-label, and macro (per-label-averaged) holdout accuracy `[MEASURED IN GATE 2: overall, per-label, and macro accuracy, and misses list]` (`trace/ledger.jsonl`). The item-label holdout in `data/splits/holdout.txt` covers 21 labels (counts from that file, matched to `photos/manifest.csv`): Bed 10, Cabinetry 1, Chair 10, Chest of drawers 10, Clock 4, Computer keyboard 8, Couch 5, Guitar 15, Houseplant 7, Kettle 2, Lamp 3, Microwave oven 4, Oven 1, Piano 16, Pillow 1, Printer 1, Refrigerator 1, Sofa bed 4, Table 4, Vase 5, Washing machine 6; Guitar and Piano together are 31 of those 118 holdout photos. Scale run `[MEASURED IN GATE 2: item count, items/min, total USD, and cost per item]` (`trace/ledger.jsonl`).

What does not exist yet: any Muse Ember output, the live run, the pack agent, the spreadsheet adapter, a deployment, and the demo video.

## Rules

See [RULES.md](RULES.md), the no-slop rule sheet. Run every read-only checker with:

```
npm run check
```

## Run it

Node 22.18 or newer is required (`package.json` engines) and runs the TypeScript server and tests directly. `npm install` pulls `sharp` (MIT) as a runtime dependency and downloads a prebuilt binary for Linux, Windows, and macOS, so a local compiler is not required on those platforms.

```
npm install
npm test          # unit tests (no network)
npm run build     # builds the web app into web/dist
npm start         # listens on HOST (default 0.0.0.0) and PORT (default 8787) in replay mode
```

Live calls need all of these: `APP_MODE=private` (or `live-demo` plus `LIVE_PASSCODE`, `LEDGER_PERSISTENT=1`, and a writable `LEDGER_PATH` on persistent storage for a public deployment), `EMBER_LIVE_ENABLED=yes`, and `MODEL_API_KEY` in a local `.env` file, which is never committed (`checkers/check-secrets.mjs`). These stay off until the owner approves live calls. A public live-demo must put the ledger on a paid persistent disk; `LEDGER_PERSISTENT=1` is an operator promise, and a free-tier disk that is wiped on redeploy (for example Render's free tier) would reset the spend log.

## What existed before Nov 23, 2026, and what was built during the hackathon

- **Before:** the owner's private PackOut field app. It covers inventory capture, a human review queue, and PDF/CSV reports, and was built in Lovable. This repository does not include its code, history, database, or keys. The inventory fields used here match that app's existing item schema.
- **During the hackathon (from Nov 24, 2026, CT):** everything in this repository, built with AI coding help; inside the app, every AI step runs on Muse Ember (`muse-ember-1.0`).

## Layout

- `server/`: the Ember client, trace ledger, pricing, config, replay API, and CSV export.
- `web/`: the seven-screen React app.
- `prompts/`: the fixed system prompts. Their hashes are recorded in the trace.
- `photos/`: the CC BY 2.0 demo photos (`photos/openimages/` and `photos/damaged/`), manifest, attribution, license checks, and visual-review logs.
- `scripts/`: photo sourcing and MOCK fixture generation.
- `checkers/`: the read-only no-slop checkers.
- `tests/`: the unit tests.

## License

Code: MIT. Photos: CC BY 2.0, with each author credited in `photos/ATTRIBUTION.md`.
