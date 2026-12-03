import { ZipitEnv, apiUrl, getActiveEnv } from "../../environment";
import { getInventory } from "./inventory_cache";
import { StorageKey } from "../storage/keys";
import { ext } from "../ext";

// Pushes the user's full CS2 inventory (contexts 2 + 16) to the Zipit backend.
// Endpoint contract (backend to implement): POST {api}/extension/inventory, JSON body =
//   { steamid, complete, total_inventory_count, fetched_count, missing_count, pages, contexts,
//     assets, descriptions, asset_properties }
// The Steam token is NOT part of this payload.
const INVENTORY_PUSH_PATH = "/extension/inventory";

export async function pushInventory(
  env?: ZipitEnv,
  expectedSteamID?: string,
  opts: { force?: boolean } = {}
): Promise<{ ok: boolean; error?: string; fetched?: number; fromCache?: boolean; fetchedAt?: number }> {
  try {
    env = env ?? (await getActiveEnv());
    const { [StorageKey.ZIPIT_AUTH_TOKEN]: authToken } = await ext.storage.local.get(StorageKey.ZIPIT_AUTH_TOKEN);
    if (!authToken) throw new Error("No Zipit auth token - the site hasn't pinged the extension yet.");
    // Compare against the Zipit user's SteamID when the caller has it; the payload is labelled with the
    // account the data was actually read from (never a possibly stale stored ID).
    // Uses the cached inventory when fresh (no Steam call); force=true refreshes it from Steam first.
    const { data: inventory, fromCache, fetchedAt } = await getInventory({ force: opts.force, expectedSteamID });
    const steamID = inventory.steamid;

    const res = await fetch(`${apiUrl(env)}${INVENTORY_PUSH_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ ...inventory, steamid: steamID }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`Inventory push failed (HTTP ${res.status})`);

    const result = { ok: true, fetched: inventory.fetched_count, fromCache, fetchedAt };
    await ext.storage.local.set({
      [StorageKey.INVENTORY_PUSH_DEBUG]: {
        at: new Date().toISOString(), ok: true, env, fromCache, inventoryAt: new Date(fetchedAt).toISOString(), complete: inventory.complete,
        fetched: inventory.fetched_count, missing: inventory.missing_count, response: body?.status ?? null,
      },
    });
    return result;
  } catch (error) {
    const msg = String((error as Error)?.message || error);
    console.error("Error pushing inventory:", error);
    await ext.storage.local.set({ [StorageKey.INVENTORY_PUSH_DEBUG]: { at: new Date().toISOString(), ok: false, error: msg } });
    return { ok: false, error: msg };
  }
}
