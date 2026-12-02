# PackOut full product: the 41 App Map screens

Merged to `main` in commit `41f093a` (pull request #1). Every numbered screen on the PackOut App Map can be opened from the **Full product** section of the sidebar (or the "Full product…" menu on a phone), and **All 41 App Map screens** lists each one with a link. Seven map screens were already part of the hackathon build (Job, Customer & Claim, Run, Review, Pack, Export, Trace); the rest live in `web/src/launch/` so the seven-screen hackathon check stays as it was.

Every launch screen opens with a **Works now / Not connected yet** box. Anything that needs an outside service (email, payments, hosted sign-in) says so on the screen instead of pretending.

Where data lives today in replay: launch screens save to this browser, one separate storage area per company (`web/src/launch/store.ts`). Customer and adjuster links also still live in server memory for the current session (`server/portal-links.ts`) until the HTTP routes are wired to the new store. PR 1 adds durable Postgres tables for jobs, photos, intake, Direct Pay, pack-back, final sign-off, links, company records, and the spend log (`server/persist/`, `docs/real-claim.md`). Those rows survive a process restart in the PR 1 tests, which use in-process PGlite. Replay without a database directory still uses memory. All sample data is fictional (MOCK).

How to check it yourself:

```
npm test          # all unit tests
npm run typecheck
npm run check     # the 11 repo checkers
npm run build
```

Test files for the launch screens: `tests/launch-esign.test.ts`, `tests/launch-field.test.ts`, `tests/launch-billing.test.ts`, `tests/launch-packages.test.ts`, `tests/launch-admin.test.ts`, `tests/launch-portal.test.ts`, `tests/launch-shell.test.ts`.

## Acceptance criteria, screen by screen

### Claim workflow

**1 · Work Authorization signing.** Done when: the insured and the company representative each give electronic-records consent (checkbox, name, and the access code shown on the document typed back) before signing; signatures that are empty, just dots, a straight line, outside the pad, or malformed are refused; signing order is enforced (no signature before consent, no duplicate or unknown signer); each signature records name, role, Central time, and method; the signed PDF shows the ink, the document fingerprint (SHA-256), and a completion certificate; editing the document or the ink after signing is detected. Tests: `tests/launch-esign.test.ts`. Not connected: emailed one-time codes and IP capture.

**33 · Direct Pay signing.** Same signing rules as screen 1, with the direct-pay terms and the non-assignment notice. Tests: `tests/launch-esign.test.ts`.

**2 · Payment-instructions package.** Done when: the package stays blocked until the Direct Pay PDF is fully signed, payee name and mailing address are filled, and the sender domain passes; an approval is logged with name and time. Tests: `tests/launch-esign.test.ts` (each missing piece blocks). Not connected: sending email; you send from your own business mailbox.

**5 · Outside inspection.** Done when: every elevation/access photo is present (with time and SHA-256 fingerprint), weather and access are recorded, and the pre-existing damage question is answered before the step can finish. Tests: `tests/launch-field.test.ts`.

**8 · Storage since date of loss.** Done when: the custody log starts on the date of loss and refuses backdating, future dates, and anything after disposal; Add entry refuses a date before the date of loss instead of appending it first. Tests: `tests/launch-field.test.ts`, `tests/gtm-rest.test.ts`.

**10 · Crew proof of purchase.** Done when: a receipt cannot be saved without a photo, vendor, date, amount, and what it is for; future dates and nonsense amounts are refused; the running total adds up in cents. Tests: `tests/launch-field.test.ts`.

**38 · Possible resulting damage.** Done when: the water event and dated photos are logged first, a policy-note reference is required, wording that claims coverage, cause, or a special limit is refused, and a person records the decision. Tests: `tests/launch-field.test.ts`.

**7 · Non-salvageable gate.** Done when: a discard needs a before-photo, reason, and cost, a written authorization with a visible signature (always on), and disposal proof; steps cannot be skipped. Tests: `tests/launch-field.test.ts`.

**9 · Scope-change log.** Done when: every change needs a category and reason, each change gets its own e-signed change order, and an unsigned change blocks billing. Tests: `tests/launch-field.test.ts`, `tests/launch-esign.test.ts`.

**24 · Project home.** Done when: it shows a live summary (approved items, totals, signatures, links) read from the other screens for the active company. Create job opens a blank claim in this session (no photos or inventory) on the default Starter MOCK trial; a failed or cleared plan still blocks new jobs. Start capture on that job goes to Job, where the exterior gate can be completed by attaching the six required licensed stand-in stills with time and date and confirming the address (who and when). The seeded Jordan Ellery claim stays on the Demo job. A name longer than 120 characters is shortened and the shortening is shown. Also served by the hackathon Customer & Claim screen. Tests: `tests/jobs-blank.test.ts`, `tests/gtm-rest.test.ts`, `tests/gtm-v23c.test.ts`.

### Pack-back

**19 · Pack-back options.** Done when: the pack-back choice (full unpack, delivery only, or staged) must be in the contract before it is saved, customer pickup is refused until Gate 3, and the choice is priced in both totals. Tests: `tests/launch-billing.test.ts`.

**20 · Return checklist.** Done when: every box scanned or typed on return is checked against the outbound custody record, marked returned, missing, or damaged, and exceptions need notes and photo evidence; the summary shows what is still out. Uses the browser's barcode reader when it has one. Tests: `tests/launch-packages.test.ts`.

**16 · Certificate of Satisfaction.** Signed with the same rules as screen 1. Also served by the hackathon Pack screen (pack-back stages). Tests: `tests/launch-esign.test.ts`.

### Billing and packages

**4 · Invoice, both totals.** Done when: the company rate-card total and the total under the attached rules profile are shown side by side from the same usage, in cents, with no rounding drift. Tests: `tests/launch-billing.test.ts`.

**37 · Company rate card.** Done when: every rate edit needs a reason and is kept in a dated audit history; negative or malformed prices are refused. Tests: `tests/launch-billing.test.ts`.

**34 · Rules-profile admin.** Done when: profiles are labeled official, tenant-authored, or unverified sample; none is applied automatically; a named person must attach one, and a sample needs an "unverified" acknowledgment. Tests: `tests/launch-billing.test.ts`.

**15 · Payment follow-up.** Done when: follow-ups move draft → armed → paused/posted only with a verified sender and a person's approval, and due dates are computed. Tests: `tests/launch-billing.test.ts`. Not connected: sending the email.

**3 · Carrier questions.** Done when: answers are pre-filled from the job's state and every staff edit records who and when. Tests: `tests/launch-packages.test.ts`.

**11 · Carrier or program package.** Done when: the package lists what is ready and what is missing (signed authorizations, invoice, spreadsheet, photos), Check readiness states those missing reasons on the screen, and files are planned into emails that each stay under the size limit (counting attachment encoding), using few emails and never attaching an oversize file. Tests: `tests/launch-packages.test.ts`, `tests/gtm-rest.test.ts`.

**12 · Proof of Loss exhibits.** Done when: dates are checked (never before the request; never marked submitted without the insured's own signature date) and the exhibit list is generated. PackOut does not file or sign it. Tests: `tests/launch-packages.test.ts`.

**25 · SFIP contents inventory.** Done when: actual cash value is entered by a person (never computed), each line's loss is capped at quantity × that value, the 60-day countdown runs from the loss date, and the CSV export neutralizes spreadsheet formulas. Tests: `tests/launch-packages.test.ts`.

### Portals

**13 · Adjuster live portal, 14 · Customer live portal.** Done when: a link is random, time-limited (1 to 720 hours), revocable at once, and checked on every request; each view shows only approved records (never drafts) for the job the link was created for, not a default seeded demo; every open and download is logged. Creating or revoking a link requires send_packages (Crew is refused). Tests: `tests/launch-portal.test.ts` (revoked, expired, wrong token, drafts never appear end to end), `tests/gtm-v23c.test.ts`.

**17 · Upload for the adjuster.** Done when: the insured can upload a photo or receipt through their link; type and size are checked; only a small preview and the SHA-256 of the original are sent; uploads wait in the company's queue. Tests: `tests/launch-portal.test.ts`. Not connected: in-portal messages.

**18 · Tenant review queue.** Done when: each upload is approved or rejected by a company user with a reason, and only approved uploads become visible to the adjuster. Queue decisions require approve_items (Crew is refused). Tests: `tests/launch-portal.test.ts`, `tests/gtm-v23c.test.ts`.

### Company admin

**30 · Tenant signup.** Done when: a company needs a business-domain email, a confirmed mailbox, valid states, and acceptance of every legal document at its current version; duplicate companies are refused; each company gets its own storage; the signup email is stored as that company's Owner; the new company becomes the active company. Tests: `tests/launch-admin.test.ts`, `tests/gtm-rest.test.ts`. Not connected: emailed confirmation code, hosted database.

**31 · Subscription and billing.** Done when: a failed payment blocks new jobs but never blocks exporting existing jobs. Tests: `tests/launch-admin.test.ts`. Not connected: live card billing.

**32 · Users and roles.** Done when: only Owners/Admins manage users, only an Owner adds or removes an Owner, the last Owner cannot be removed, and removal takes effect at once. Acting as is also in the sidebar so a person can switch member without leaving the current screen. Review, Pack, and Export refuse Crew approvals when role checks are on; creating or revoking an adjuster share or portal link requires send_packages, and portal queue decisions require approve_items. The server reads the browser-sent acting role until hosted sign-in is connected, and denies the request when checks are on and the role header is missing. Tests: `tests/launch-admin.test.ts`, `tests/gtm-rest.test.ts`, `tests/gtm-v23c.test.ts`. Not connected: hosted sign-in.

**36 · Sender setup.** Done when: a live DNS lookup reports SPF, DKIM (at your selector), and DMARC for your domain; free-mail domains are refused. Tests: `tests/launch-billing.test.ts` (fake DNS answers, timeout). Not connected: mailbox ownership code.

**35 · Legal hold and retention.** Done when: holds need a reason, history is kept, auto-purge is off, and deletion is refused while any hold is on. Tests: `tests/launch-admin.test.ts`.

**39 · Cancellation and export.** Done when: cancelling starts a 30-day export window, a full export of the company's saved data is available, and deletion waits for the window and any holds. Tests: `tests/launch-admin.test.ts`.

**40 · Support and incident contact.** Done when: missing support details are shown as gaps and incidents are logged with dates. Tests: `tests/launch-admin.test.ts`. Support owner: Bridgett Sanders. Still open: support hours, incident email, and backup delivery path.

### Program modules

**26 · FEMA IHP personal-property file, 41 · SBA loan support, 27 · Investor personal-property log, 28 · College tenant mode, 29 · Government tenant mode.** Done when: FEMA and SBA files check number formats, show the appeal window, stamp pages, and never apply for anyone; the preservation log has no trash-out button and needs a named profile (Freddie Mac 1013 is listed but disabled); campus mode keeps separate lists, requires the institution's own rule reference, and Save mode stores a timestamp with that company's record; government mode refuses certification claims. Tests: `tests/launch-packages.test.ts`.

### Already in the hackathon screens

6 Human review queue (Review), 21 Adjuster packet (Export), 22 How this job was processed (Trace), 23 Capture & Bulk Add (Run). `tests/launch-shell.test.ts` checks that all 41 numbers are reachable.

## Not built yet (labeled in the app)

- Sending email, one-time codes, IP capture on signatures.
- Live card billing.
- Hosted database and sign-in; data stays in the browser, and links stay in server memory until restart.
- Messages inside the portals.
- Customer pickup and alternate delivery address.
- Freddie Mac 1013 form.
- Published support hours, security incident email, and backup delivery path (the support owner is Bridgett Sanders).
