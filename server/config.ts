// Central settings. Checked by checkers/check-ledger.mjs.
import { accessSync, constants, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";

export const EMBER_MODEL = "muse-ember-1.0";
export const DEFAULT_API_BASE = "https://api.meta.ai/v1";
// Project hard stop: no new Ember call once the ledger reaches this total (event cap is $10).
export const HARD_STOP_USD = 6.0;
// Separate cap for every call made by a public, passcode-protected Live-demo deployment (APP_MODE=live-demo).
export const LIVE_DEMO_CAP_USD = 0.5;
// Operator alert (not a hard stop): warn and halt further planned batches at this total, well under $6.
export const SPEND_ALERT_USD = 5.0;
// Every request sends max_output_tokens; no request may ask for more than this.
export const MAX_OUTPUT_TOKENS_LIMIT = 8_000;
// Photos are resized to 512 px and sent 8 per request (Meta photo recipe).
export const PHOTOS_PER_REQUEST = 8;
export const PHOTO_MAX_PX = 512;

// replay: recorded data only, no live client. private: the owner machine. live-demo: public deployment, passcode, $0.50 cap.
export type AppMode = "replay" | "private" | "live-demo";

export function readSettings(env: Record<string, string | undefined> = process.env) {
  const mode: AppMode = env.APP_MODE === "private" ? "private" : env.APP_MODE === "live-demo" ? "live-demo" : "replay";
  return {
    mode,
    liveEnabled: env.EMBER_LIVE_ENABLED === "yes",
    apiBase: env.MODEL_API_BASE || DEFAULT_API_BASE,
    hasKey: Boolean(env.MODEL_API_KEY),
    hasPasscode: Boolean(env.LIVE_PASSCODE),
    ledgerPath: env.LEDGER_PATH || "trace/ledger.jsonl",
    hasLedgerPath: Boolean(env.LEDGER_PATH),
    ledgerPersistent: env.LEDGER_PERSISTENT === "1",
  };
}

export type AppSettings = ReturnType<typeof readSettings>;

// Live-demo mode must not start with an ephemeral ledger; require explicit LEDGER_PERSISTENT=1 and a writable path.
export function assertLiveDemoStorage(settings: AppSettings) {
  if (settings.mode !== "live-demo") return;
  if (!settings.ledgerPersistent) {
    throw new Error("Live-demo mode refused: LEDGER_PERSISTENT=1 is required so spend persists across restarts.");
  }
  if (!settings.hasLedgerPath) {
    throw new Error("Live-demo mode refused: LEDGER_PATH must be explicitly set to persistent storage.");
  }
  const abs = resolve(settings.ledgerPath);
  const dir = dirname(abs);
  if (!existsSync(dir)) {
    throw new Error(`Live-demo mode refused: persistent ledger directory does not exist (${dir}).`);
  }
  try {
    accessSync(dir, constants.W_OK);
    if (existsSync(abs)) accessSync(abs, constants.W_OK);
  } catch {
    throw new Error(`Live-demo mode refused: persistent ledger path is not writable (${abs}).`);
  }
}

export function listenAddress(env: Record<string, string | undefined> = process.env) {
  const port = Number(env.PORT || 8787);
  const host = env.HOST || "0.0.0.0";
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid PORT (${env.PORT}); must be an integer from 1 to 65535.`);
  }
  return { host, port };
}
