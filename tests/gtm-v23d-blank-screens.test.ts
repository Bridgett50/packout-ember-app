// GTM v23d: Pack and every other screen must render a fresh blank job without throwing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement, act, type ComponentType } from "react";
import { createRoot, type Root } from "react-dom/client";
// @ts-ignore jsdom 31 ships no types
import { JSDOM } from "jsdom";
import { OWNER_ROLE_HDR } from "./owner-headers.ts";
import { shownPhotoType, REQUIRED_EXTERIOR_STILLS } from "../web/src/exterior-stills.ts";

const JSON_HDR = { "content-type": "application/json", ...OWNER_ROLE_HDR };

function installDom() {
  const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", {
    url: "http://127.0.0.1:8787/",
    pretendToBeVisual: true,
  });
  const w = dom.window as any;
  const define = (key: string, value: unknown) => {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  };
  define("window", w);
  define("document", w.document);
  define("navigator", w.navigator);
  define("HTMLElement", w.HTMLElement);
  define("HTMLInputElement", w.HTMLInputElement);
  define("HTMLFormElement", w.HTMLFormElement);
  define("HTMLSelectElement", w.HTMLSelectElement);
  define("Node", w.Node);
  define("Event", w.Event);
  define("MouseEvent", w.MouseEvent);
  define("CustomEvent", w.CustomEvent);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  return w;
}

async function renderInto(w: any, Comp: ComponentType<any>, props: Record<string, unknown> = {}): Promise<{ root: Root; host: HTMLElement }> {
  const host = w.document.getElementById("root") as HTMLElement;
  host.innerHTML = "";
  const root = createRoot(host);
  await act(async () => {
    root.render(createElement(Comp, props));
  });
  return { root, host };
}

function jsonBody(res: { body: string | Buffer }): any {
  return JSON.parse(String(res.body));
}

test("GTM-D1: GET /api/pack for a new job always includes array fields, and Pack guards tool_log", async () => {
  const { handle } = await import("../server/server.ts");
  const created = handle("POST", "/api/jobs", JSON.stringify({ name: "Blank pack crash (MOCK)", id: "job-v23d-pack" }), JSON_HDR);
  assert.equal(created.status, 200, String(created.body));
  const pack = jsonBody(handle("GET", "/api/pack", "", { "x-packout-job": "job-v23d-pack" }));
  assert.ok(Array.isArray(pack.tool_log), "tool_log must be an array");
  assert.ok(Array.isArray(pack.boxes));
  assert.ok(Array.isArray(pack.items));
  assert.ok(Array.isArray(pack.padWrappedLines));
  assert.equal(pack.tool_log.length, 0);
  const ui = readFileSync("web/src/screens/Pack.tsx", "utf8");
  assert.match(ui, /Array\.isArray\(data\.tool_log\) \? data\.tool_log : \[\]/);
  assert.doesNotMatch(ui, /\{data\.tool_log\.map\(/);
});

test("GTM-D2: every core and launch screen renders blank-job API responses without throwing", async () => {
  const w = installDom();
  const { handle } = await import("../server/server.ts");
  const { testApi } = await import("../web/src/test-api.ts");
  const created = handle("POST", "/api/jobs", JSON.stringify({ name: "Blank screen sweep (MOCK)", id: "job-v23d-screens" }), JSON_HDR);
  assert.equal(created.status, 200, String(created.body));
  const jobHdr = { "x-packout-job": "job-v23d-screens" };
  const get = (path: string) => jsonBody(handle("GET", path, "", path === "/api/review" ? jobHdr : jobHdr));
  const payloads: Record<string, unknown> = {
    "/api/job": get("/api/job"),
    "/api/claim": get("/api/claim"),
    "/api/ops": get("/api/ops"),
    "/api/run": get("/api/run"),
    "/api/pack": get("/api/pack"),
    "/api/export": get("/api/export"),
    "/api/review": get("/api/review"),
    "/api/trace": get("/api/trace"),
    "/api/status": get("/api/status"),
    "/api/portal/links": { links: [], audit: [], reviewToken: "test-token" },
    "/api/portal/queue": { uploads: [], reviewToken: "test-token" },
  };
  testApi.payloads = payloads;
  testApi.post = async () => ({});

  const { default: Job } = await import("../web/src/screens/Job.tsx");
  const { default: CustomerClaim } = await import("../web/src/screens/CustomerClaim.tsx");
  const { default: Run } = await import("../web/src/screens/Run.tsx");
  const { default: Review } = await import("../web/src/screens/Review.tsx");
  const { default: Pack } = await import("../web/src/screens/Pack.tsx");
  const { default: Export } = await import("../web/src/screens/Export.tsx");
  const { default: Trace } = await import("../web/src/screens/Trace.tsx");
  const { default: ClaimHeader } = await import("../web/src/components/ClaimHeader.tsx");
  const { ProjectHomeScreen } = await import("../web/src/launch/screens/ProjectHome.tsx");
  const { HubScreen } = await import("../web/src/launch/screens/Hub.tsx");
  const { SECTIONS } = await import("../web/src/launch/registry.tsx");

  const screens: { name: string; Comp: ComponentType<any>; props?: Record<string, unknown> }[] = [
    { name: "ClaimHeader", Comp: ClaimHeader },
    { name: "Job", Comp: Job },
    { name: "Customer & Claim", Comp: CustomerClaim },
    { name: "Run", Comp: Run },
    { name: "Review", Comp: Review },
    { name: "Pack", Comp: Pack },
    { name: "Export", Comp: Export },
    { name: "Trace", Comp: Trace },
    { name: "Project home", Comp: ProjectHomeScreen, props: { go: () => {} } },
    { name: "All 41 App Map screens", Comp: HubScreen, props: { go: () => {} } },
  ];
  for (const sec of SECTIONS) {
    for (const e of sec.entries) {
      if (e.key === "24") continue;
      screens.push({ name: `${e.mapIds.join("·")} ${e.label}`, Comp: e.Component, props: { go: () => {}, token: "a".repeat(64) } });
    }
  }

  const failures: string[] = [];
  let last: Root | null = null;
  for (const s of screens) {
    try {
      if (last) {
        const prev = last;
        await act(async () => { prev.unmount(); });
      }
      const rendered = await renderInto(w, s.Comp, s.props ?? {});
      last = rendered.root;
    } catch (err) {
      failures.push(`${s.name}: ${(err as Error).stack ?? (err as Error).message}`);
    }
  }
  if (last) await act(async () => { last!.unmount(); });
  testApi.payloads = null;
  testApi.post = undefined;
  assert.equal(failures.length, 0, `Blank-job render crashed:\n${failures.join("\n\n")}`);
  assert.ok(screens.length >= 40, `expected core + launch screens, got ${screens.length}`);
});

test("GTM-C1b: adding two stills without touching the dropdown keeps both types", async () => {
  assert.equal(shownPhotoType(["address_marker", "street_view"], "front_elevation"), "address_marker");
  assert.equal(shownPhotoType(["front_elevation", "address_marker"], "front_elevation"), "front_elevation");

  const w = installDom();
  const { handle } = await import("../server/server.ts");
  const { testApi } = await import("../web/src/test-api.ts");
  const { default: Job } = await import("../web/src/screens/Job.tsx");
  const created = handle("POST", "/api/jobs", JSON.stringify({ name: "Two stills dropdown (MOCK)", id: "job-v23d-twostill" }), JSON_HDR);
  assert.equal(created.status, 200, String(created.body));
  const jobHdr = { ...JSON_HDR, "x-packout-job": "job-v23d-twostill" };
  const refresh = () => {
    testApi.payloads = {
      "/api/job": jsonBody(handle("GET", "/api/job", "", jobHdr)),
      "/api/claim": jsonBody(handle("GET", "/api/claim", "", jobHdr)),
      "/api/ops": jsonBody(handle("GET", "/api/ops", "", jobHdr)),
    };
  };
  refresh();
  testApi.post = async (path, body) => {
    const res = handle("POST", path, JSON.stringify(body), jobHdr);
    const data = jsonBody(res);
    refresh();
    if (res.status >= 400) return { error: data.error };
    return data;
  };

  const { root, host } = await renderInto(w, Job);
  const setInput = (el: HTMLInputElement, value: string) => {
    const desc = Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, "value");
    const tracker = (el as any)._valueTracker;
    if (tracker) tracker.setValue("");
    desc!.set!.call(el, value);
    el.dispatchEvent(new w.Event("input", { bubbles: true }));
    el.dispatchEvent(new w.Event("change", { bubbles: true }));
  };
  const flush = async () => {
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  };
  const addOnce = async (when: string) => {
    const form = host.querySelector('[data-testid="exterior-add-photo"]') as HTMLFormElement;
    assert.ok(form, "add-photo form should be on a new job");
    const select = form.querySelector("select") as HTMLSelectElement;
    // Do not change the type dropdown.
    const shown = select.value;
    const time = form.querySelector('input[type="datetime-local"]') as HTMLInputElement;
    await act(async () => { setInput(time, when); });
    assert.equal(time.value, when);
    await act(async () => {
      form.dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
    });
    await flush();
    return shown;
  };
  const firstShown = await addOnce("2026-11-29T10:00");
  assert.equal(firstShown, "front_elevation");
  const secondShown = await addOnce("2026-11-29T10:05");
  assert.equal(secondShown, "address_marker");
  const ops = jsonBody(handle("GET", "/api/ops", "", jobHdr));
  assert.equal(ops.exterior.photos.length, 2, JSON.stringify(ops.exterior.photos));
  assert.deepEqual(ops.exterior.photos.map((p: { photo_type: string }) => p.photo_type), [
    "front_elevation",
    "address_marker",
  ]);
  assert.equal(ops.exterior.photos[0].captured_at, "2026-11-29T10:00:00-06:00");
  assert.equal(ops.exterior.photos[1].captured_at, "2026-11-29T10:05:00-06:00");
  await act(async () => { root.unmount(); });
  testApi.payloads = null;
  testApi.post = undefined;
  assert.equal(REQUIRED_EXTERIOR_STILLS.length, 6);
});

test("GTM-C1c: the server refuses to overwrite an existing still unless replace is explicit", async () => {
  const { handle } = await import("../server/server.ts");
  const created = handle("POST", "/api/jobs", JSON.stringify({ name: "No silent overwrite (MOCK)", id: "job-v23d-replace" }), JSON_HDR);
  assert.equal(created.status, 200, String(created.body));
  const hdr = { ...JSON_HDR, "x-packout-job": "job-v23d-replace" };
  const still = {
    photo_type: "front_elevation",
    photo: "photos/exterior/4670406821.jpg",
    captured_at: "2026-11-29T10:00:00-06:00",
  };
  assert.equal(handle("POST", "/api/job/exterior/photo", JSON.stringify(still), hdr).status, 200);
  const again = handle("POST", "/api/job/exterior/photo", JSON.stringify({ ...still, captured_at: "2026-11-29T10:05:00-06:00" }), hdr);
  assert.equal(again.status, 409, String(again.body));
  assert.match(String(again.body), /already on this job/i);
  const kept = jsonBody(handle("GET", "/api/ops", "", hdr));
  assert.equal(kept.exterior.photos.length, 1);
  assert.equal(kept.exterior.photos[0].captured_at, "2026-11-29T10:00:00-06:00");
  const replaced = handle("POST", "/api/job/exterior/photo", JSON.stringify({ ...still, captured_at: "2026-11-29T10:09:00-06:00", replace: true }), hdr);
  assert.equal(replaced.status, 200, String(replaced.body));
  const after = jsonBody(handle("GET", "/api/ops", "", hdr));
  assert.equal(after.exterior.photos.length, 1);
  assert.equal(after.exterior.photos[0].captured_at, "2026-11-29T10:09:00-06:00");
});

test("GTM-C1d: creating a job with a reused id starts with an empty exterior, not leftover stills", async () => {
  const { handle } = await import("../server/server.ts");
  const first = handle("POST", "/api/jobs", JSON.stringify({ name: "First session (MOCK)", id: "job-1" }), JSON_HDR);
  assert.equal(first.status, 200, String(first.body));
  const hdr = { ...JSON_HDR, "x-packout-job": "job-1" };
  assert.equal(handle("POST", "/api/job/exterior/photo", JSON.stringify({
    photo_type: "front_elevation",
    photo: "photos/exterior/4670406821.jpg",
    captured_at: "2026-11-29T10:00:00-06:00",
  }), hdr).status, 200);
  assert.equal(jsonBody(handle("GET", "/api/ops", "", hdr)).exterior.photos.length, 1);
  const second = handle("POST", "/api/jobs", JSON.stringify({ name: "Later session (MOCK)", id: "job-1" }), JSON_HDR);
  assert.equal(second.status, 200, String(second.body));
  const ops = jsonBody(handle("GET", "/api/ops", "", hdr));
  assert.equal(ops.exterior.photos.length, 0);
  assert.equal(ops.exterior.address_verification.address_confirmed, false);
  const src = readFileSync("web/src/launch/logic/access.ts", "utf8");
  assert.match(src, /export function nextJobId/);
  assert.doesNotMatch(src, /id = `job-\$\{jobs\.length \+ 1\}`/);
});

test("GTM-C2b: Live links on a blank job does not tell the reviewer to approve lines first", () => {
  const ui = readFileSync("web/src/launch/screens/Portals.tsx", "utf8");
  assert.doesNotMatch(ui, /Approve lines on Review first/);
  assert.match(ui, /empty portal until lines are approved/i);
});
