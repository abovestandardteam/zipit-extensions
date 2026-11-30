import { zipitPost } from "../services/zipit_api";
import type { TradeHistoryEntry, ZipitTrade } from "../types/zipit_trade";

// Sends only the Steam trades that involve a pending Zipit trade's asset (privacy: nothing else leaves the device).
export async function pingTradeHistory(history: TradeHistoryEntry[], pending: ZipitTrade[], steamID: string) {
  const wanted = new Set(pending.map((t) => t.asset_id));
  const relevant = history.filter((h) =>
    [...h.received_assets, ...h.given_assets].some((a) => wanted.has(a.asset_id) || (a.new_asset_id && wanted.has(a.new_asset_id)))
  );
  if (relevant.length === 0) return 0;
  await zipitPost("/extension/trade-history", { steamid: steamID, history: relevant });
  return relevant.length;
}
