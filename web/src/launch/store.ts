// Launch-screen storage. Each company (tenant) gets its own key prefix, so switching company switches every
// launch screen's data and one company can never read another's records in this browser. Offline only:
// data stays in this browser's localStorage until a hosted database is connected (labeled on screen).
import { useCallback, useEffect, useState } from "react";
import { testApi } from "../test-api.ts";


function postToServer(path: string, body: unknown): void {
  if (testApi.post) {
    void testApi.post(path, body);
    return;
  }
  if (typeof fetch === "function") {
    void fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => undefined);
  }
}

export const TENANT_KEY = "packout.launch.activeTenant";
export const DEFAULT_TENANT = "harbor-lane-demo";
export const STORE_EVENT = "packout-launch-store";
const EVENT = STORE_EVENT;

export function activeTenant(): string {
  try { return localStorage.getItem(TENANT_KEY) || DEFAULT_TENANT; } catch { return DEFAULT_TENANT; }
}

export function setActiveTenant(id: string) {
  localStorage.setItem(TENANT_KEY, id);
  window.dispatchEvent(new Event(EVENT));
}

export function storeKey(tenant: string, module: string): string {
  if (!/^[a-z0-9-]{1,60}$/.test(tenant)) throw new Error("bad tenant id");
  if (!/^[a-z0-9-]{1,60}$/.test(module)) throw new Error("bad module id");
  return `packout.launch.${tenant}.${module}`;
}

export function readStore<T>(module: string, initial: T, tenant = activeTenant()): T {
  try {
    const raw = localStorage.getItem(storeKey(tenant, module));
    return raw ? (JSON.parse(raw) as T) : initial;
  } catch { return initial; }
}

export function writeStore<T>(module: string, value: T, tenant = activeTenant()) {
  localStorage.setItem(storeKey(tenant, module), JSON.stringify(value));
  if (module === "sign-direct-pay") {
    postToServer("/api/launch/direct-pay", { tenant, module: "sign-direct-pay", value });
  }
  window.dispatchEvent(new Event(EVENT));
}

/** Platform-level records (the list of companies) live outside any one tenant. */
export function readPlatform<T>(key: string, initial: T): T {
  try { const raw = localStorage.getItem(`packout.platform.${key}`); return raw ? (JSON.parse(raw) as T) : initial; } catch { return initial; }
}
export function writePlatform<T>(key: string, value: T) {
  localStorage.setItem(`packout.platform.${key}`, JSON.stringify(value));
  if (key === "tenants" && Array.isArray(value)) {
    for (const row of value as { id?: string; legal_name?: string; name?: string }[]) {
      const id = String(row?.id ?? "").trim();
      const legal_name = String(row?.legal_name ?? row?.name ?? "").trim();
      if (id && legal_name) postToServer("/api/launch/company", { id, legal_name, payload: row });
    }
  }
  window.dispatchEvent(new Event(EVENT));
}

export function useTenant(): string {
  const [t, setT] = useState(activeTenant);
  useEffect(() => {
    const on = () => setT(activeTenant());
    window.addEventListener(EVENT, on);
    window.addEventListener("storage", on);
    return () => { window.removeEventListener(EVENT, on); window.removeEventListener("storage", on); };
  }, []);
  return t;
}

/** State saved per company. Re-reads when the active company changes or another tab writes. */
export function useLaunch<T>(module: string, initial: T): [T, (next: T | ((prev: T) => T)) => void] {
  const tenant = useTenant();
  const [value, setValue] = useState<T>(() => readStore(module, initial, tenant));
  useEffect(() => {
    setValue(readStore(module, initial, tenant));
    const on = () => setValue(readStore(module, initial, activeTenant()));
    window.addEventListener("storage", on);
    window.addEventListener(STORE_EVENT, on);
    return () => {
      window.removeEventListener("storage", on);
      window.removeEventListener(STORE_EVENT, on);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [module, tenant]);
  const set = useCallback((next: T | ((prev: T) => T)) => {
    setValue((prev) => {
      const v = typeof next === "function" ? (next as (p: T) => T)(prev) : next;
      writeStore(module, v, tenant);
      return v;
    });
  }, [module, tenant]);
  return [value, set];
}

export function nowCentral(): string {
  const d = new Date();
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZoneName: "short" }).formatToParts(d).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second} ${parts.timeZoneName}`;
}

export function uid(prefix: string): string {
  const b = new Uint8Array(5);
  crypto.getRandomValues(b);
  return `${prefix}-${[...b].map((x) => x.toString(16).padStart(2, "0")).join("")}`;
}
