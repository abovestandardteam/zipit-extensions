import { StorageKey } from "../../storage/keys";
import { zipitPost } from "../../services/zipit_api";
import { ext } from "../../ext";

// Cancels a Steam offer the user sent (same request Steam's own "Cancel" button makes), then tells the backend.
export async function cancelTradeOffer(offerID: string, tradeID?: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const stored = await ext.storage.local.get(StorageKey.STEAM_SESSION_ID);
    const sessionid = stored[StorageKey.STEAM_SESSION_ID];
    if (!sessionid) throw new Error("No Steam session, open steamcommunity.com and log in.");
    const resp = await fetch(`https://steamcommunity.com/tradeoffer/${encodeURIComponent(offerID)}/cancel`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" },
      body: new URLSearchParams({ sessionid }).toString(),
    });
    if (!resp.ok) throw new Error(`Steam cancel failed (HTTP ${resp.status})`);
    if (tradeID) await zipitPost(`/extension/trades/${encodeURIComponent(tradeID)}/cancel-ping`, { offer_id: offerID });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message || e) };
  }
}
