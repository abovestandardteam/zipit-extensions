import { StorageKey } from "../storage/keys";
import { pushInventory } from "../services/inventory_push";

// Reads the inventory from Steam every 2 minutes while tracking is on, and uploads it to Zipit only
// when it changed (or every 6h regardless). Steam 429/403 are handled by the shared cooldown in steam_guard.ts.
export const INVENTORY_ALARM = "zipitInventoryAlarm";
export const INVENTORY_ALARM_PERIOD_MINUTES = 2;

let running = false;

export async function registerInventoryAlarmIfEnabled() {
  const s = await chrome.storage.local.get(StorageKey.TRACKING_ENABLED);
  if (s[StorageKey.TRACKING_ENABLED]) chrome.alarms.create(INVENTORY_ALARM, { periodInMinutes: INVENTORY_ALARM_PERIOD_MINUTES });
}

export async function pollInventory() {
  if (running) return; // a slow run must not overlap the next tick
  running = true;
  try {
    const s = await chrome.storage.local.get(StorageKey.TRACKING_ENABLED);
    if (!s[StorageKey.TRACKING_ENABLED]) return;
    await pushInventory(undefined, { onlyIfChanged: true, useCache: true });
  } finally {
    running = false;
  }
}
