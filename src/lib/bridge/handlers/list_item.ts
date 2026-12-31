// "List on Zipit" from the Steam inventory page. Backend: /extension/listings (see BACKEND_API.md 5.9).
import { getActiveEnv, siteUrl } from "../../../environment";
import { pushInventory } from "../../services/inventory_push";
import { getSteamAuth } from "../../services/steam";
import { ZipitApiError, zipitFetch, zipitPost } from "../../services/zipit_api";
import { logoutIfLoginIsGone } from "./logout";
import type { ListItemRequest, Listing, MyListings, Quote, Result } from "../../types/listing";

async function run<T extends object>(work: () => Promise<T>): Promise<Result<T>> {
  const site = siteUrl(await getActiveEnv());
  try {
    await logoutIfLoginIsGone();
    return { ok: true, siteUrl: site, ...(await work()) };
  } catch (e) {
    const code = e instanceof ZipitApiError ? e.code : undefined;
    return { ok: false, siteUrl: site, code, error: String((e as Error)?.message || e) };
  }
}

export const getListings = () => run(() => zipitFetch<MyListings>("/extension/listings"));

export const getQuote = (assetId: string) =>
  run(async () => {
    const path = `/extension/listings/quote?asset_id=${encodeURIComponent(assetId)}`;
    try {
      return await zipitFetch<Quote>(path);
    } catch (e) {
      if (!(e instanceof ZipitApiError) || e.code !== "ITEM_NOT_FOUND") throw e;
      // New item Zipit has not seen yet: send the current inventory once, then ask again.
      const pushed = await pushInventory(undefined, undefined, { force: true });
      if (!pushed.ok) throw new Error(pushed.error ?? "Could not sync your inventory with Zipit.");
      return await zipitFetch<Quote>(path);
    }
  });

export const listItem = (req: ListItemRequest) =>
  run(async () => {
    const { steamID } = await getSteamAuth();
    // Named fields only: the message comes from a content script.
    const { listing } = await zipitPost<{ listing: Listing }>("/extension/listings", {
      steamid: steamID,
      asset_id: req.asset_id,
      type: req.type,
      price_cents: req.price_cents,
      private: req.private,
      auction_type: req.auction_type,
      duration_days: req.duration_days,
    });
    return { listing };
  });
