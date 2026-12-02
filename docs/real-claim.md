# Real-claim path (PR 1 and recorded decisions)

This note records the v4 real-claim plan decisions (t2220u, Sunday, Nov 29, 2026, America/Chicago) and what PR 1 built. Later pull requests are not in this branch yet.

## Decisions (t2220u)

- The job inbox is the Loving Grace email, `bridgettsanders50@lovinggracetechnologies.com`.
- The final sign-off is signed by the customer only (the insured). The PR 11 test default matches that list. A company representative or carrier signature is not required on that gate. The Certificate of Satisfaction on launch screen 16 is a different document.
- Use the Twilio free trial for calls, with its official trial limits. Custom texts stay behind a later upgrade Go.
- Use the UptimeRobot free keep-warm, with its official limits. Do not buy UptimeRobot SMS or voice alert credits. A 24/7 keep-warm uses about 744 of the 750 Free instance hours in a 31-day month, leaving about 6 hours in that pool, shared with any other Free web services in the workspace.

## What PR 1 adds

Durable Postgres tables for jobs, photos, intake records, preferred-contact and consent records, Direct Pay documents and signers, Direct Pay waivers, approvals, packing, portal and share links, company records, the Ember spend log, pack-back boxes, pack-back stage photos, delivery and close signatures, and the final sign-off (customer only).

The store lives in `server/persist/`. Tests open an in-process Postgres (PGlite) on a temporary directory, close it, and open it again, which is the process-restart check. No paid account is required. Replay mode is unchanged: when no database directory is passed, the existing in-memory demo job and APIs still run.

The store never reads a `.env` file. A hosted `PACKOUT_DATABASE_URL` is reserved for a later Render hookup (PR 12). Do not put a live connection string in the repo.

The default required signer list for the final sign-off table is `customer` (`FINAL_SIGNOFF_REQUIRED_SIGNERS` in `server/persist/store.ts`).


## HTTP wiring (PR 6 follow-up)

When `PACKOUT_DATA_DIR` is already in the process environment, `server/server.ts` opens `ClaimStore` on that directory before it listens. Replay without a data directory keeps today's in-memory Maps. The store still does not read a `.env` file.

Existing job, exterior, review, share, portal, and spend routes dual-write to the store. New HTTP routes write and read intake, preferred contact, consent, Direct Pay, waivers, pack-back, final sign-off, company records, inventory lines, and spend. Launch screens post Direct Pay and company data to `/api/launch/direct-pay` and `/api/launch/company`. `GET /api/trace` still includes the committed Gate 2 fixture; when a data directory is set, `live` comes from `spend_log`.

When a data directory is set, `Ledger.record` (the live Ember path) also writes `spend_log`, so live spend survives a restart and `GET /api/trace` can read it back. `POST /api/jobs` accepts `rooms_in_scope` and stores it on the job so a portal upload can name a room in scope.

A final sign-off with status `complete` is refused unless a customer signer row is present.


## Sign-in (PR 2)

People sign in with a business email and a password, or a one-time code. The code send is stubbed until PR 4's mailer is connected; in replay, `POST /api/auth/request-otp` returns `dev_code` so tests can verify without a mailbox. Sessions are `pe_auth` cookies the server issues and stores in the database.

When `PACKOUT_REQUIRE_AUTH` is set, the server uses the session role and ignores a browser-chosen `X-PackOut-Role` header. A person in Company A cannot open Company B's jobs. Replay without that flag still uses the existing role header, so the public demo and current header-based tests keep working.

The staff browser uses business email and password sign-in. It lists only jobs in the authenticated company. The deployment operator provisions the configured owner through the registration API. With hosted Postgres or private mode, that request requires a deployment secret of at least 32 bytes in `PACKOUT_OWNER_BOOTSTRAP_TOKEN` and the matching `X-PackOut-Owner-Bootstrap` request header. Keep that secret outside the repository and remove it from the environment after provisioning. Password reset and email one-time-code delivery require separate setup.


## Preferred contact (PR 3)

The preferred contact method is exactly `call`, `text`, or `email`. A new contract form cannot be saved without one. An incoming job order may carry the same field; if the line is missing, the default is `call`.

A custom text is refused unless a text opt-in consent record exists (who consented, phone, time in Central Time, method of consent, and the exact approved words) and a paid or upgraded SMS path is approved (`PACKOUT_SMS_UPGRADED`). On the $0 path a text preference is stored and flagged, and a custom text is not sent. A contact attempt that uses the wrong method is refused. Consent rows cannot be altered; a later change is a new logged event.


## Email intake (PR 4)

The approved job inbox is `bridgettsanders50@lovinggracetechnologies.com`. `POST /api/intake/import` (or a signed Zoho webhook, or a Mail API poll from `GET /api/keep-warm`) parses an assignment, opens a job, and assigns a human job number (`LG-YYYY-NNNN`). The internal id stays a `job-${n}-${timestamp}` slug. Confirmation one is recorded immediately and includes that number. Confirmations two and three are recorded only after assign and after the inspection is set. Sends are written to an outbox; they are not actually mailed.

Replay and the public demo still require `MOCK-` claim and policy numbers. Private-intake mode (`PACKOUT_PRIVATE_INTAKE=yes`) lifts those two guards. The Mail API host is read from `PACKOUT_ZOHO_MAIL_HOST` and is not hard-coded. Keep-warm runs one poll before it returns 200. HTML bodies are converted to plain text before parsing. A flagged text-preference job is not past SLA until a person switches the method to call or email and that clock then expires.


## Client contact (PR 5)

The dial vendor is Twilio. On the $0 path a preferred method of call places a trial call through a fake Twilio client, using custom TwiML `<Say>` or `<Play>`. A preferred method of email records an email and does not call or text. Custom SMS is refused on the trial. A trial text, if sent at all, must use a named template such as `sms_appointment_reminders` and a verified US number. A text preference is stored and flagged and does not complete the contacted step by a custom text. A successful contact writes the inspection appointment and trips confirmation three. A failed contact is logged and does not pretend the inspection is set. The only model that may draft a contact script is `muse-ember-1.0`; this path does not make a live Ember call. Zoho CPaaS Voice is not the $0 call path.


## Direct Pay (PR 6)

Direct Pay is required on insurance claims. Packout and invoicing stay blocked until the Direct Pay document is signed. An invoice on an insurance job is addressed to the insurer, not the insured. A job that is not an insurance claim may advance only with a logged waiver (who decided, when, and why). The non-assignment notice on the Direct Pay form is unchanged: this is a direction to pay, not an assignment of the policy.


## Device photos (PR 7)

The Job screen stores device photos. A phone or iPad can take a photo or choose from the library. A computer can use a file picker or drag-and-drop. The server checks type and size, fingerprints the original bytes, converts HEIC to JPEG, and resizes the file so it can fit in the Free Postgres budget. If HEIC conversion fails, the photo is refused with a retry instruction and is not silently dropped. Licensed CC BY 2.0 stand-in stills remain available for demo and replay and stay clearly labeled. Room photos can be added after the six exterior types and the address confirmation are done. the client the client’s photos and data are never used. Camera and library on a real phone or iPad belong in the release test; a node test cannot see an iPhone camera.
