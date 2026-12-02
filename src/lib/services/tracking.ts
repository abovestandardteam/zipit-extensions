import { fetchSteamToken } from "../alarms/steam_token";
import { TRADE_PING_ALARM, registerTradeAlarmIfEnabled } from "../alarms/trade_ping";
import { StorageKey } from "../storage/keys";
import { pushInventory } from "./inventory_push";
import { INVENTORY_ALARM, registerInventoryAlarmIfEnabled } from "../alarms/inventory_poll";

export async function isTrackingEnabled(): Promise<boolean> {
  const s = await chrome.storage.local.get(StorageKey.TRACKING_ENABLED);
  return !!s[StorageKey.TRACKING_ENABLED];
}

// Opt-in (banner Enable button or popup toggle): sync token, remember the choice, start trade pings, push inventory.
export async function enableTracking(): Promise<{ ok: boolean; error?: string }> {
  const token = await fetchSteamToken(undefined, { force: true });
  if (!token.ok) return token;
  await chrome.storage.local.set({ [StorageKey.TRACKING_ENABLED]: true });
  await registerTradeAlarmIfEnabled();
  await registerInventoryAlarmIfEnabled();
  const inv = await pushInventory();
  return inv.ok ? { ok: true } : { ok: false, error: `Inventory sync failed: ${inv.error}` };
}

export async function disableTracking() {
  await chrome.storage.local.set({ [StorageKey.TRACKING_ENABLED]: false });
  await chrome.alarms.clear(TRADE_PING_ALARM);
  await chrome.alarms.clear(INVENTORY_ALARM);
}
