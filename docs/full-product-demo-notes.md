# Full product demo notes

These notes go with the full-product build, which is on `main` as of merge commit `41f093a` (pull request #1). Email sending, live card billing, and hosted sign-in are still not connected. The approved v3 spoken cut in `docs/demo-script.md` is separate from these notes.

Start the app: `npm run build && npm start`, then open http://localhost:8787 (or the port in `PORT`).

## Suggested walkthrough (core claim flow first)

1. **Full product › Project home.** One summary for the active company: approved items, both totals, signatures, open links.
2. **Work Authorization (1).** Show the disclosures, type the access code, sign as the insured and as the company on the pad, then download the signed PDF with its certificate and fingerprint.
3. **Direct Pay (33) → Pay instructions (2).** The package stays blocked until Direct Pay is signed and the sender domain passes.
4. **Outside inspection (5), Custody since loss (8), Crew receipts (10).** Each refuses to finish with missing photos, dates out of order, or missing receipt fields.
5. **Resulting damage (38) and Non-salvageable gate (7).** Wording guard and the always-on signed discard authorization.
6. **Hackathon screens.** Run → Review → Pack → Export → Trace still work as before.
7. **Live links (13·14·17).** Create a customer link and an adjuster link. Open each in a private window: only approved lines show. Upload a receipt as the customer.
8. **Upload review queue (18).** Approve the receipt; it now appears for the adjuster. Revoke a link and show it stops working.
9. **Both totals (4), Rate card (37), Rules profiles (34).** A profile is never applied until a person attaches it.
10. **All 41 App Map screens.** Every number links to its screen.

## Say plainly

- Signing works on the device; emailed codes and IP capture are not connected.
- Launch data is saved in the browser per company; links live on the server until restart.
- Billing, sign-in, and email sending are labeled "Not connected yet" on their screens.
- All claims, people, and companies are fictional (MOCK).

Acceptance criteria and tests for every screen: `docs/launch-screens.md`.
