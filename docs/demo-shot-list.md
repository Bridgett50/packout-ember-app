# PackOut Ember — demo shot list (v2 screen recording, Nov 27, 2026, CT)

**Script:** `docs/demo-script.md` (same spoken cut as v1). App captured at Bridgett50/packout-ember-app @ 11ba459.
**Repo:** https://github.com/Bridgett50/packout-ember-app
**Output:** `submission/video/packout-ember-demo-v2.mp4` (173.733 s, 2:54, 1920×1080 H.264, AAC, burned-in captions). v1 (`packout-ember-demo.mp4`) is kept unmodified.
**Picture:** a real 1920×1080 screen recording of the replay app (`APP_MODE=replay`) clicking the seven screens, scrolling, opening the Ember result card, clicking Accept, showing Discard Authorization, Pack stages, Export Carrier vs Insured views, and Trace. Dense Run and Pack-agent-log beats use zoom/highlight on the relevant cost and tool-check lines rather than a full-screen raw JSON dump.
**Claim data:** fictional MOCK only (Jordan Ellery, MOCK-CLM-2026-000417). Never the client.
**Numbers** on callouts and captions trace to `data/gate2-run/ledger.csv` and `summary.json`: 150 calls, measured $0.058055196, reservation floor $0.231925813, $6 hard stop inside the $10 cap.
**This cut is a $0 replay of already-recorded live calls. No new Ember calls. No music.**

## Actual cut times (Piper en_GB-cori-high, length-scale 1.08)

- 0:00–0:26 Job — exteriors; assignment intake; inspection appointment / staging
- 0:26–0:37 Customer & Claim — MOCK SignaturePad consent packet; recorded MOCK-SEND-001; rules never auto-applied
- 0:37–1:01 Run — muse-ember-1.0 looks at room photos and drafts contents, condition, and materials; zoom/highlight on the room-scan cost line; callout $0.0006626 / resp_6b09eb9fc9e8280cd4ec40a2; MOCK approval; scale / holdout callout $0.0184731 and $0.010980788
- 1:01–1:45 Review — first packout-day compare callout $0.0004323 / resp_6b09eba17407046286cf437f; person-relabeled pairs, Kitchen not re-run; Ember's same-room result `different_room_check_pairing` $0.0002163 / resp_6b0a10b19de605ab49b44225; Accept click and Reject visible; Discard Authorization both MOCK sign-offs; product lookup callout on the actual "No store match yet" state
- 1:45–2:06 Pack — paper QR / estimate plan; pack-agent tool log with clamped one-line results and highlight on the checker steps (not a full-screen JSON wall); official pack-practice 7 calls $0.002174088; pack-back later phase
- 2:06–2:14 Export — Carrier Review hides notes; no paid links; click Insured view; gate locked until a person confirms
- 2:14–2:37 Trace / cost summary — 150 calls, measured $0.058055196, $6 hard stop inside the $10 cap; includes the room-scan, both packout-day compares, and pack-practice
- 2:37–2:54 Close — end card: seven screens, one model, money model is a roadmap, not built; https://github.com/Bridgett50/packout-ember-app @ 11ba459

## Gaps to flag, not invent

- A Meta Billing usage screenshot is not available; Trace and the close card use the committed export figures.
- A live Replay URL is not deployed; the close card points to the public repo only.
- This replay job does not show an **Auto-matched: similar item** badge. The cut shows "No store match yet, add a link" and states the similar-item labeling rule.
- Do not upload to YouTube or submit the hackathon form until Bridgett's Go.

## Voice, music, captions, contact sheet

- Voice (v2): Piper (MIT) with the public-domain `en_GB-cori-high` voice (LibriVox-sourced). See `submission/video/CREDITS-AND-LICENSES-v2.txt`.
- No background music in this cut.
- Burned-in captions matching the spoken cut, including recorded costs and response IDs.
- Contact sheet: `submission/video/packout-ember-demo-v2-contact-sheet.png`.
