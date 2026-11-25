# PackOut Ember

PackOut Ember is being built for the Muse Ember Hackathon (Cerebral Valley and Meta, Nov 23 to Dec 2, 2026). After a fire or flood, it turns thousands of room photos into a reviewed, boxed contents inventory. Every AI step runs on Muse Ember (`muse-ember-1.0`) through the Meta Model API, and a person approves every line.

## Status: Gate 1 (scaffold), Nov 24, 2026

- **No Muse Ember call has been made yet.** Credits had not landed. Every number on screen comes from MOCK fixtures (`data/fixtures/*.json`, labeled `mock: true`).
- The six screens are in place and run on MOCK data: Job, Run, Review, Pack, Export, and Trace.
- The Ember client (Responses API, structured output, reasoning effort, 429 backoff) is written and unit-tested against a mocked fetch.
- Every live call writes one line to the token and cost trace (`trace/ledger.jsonl`). A hard stop at $6.00 total and a $0.50 Live-demo cap refuse the call before any request is sent.
- Replay mode is the default. In replay mode the live client cannot be created.
- The demo set is 194 Open Images V7 photos. Each is listed as CC BY 2.0 in Open Images, and on Nov 24, 2026 each one's Flickr page also showed CC BY 2.0 (`photos/license-check.tsv`). Every photo is credited in `photos/ATTRIBUTION.md`. Every kept photo was looked at on a contact sheet (`photos/reviewed.txt`); photos showing people or body parts, food or drink, animals, vehicles, gambling, screens or signs with text, or off-topic places were removed, with reasons in `photos/excluded.txt`. No client photos are used.

## Rules

See [RULES.md](RULES.md), the no-slop rule sheet. Run every read-only checker with:

```
npm run check
```

## Run it

Node 23.6 or newer runs the TypeScript server directly.

```
npm install
npm test          # unit tests (no network)
npm run build     # builds the web app into web/dist
npm start         # http://localhost:8787 in replay mode
```

Live calls need all of these: `APP_MODE=private`, `EMBER_LIVE_ENABLED=yes`, and `MODEL_API_KEY` in a local `.env` file, which is never committed. These stay off until the owner approves live calls.

## What existed before Nov 23, 2026, and what was built during the hackathon

- **Before:** the owner's private PackOut field app. It covers inventory capture, a human review queue, and PDF/CSV reports, and was built in Lovable. This repository does not include its code, history, database, or keys. The inventory fields used here match that app's existing item schema.
- **During the hackathon (from Nov 24, 2026):** everything in this repository.

## Layout

- `server/`: the Ember client, trace ledger, pricing, config, replay API, and CSV export.
- `web/`: the six-screen React app.
- `prompts/`: the fixed system prompts. Their hashes are recorded in the trace.
- `photos/`: the CC BY 2.0 demo photos, manifest, attribution, and visual-review exclusions.
- `scripts/`: photo sourcing and MOCK fixture generation.
- `checkers/`: the read-only no-slop checkers.
- `tests/`: the unit tests.

## License

Code: MIT. Photos: CC BY 2.0, with each author credited in `photos/ATTRIBUTION.md`.
