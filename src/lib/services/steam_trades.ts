import type { SteamAuth } from "./steam";
import { assertSteamNotBlocked, recordSteamResponse, steamHttpError } from "./steam_guard";
import { AppId } from "../types/steam_constants";
import type { OfferStatusEntry, TradeHistoryEntry } from "../types/zipit_trade";

async function steamApi(path: string, params: Record<string, string>) {
  await assertSteamNotBlocked();
  const resp = await fetch(`https://api.steampowered.com/IEconService/${path}/v1/?${new URLSearchParams(params)}`);
  await recordSteamResponse(resp);
  if (!resp.ok) throw steamHttpError(`Steam ${path}`, resp.status);
  const body = await resp.json().catch(() => null);
  if (!body?.response) throw new Error(`Invalid response from Steam ${path}`);
  return body.response;
}

const cs2 = (a: any) => a.appid === AppId.CSGO;

export async function getTradeHistory(auth: SteamAuth, maxTrades = 50): Promise<TradeHistoryEntry[]> {
  const r = await steamApi("GetTradeHistory", {
    access_token: auth.token,
    max_trades: String(maxTrades),
    include_failed: "true",
    get_descriptions: "false",
  });
  const map = (a: any) => ({ asset_id: String(a.assetid), new_asset_id: a.new_assetid ? String(a.new_assetid) : undefined, class_id: String(a.classid) });
  return (r.trades ?? []).map((t: any) => ({
    steam_trade_id: String(t.tradeid),
    steamid_other: String(t.steamid_other),
    time_init: t.time_init,
    time_settlement: t.time_settlement ?? undefined,
    status: t.status,
    received_assets: (t.assets_received ?? []).filter(cs2).map(map),
    given_assets: (t.assets_given ?? []).filter(cs2).map(map),
  }));
}

// Offers the user sent and received, both active and recent history (last 7 days).
export async function getTradeOffers(auth: SteamAuth): Promise<OfferStatusEntry[]> {
  const r = await steamApi("GetTradeOffers", {
    access_token: auth.token,
    get_sent_offers: "true",
    get_received_offers: "true",
    get_descriptions: "false",
    active_only: "false",
    historical_only: "false",
    time_historical_cutoff: String(Math.floor(Date.now() / 1000) - 7 * 24 * 3600),
  });
  const ids = (items: any[] = []) => items.filter(cs2).map((i) => String(i.assetid));
  return [...(r.trade_offers_sent ?? []), ...(r.trade_offers_received ?? [])].map((o: any) => ({
    offer_id: String(o.tradeofferid),
    state: o.trade_offer_state,
    steam_trade_id: o.tradeid ? String(o.tradeid) : undefined,
    time_updated: o.time_updated,
    escrow_end_date: o.escrow_end_date ?? 0,
    items_to_give: ids(o.items_to_give),
    items_to_receive: ids(o.items_to_receive),
  }));
}
