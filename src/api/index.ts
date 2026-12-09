import { engine } from "@/lib/engine";
import { GasApi, loadGasConfig, saveGasConfig } from "./gas";
import type { ApiAdapter } from "@/lib/types";

export type BackendMode = "LOCAL" | "GAS";

export interface BackendInfo {
  mode: BackendMode;
  adapter: ApiAdapter;
  reason: string;
}

let cached: { key: string; info: BackendInfo } | null = null;

/**
 * Adapter selection: if a Google Apps Script Web App URL has been configured
 * (System > Backend Configuration) every request goes to Sheets/Drive; else the
 * identical local transactional engine is used so the app is fully usable.
 */
export function getApi(): BackendInfo {
  const cfg = loadGasConfig();
  const key = JSON.stringify([cfg.webAppUrl, cfg.apiKey, cfg.spreadsheetId, cfg.driveFolderId]);
  if (cached && cached.key === key) return cached.info;
  const info: BackendInfo =
    cfg.webAppUrl && /^https:\/\/script\.google\.com\/macros\/s\//.test(cfg.webAppUrl)
      ? { mode: "GAS", adapter: new GasApi(cfg), reason: "Google Apps Script Web App" }
      : { mode: "LOCAL", adapter: engine, reason: "Local transactional engine (backend Web App belum dikonfigurasi)" };
  cached = { key, info };
  return info;
}

export function isBackendConfigured(): boolean {
  return !!loadGasConfig().webAppUrl;
}

export { loadGasConfig, saveGasConfig };
