import { zipitPost } from "../services/zipit_api";
import type { OfferStatusEntry, ZipitTrade } from "../types/zipit_trade";

// Reports the Steam state (accepted, cancelled, declined, in escrow, ...) of offers tied to pending Zipit trades.
export function relevantOffers(offers: OfferStatusEntry[], pending: ZipitTrade[]): OfferStatusEntry[] {
  const wantedAssets = new Set(pending.map((t) => t.asset_id));
  const wantedOffers = new Set(pending.map((t) => t.steam_offer_id).filter(Boolean) as string[]);
  return offers.filter(
    (o) => wantedOffers.has(o.offer_id) || [...o.items_to_give, ...o.items_to_receive].some((id) => wantedAssets.has(id))
  );
}

export async function pingOfferStates(offers: OfferStatusEntry[], pending: ZipitTrade[], steamID: string) {
  const relevant = relevantOffers(offers, pending);
  if (relevant.length === 0) return 0;
  await zipitPost("/extension/trade-offer-status", { steamid: steamID, offers: relevant });
  return relevant.length;
}
