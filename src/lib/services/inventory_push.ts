import { ZipitEnv, apiUrl, getActiveEnv } from "../../environment";
import { fetchAllSteamInventory, getSteamAuth } from "./steam";
import { getTradeHistory } from "./steam_trades";
import { StorageKey } from "../storage/keys";

// Pushes the user's full CS2 inventory (contexts 2 + 16) to the Zipit backend.
// Endpoint contract (backend to implement): POST {api}/extension/inventory, JSON body =
//   { steamid, complete, total_inventory_count, fetched_count, missing_count, pages, contexts,
//     assets, descriptions, asset_properties, trade_history }
// The Steam token is NOT part of this payload.
const INVENTORY_PUSH_PATH = "/extension/inventory";

const MAX_UNCHANGED_AGE_MS = 6 * 60 * 60 * 1000; // re-send an unchanged inventory at least this often

// Cheap fingerprint of "which items are in which context" (FNV-1a over the sorted keys).
function inventorySignature(inv: { complete: boolean; assets: { contextid: string; assetid: string }[] }): string {
  const keys = inv.assets.map((a) => `${a.contextid}_${a.assetid}`).sort();
  let h = 0x811c9dc5;
  for (const ch of keys.join(",")) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
  return `${inv.complete ? "c" : "i"}:${keys.length}:${h.toString(16)}`;
}

// onlyIfChanged (used by the 2-minute poll): still reads Steam, but skips the backend upload when nothing changed.
// useCache: reuse the Steam token for a few minutes instead of loading steamcommunity.com on every poll.
export async function pushInventory(
  env?: ZipitEnv,
  opts: { onlyIfChanged?: boolean; useCache?: boolean } = {}
): Promise<{ ok: boolean; error?: string; fetched?: number; skipped?: boolean }> {
  try {
    env = env ?? (await getActiveEnv());
    const { [StorageKey.STEAM_TOKEN]: steamToken } = await chrome.storage.local.get(StorageKey.STEAM_TOKEN);
    const { [StorageKey.ZIPIT_AUTH_TOKEN]: authToken } = await chrome.storage.local.get(StorageKey.ZIPIT_AUTH_TOKEN);
    if (!authToken) throw new Error("No Zipit auth token - the site hasn't pinged the extension yet.");
    const inventory = await fetchAllSteamInventory(steamToken?.steamID, { useCache: opts.useCache });
    const sig = inventorySignature(inventory);
    if (opts.onlyIfChanged) {
      const { [StorageKey.INVENTORY_LAST_SIG]: last } = await chrome.storage.local.get(StorageKey.INVENTORY_LAST_SIG);
      if (last?.sig === sig && Date.now() - last.at < MAX_UNCHANGED_AGE_MS) return { ok: true, skipped: true, fetched: inventory.fetched_count };
    }
    const steamID = steamToken?.steamID ?? (await getSteamAuth()).steamID;

    // So the backend can set a newly-protected item's trade_protected_until from
    // when its trade actually settled on Steam, instead of guessing now()+7days -
    // best-effort: a failure here must not block the inventory push itself.
    let tradeHistory: { class_id: string; time_settlement: number; status: number }[] = [];
    try {
      const auth = await getSteamAuth({ useCache: true });
      const history = await getTradeHistory(auth);
      tradeHistory = history.flatMap((t) =>
        t.time_settlement
          ? t.received_assets.map((a) => ({ class_id: a.class_id, time_settlement: t.time_settlement as number, status: t.status }))
          : []
      );
    } catch (error) {
      console.error("Trade history fetch for inventory push failed (non-fatal):", error);
    }

    const res = await fetch(`${apiUrl(env)}${INVENTORY_PUSH_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ steamid: steamID, ...inventory, trade_history: tradeHistory }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`Inventory push failed (HTTP ${res.status})`);

    const result = { ok: true, fetched: inventory.fetched_count };
    await chrome.storage.local.set({ [StorageKey.INVENTORY_LAST_SIG]: { sig, at: Date.now() } });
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
