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
