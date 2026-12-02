// GTM-5: visible Trace excerpt row costs must add to a labeled excerpt total, not the 150-call headline.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("GTM-5: Trace excerpt row costs sum to the labeled excerpt total, which is not the 150-call headline", async () => {
  const { handle } = await import("../server/server.ts");
  const { excerptFloor } = await import("../server/trace-summary.ts");

  const fixture = JSON.parse(readFileSync("data/fixtures/trace.json", "utf8"));
  const excerpt = excerptFloor(fixture.entries);
  assert.equal(excerpt.calls, 59);
  assert.equal(Number(excerpt.floor_usd.toFixed(9)), 0.109572704);
  const body = JSON.parse(String(handle("GET", "/api/trace").body));
  assert.equal(body.committed.calls, 150);
  assert.notEqual(Number(body.committed.measured_usd_from_usage), excerpt.floor_usd);
  assert.notEqual(Number(body.committed.ledger_floor_usd), excerpt.floor_usd);
  assert.equal(body.excerpt.calls, 59);
  assert.equal(Number(body.excerpt.floor_usd.toFixed(9)), 0.109572704);
  assert.match(String(body.excerpt.note), /59 of 150/);

  const ui = readFileSync("web/src/screens/Trace.tsx", "utf8");
  assert.match(ui, /data-testid="trace-excerpt-sum"/);
  assert.match(ui, /sumRenderedBadgeStrings|excerptSum\.label|excerptFloorSum|excerpt\.floor_usd|excerptFloor/);
  assert.match(ui, /of 150/);
  assert.match(ui, /do not add/i);
  assert.match(ui, /already in the 150-call/);
});
