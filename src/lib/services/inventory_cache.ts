import { StorageKey } from "../storage/keys";
import { fetchAllSteamInventory, readSteamIDFromCookie } from "./steam";
import { ext } from "../ext";

// The full Steam inventory is fetched from Steam at most once per window and kept in chrome.storage.local.
// Page loads and pushes reuse it, so reloading the Zipit inventory page does NOT call Steam again.
// The 2h alarm refreshes it (force). Window is a bit over 2h so a late alarm doesn't cause a live fetch.
export const INVENTORY_CACHE_MAX_AGE_MS = 125 * 60 * 1000;

export type InventoryData = Awaited<ReturnType<typeof fetchAllSteamInventory>>;
export type CachedInventory = { steamID: string; fetchedAt: number; data: InventoryData };
export type InventoryResult = { data: InventoryData; fromCache: boolean; fetchedAt: number };

let inFlight: Promise<InventoryResult> | null = null;

// force=true always asks Steam (alarm, Refresh button, after a trade). Otherwise a cache that is
// complete, fresh and for the CURRENT Steam account is returned without any Steam request.
export function getInventory(opts: { force?: boolean; expectedSteamID?: string } = {}): Promise<InventoryResult> {
  if (!inFlight) inFlight = load(opts).finally(() => (inFlight = null)); // overlapping callers share one load
  return inFlight;
}

async function load({ force, expectedSteamID }: { force?: boolean; expectedSteamID?: string }): Promise<InventoryResult> {
  const liveID = await readSteamIDFromCookie(); // no network
  if (liveID && expectedSteamID && liveID !== expectedSteamID) {
    throw new Error("User is not logged into the expected Steam account");
  }
  if (!force && liveID) {
    const stored = (await ext.storage.local.get(StorageKey.INVENTORY_CACHE))[StorageKey.INVENTORY_CACHE] as CachedInventory | undefined;
    if (stored && stored.steamID === liveID && stored.data?.complete && Date.now() - stored.fetchedAt < INVENTORY_CACHE_MAX_AGE_MS) {
      return { data: stored.data, fromCache: true, fetchedAt: stored.fetchedAt };
    }
  }
  const data = await fetchAllSteamInventory(expectedSteamID);
  const fetchedAt = Date.now();
  // Only a complete inventory is cached, so a partial fetch is never served as "fresh".
  if (data.complete) {
    try {
      await ext.storage.local.set({ [StorageKey.INVENTORY_CACHE]: { steamID: data.steamid, fetchedAt, data } satisfies CachedInventory });
    } catch (e) {
      console.warn("Could not cache inventory (storage quota?):", e); // still return the data
    }
  }
  return { data, fromCache: false, fetchedAt };
}
