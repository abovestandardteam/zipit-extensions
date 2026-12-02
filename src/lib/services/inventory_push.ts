import { ZipitEnv, apiUrl, getActiveEnv } from "../../environment";
import { fetchAllSteamInventory, getSteamAuth } from "./steam";
import { StorageKey } from "../storage/keys";

// Pushes the user's full CS2 inventory (contexts 2 + 16) to the Zipit backend.
// Endpoint contract (backend to implement): POST {api}/extension/inventory, JSON body =
//   { steamid, complete, total_inventory_count, fetched_count, missing_count, pages, contexts,
//     assets, descriptions, asset_properties }
// The Steam token is NOT part of this payload.
const INVENTORY_PUSH_PATH = "/extension/inventory";

type PushResult = { ok: boolean; error?: string; fetched?: number; skipped?: boolean };

const MIN_PUSH_GAP_MS = 10 * 60 * 1000; // non-forced pushes skip if this account was pushed this recently
let inFlight: Promise<PushResult> | null = null;

// One push at a time: a site ping, the 2h alarm and a banner click that overlap share the same run.
// force=true (banner Enable, 2h alarm) ignores the "pushed recently" throttle.
export function pushInventory(env?: ZipitEnv, opts: { force?: boolean } = {}): Promise<PushResult> {
  if (!inFlight) inFlight = doPush(env, opts).finally(() => (inFlight = null));
  return inFlight;
}

async function doPush(env: ZipitEnv | undefined, opts: { force?: boolean }): Promise<PushResult> {
  try {
    env = env ?? (await getActiveEnv());
    const { [StorageKey.STEAM_TOKEN]: steamToken } = await chrome.storage.local.get(StorageKey.STEAM_TOKEN);
    if (!opts.force) {
      const { [StorageKey.INVENTORY_LAST_OK]: last } = await chrome.storage.local.get(StorageKey.INVENTORY_LAST_OK);
      if (last && last.steamID === steamToken?.steamID && Date.now() - last.at < MIN_PUSH_GAP_MS) {
        return { ok: true, skipped: true };
      }
    }
    const { [StorageKey.ZIPIT_AUTH_TOKEN]: authToken } = await chrome.storage.local.get(StorageKey.ZIPIT_AUTH_TOKEN);
    if (!authToken) throw new Error("No Zipit auth token - the site hasn't pinged the extension yet.");
    const inventory = await fetchAllSteamInventory(steamToken?.steamID);
    const steamID = steamToken?.steamID ?? (await getSteamAuth()).steamID;

    const res = await fetch(`${apiUrl(env)}${INVENTORY_PUSH_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ steamid: steamID, ...inventory }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`Inventory push failed (HTTP ${res.status})`);

    const result = { ok: true, fetched: inventory.fetched_count };
    await chrome.storage.local.set({ [StorageKey.INVENTORY_LAST_OK]: { at: Date.now(), steamID } });
    await chrome.storage.local.set({
      [StorageKey.INVENTORY_PUSH_DEBUG]: {
        at: new Date().toISOString(), ok: true, env, complete: inventory.complete,
        fetched: inventory.fetched_count, missing: inventory.missing_count, response: body?.status ?? null,
      },
    });
    return result;
  } catch (error) {
    const msg = String((error as Error)?.message || error);
    console.error("Error pushing inventory:", error);
    await chrome.storage.local.set({ [StorageKey.INVENTORY_PUSH_DEBUG]: { at: new Date().toISOString(), ok: false, error: msg } });
    return { ok: false, error: msg };
  }
}
