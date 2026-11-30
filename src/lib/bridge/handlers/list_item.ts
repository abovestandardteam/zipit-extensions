import { zipitPost } from "../../services/zipit_api";
import { getSteamAuth } from "../../services/steam";

export interface ListItemRequest {
  asset_id: string;
  context_id: number;
  price_cents: number; // USD cents
}

// Lists an inventory item on Zipit. Backend: POST /extension/listings (see BACKEND_API.md 5.9).
export async function listItem(req: ListItemRequest): Promise<{ ok: boolean; url?: string; error?: string }> {
  try {
    if (!/^\d+$/.test(req.asset_id)) throw new Error("Invalid asset id");
    if (!Number.isInteger(req.price_cents) || req.price_cents < 1) throw new Error("Invalid price");
    const auth = await getSteamAuth();
    const res = await zipitPost<{ status: string; url?: string; error?: string }>("/extension/listings", {
      steamid: auth.steamID,
      asset_id: req.asset_id,
      context_id: req.context_id,
      price_cents: req.price_cents,
      currency: "USD",
    });
    if (res.status !== "success") throw new Error(res.error ?? "Listing was rejected");
    return { ok: true, url: res.url };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message || e) };
  }
}
