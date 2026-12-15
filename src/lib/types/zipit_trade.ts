// A Zipit trade the user is part of, as returned by GET /extension/trades/pending.
export interface ZipitTrade {
  trade_id: string;
  state: string; // backend state, e.g. "pending" | "verified" | "failed" | "cancelled"
  role: "seller" | "buyer";
  asset_id: string; // CS2 asset the trade is about
  steam_offer_id?: string; // set once the seller has sent the Steam offer
  seller_steam_id: string;
  buyer_steam_id: string;
  created_at: string;
}

export interface TradeHistoryEntry {
  steam_trade_id: string;
  steamid_other: string;
  time_init: number;
  time_settlement?: number; // when a status-3 (completed) trade actually settled - set only then
  status: number; // TradeStatus
  received_assets: { asset_id: string; new_asset_id?: string; class_id: string }[];
  given_assets: { asset_id: string; new_asset_id?: string; class_id: string }[];
}

export interface OfferStatusEntry {
  offer_id: string;
  state: number; // TradeOfferState
  steam_trade_id?: string;
  time_updated: number;
  escrow_end_date: number;
  items_to_give: string[]; // asset ids
  items_to_receive: string[];
}
