# PackOut Ember

**Scaffold only. As of Nov 24, 2026, 6:16 PM CT, this repo makes no Muse Ember calls and has no working AI feature.** Every inventory line, confidence score, box, tool log, and trace row on screen is MOCK fixture data (`data/fixtures/*.json`, labeled `mock: true`), made from Open Images labels, not model output. The live run path and the pack agent are not built yet; they come in Gate 2, after credits land and the owner approves live calls.

PackOut Ember is being built for the Muse Ember Hackathon (Cerebral Valley and Meta, Nov 23 to Dec 2, 2026). The goal: after a fire or flood, turn thousands of room photos into a reviewed, boxed contents inventory, with every AI step on Muse Ember (`muse-ember-1.0`) through the Meta Model API and a person approving every line and box.

## Status: Gate 1 (scaffold), Nov 24, 2026 (CT)

What exists now:

- Seven screens, running on MOCK data: Job, Customer & Claim, Run, Review, Pack, Export, and Trace. Customer & Claim (approved Nov 24, 2026, 9:35 PM CT) is read-only and shows fictional sample customer, claim, adjuster, schedule and scope, and company and crew fields from `data/fixtures/claim.json` (MOCK; 555-01xx phones, example.com emails, a made-up street, MOCK- claim and policy numbers). A read-only claim summary header shows on all seven screens. There are no actual cash value or depreciation fields. Launch scope, not built and not part of the hackathon build: e-sign, the throw-out check, the NFIP inventory and actual cash value, live customer and adjuster links, and pack-back.
- Review lists every line and requires it to render before it can be approved, and there is no "approve all". The Review screen keeps its session token and acks each row once; it does not reload the list (or mint a new token) on every click. Pack has a per-box approval (and both pack approval and Confirm export require the session review token). Export holds approved lines only and requires an explicit "Confirm export" human step before CSV download. Viewport-level shown-ack (confirming a line was actually in the viewport, not only rendered in the document) is deferred to Gate 2. Honest limit: the server cannot prove a human looked at a line. A script in its own session can load the review, send a shown-ack for each line, and approve them. Cross-site attacks are blocked (HttpOnly SameSite=Lax session cookie, required application/json Content-Type, and a per-session review token). New review sessions are capped at 20 per socket remote address per minute. X-Forwarded-For and X-Real-IP are honored only when TRUST_PROXY is explicitly set, and then the rightmost untrusted hop is used. A session that has any shown-acks or approvals is never evicted while an idle, unreviewed session exists.
- The Ember client (Responses API, structured output, reasoning effort, 429 backoff), unit-tested against a mocked fetch only. It has never called the real API.
- The spend guard. Every request must send `max_output_tokens`. Before sending, the client reserves a positive worst-case cost (estimated input tokens plus that output limit) and refuses the call unless it fits under the $6.00 hard stop. A public `live-demo` deployment also has a $0.50 cap. Every image is decoded with `sharp` and re-encoded to a fresh baseline JPEG (fit inside 512×512, metadata stripped, single frame) before reserve(); only that data URL is estimated and sent, never the original bytes. `jsonSchema` UTF-8 bytes are included in the estimate, and a schema larger than 16 KB is refused before reserve(). Recorded cost is always `max(reservation, computed)`; implausibly low usage is flagged `usage_suspect`. The input-token estimate and the usage shape are assumptions to confirm on the first live call.
- The token and cost trace (`trace/ledger.jsonl`): one line per live call. It has zero lines today.
- Replay mode is the default. In replay mode the live client cannot be created. The server serves files only from `photos/` and `web/dist/`.
- The demo set is 92 Open Images V7 photos (194 at the original review of commit 1ef2dc9, reduced across later review rounds to 92). Each is listed as CC BY 2.0 in Open Images, and on Nov 24, 2026 each one's Flickr page also showed CC BY 2.0 (`photos/license-check.tsv`). Every photo is credited in `photos/ATTRIBUTION.md`. Photo curation (choosing and screening these public CC BY 2.0 photos, `photos/review-log.tsv`, `photos/reviewed.txt`) was screened by Grok Bot as a dev-time tool; Muse Ember (`muse-ember-1.0`) is the only model used in the product/run path. Kept frames met the home-contents policy in RULES.md R6: no real people or body parts (including posters, portraits, magazine covers, or plaques that show a person); no food or drink as the subject or visible in containers; no flowers in water or vases with liquid (potted plants in soil may stay); no live animals or pictures of animals; no vehicles, real or toy; no readable personal or sign text (handwriting, notes, whiteboards, signs, price stickers, watermarks, posters with words, screens that are on, engraved inscriptions, gift cards, posted papers, hang tags, plant tags, stakes, or labels, product packaging marketing text, any paper documents (including in the background or seen through windows), or media covers or titles); no image overlays of any kind (including added borders, rounded-corner frames, and vignettes); and no decorative animal or person patterns or figurines on household objects. Floral and geometric patterns may stay. Brand names, model numbers, and control labels on appliances and equipment, maker's marks on furniture, and keyboard legends are allowed. Removed photos and reasons are in `photos/excluded.txt`. No client photos are used. Note: this clean Open Images set (and any holdout built from it) is easier than real damaged-room use after a fire or flood; openly licensed damaged-room photos are planned for Gate 2.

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

Live calls need all of these: `APP_MODE=private` (or `live-demo` plus `LIVE_PASSCODE`, `LEDGER_PERSISTENT=1`, and a writable `LEDGER_PATH` on persistent storage for a public deployment), `EMBER_LIVE_ENABLED=yes`, and `MODEL_API_KEY` in a local `.env` file, which is never committed. These stay off until the owner approves live calls. A public live-demo must put the ledger on a paid persistent disk; `LEDGER_PERSISTENT=1` is an operator promise, and a free-tier disk that is wiped on redeploy (for example Render's free tier) would reset the spend log.

## What existed before Nov 23, 2026, and what was built during the hackathon

- **Before:** the owner's private PackOut field app. It covers inventory capture, a human review queue, and PDF/CSV reports, and was built in Lovable. This repository does not include its code, history, database, or keys. The inventory fields used here match that app's existing item schema.
- **During the hackathon (from Nov 24, 2026, CT):** everything in this repository.

## Layout

- `server/`: the Ember client, trace ledger, pricing, config, replay API, and CSV export.
- `web/`: the seven-screen React app.
- `prompts/`: the fixed system prompts. Their hashes are recorded in the trace.
- `photos/`: the CC BY 2.0 demo photos, manifest, attribution, and visual-review exclusions.
- `scripts/`: photo sourcing and MOCK fixture generation.
- `checkers/`: the read-only no-slop checkers.
- `tests/`: the unit tests.

## License

Code: MIT. Photos: CC BY 2.0, with each author credited in `photos/ATTRIBUTION.md`.
