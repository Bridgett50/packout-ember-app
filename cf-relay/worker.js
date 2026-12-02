// Muse describe relay (Cloudflare Worker, free plan).
// Why: Meta answers 404 model_not_found for our key from the judge server's Render (AWS Oregon) address; this relay
// sends the same request from Cloudflare instead. Secrets are Worker secrets only: MODEL_API_KEY and RELAY_SECRET.
// The app calls POST <relay>/v1/responses with "Authorization: Bearer <RELAY_SECRET>"; the relay swaps in the Meta key.
// Limits: model muse-ember-1.0 only, max_output_tokens 16..1000, no tools or background, body <= 2 MB, 60 calls a day (KV count).
const META = "https://api.meta.ai/v1/responses";
const MODEL = "muse-ember-1.0";
const MAX_BODY = 2_000_000;
const DAILY_CAP = 60;

const json = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

async function secretOk(header, want) {
  if (!want || want.length < 24) return false;
  const got = typeof header === "string" && header.startsWith("Bearer ") ? header.slice(7) : "";
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(got)), crypto.subtle.digest("SHA-256", enc.encode(want))]);
  const x = new Uint8Array(a), y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/healthz") return json(200, { ok: true });
    if (request.method !== "POST" || url.pathname !== "/v1/responses") return json(404, { error: { message: "Not found." } });
    if (!(await secretOk(request.headers.get("authorization"), env.RELAY_SECRET))) {
      return json(403, { error: { message: "Relay secret missing or wrong.", code: "relay_forbidden" } });
    }
    if (!env.MODEL_API_KEY) return json(503, { error: { message: "Relay has no Meta key.", code: "relay_not_configured" } });
    const raw = await request.text();
    if (raw.length > MAX_BODY) return json(413, { error: { message: "Body too large.", code: "payload_too_large" } });
    let body;
    try { body = JSON.parse(raw); } catch { return json(400, { error: { message: "Body is not JSON." } }); }
    const out = body?.max_output_tokens;
    if (body?.model !== MODEL || !Number.isInteger(out) || out < 16 || out > 1000 || (Array.isArray(body.tools) && body.tools.length) || body.background) {
      return json(400, { error: { message: `Relay only forwards ${MODEL} with max_output_tokens 16..1000 and no tools.`, code: "relay_refused" } });
    }
    const day = new Date().toISOString().slice(0, 10);
    const countKey = `count:${day}`;
    const used = Number(await env.RELAY_COUNT.get(countKey)) || 0;
    if (used >= DAILY_CAP) return json(429, { error: { message: "Relay daily cap reached.", code: "rate_limit_exceeded" } });
    await env.RELAY_COUNT.put(countKey, String(used + 1), { expirationTtl: 3 * 86400 });
    try {
      const r = await fetch(META, { method: "POST", headers: { Authorization: `Bearer ${env.MODEL_API_KEY}`, "Content-Type": "application/json" }, body: raw });
      const text = (await r.text()).split(env.MODEL_API_KEY).join("[key]");
      return new Response(text, { status: r.status, headers: { "content-type": r.headers.get("content-type") || "application/json", "cache-control": "no-store" } });
    } catch {
      return json(502, { error: { message: "Relay could not reach Meta.", code: "backend_unavailable" } });
    }
  },
};
