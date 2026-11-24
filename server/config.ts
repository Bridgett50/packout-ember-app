// Central settings. Checked by checkers/check-ledger.mjs.
export const EMBER_MODEL = "muse-ember-1.0";
export const DEFAULT_API_BASE = "https://api.meta.ai/v1";
// Project hard stop: no new Ember call once the ledger reaches this total (event cap is $10).
export const HARD_STOP_USD = 6.0;
// Separate cap for passcode-protected Live mode on a public deployment.
export const LIVE_DEMO_CAP_USD = 0.5;
// Photos are resized to 512 px and sent 8 per request (Meta photo recipe).
export const PHOTOS_PER_REQUEST = 8;
export const PHOTO_MAX_PX = 512;

export type AppMode = "replay" | "private";

export function readSettings(env: Record<string, string | undefined> = process.env) {
  const mode: AppMode = env.APP_MODE === "private" ? "private" : "replay";
  return {
    mode,
    liveEnabled: env.EMBER_LIVE_ENABLED === "yes",
    apiBase: env.MODEL_API_BASE || DEFAULT_API_BASE,
    hasKey: Boolean(env.MODEL_API_KEY),
    hasPasscode: Boolean(env.LIVE_PASSCODE),
    ledgerPath: env.LEDGER_PATH || "trace/ledger.jsonl",
  };
}
