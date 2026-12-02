import { getSteamAuth } from "../services/steam";
import { getTradeHistory, getTradeOffers } from "../services/steam_trades";
import { zipitFetch } from "../services/zipit_api";
import { StorageKey } from "../storage/keys";
import type { ZipitTrade } from "../types/zipit_trade";
import { pingTradeHistory } from "./trade_history";
import { pingOfferStates, relevantOffers } from "./offer_state";
import { pushInventory } from "../services/inventory_push";
import { TradeOfferState } from "../types/steam_constants";
import { reportTradeError } from "./error_report";

export const TRADE_PING_ALARM = "zipitTradePingAlarm";
const TRADE_PING_PERIOD_MINUTES = 1;
const MIN_GAP_MS = 3 * 60 * 1000; // service-worker wake-ups don't ping more often than this

export async function registerTradeAlarmIfEnabled() {
  const s = await chrome.storage.local.get(StorageKey.TRACKING_ENABLED);
  if (s[StorageKey.TRACKING_ENABLED]) chrome.alarms.create(TRADE_PING_ALARM, { periodInMinutes: TRADE_PING_PERIOD_MINUTES });
}

// Wake-up check: some people open the device briefly to send an offer, so don't rely on the alarm only.
export async function pingTradeStatusIfStale() {
  const s = await chrome.storage.local.get([StorageKey.TRACKING_ENABLED, StorageKey.LAST_TRADE_PING]);
  if (!s[StorageKey.TRACKING_ENABLED]) return;
  const last = s[StorageKey.LAST_TRADE_PING] as number | undefined;
  if (!last || last < Date.now() - MIN_GAP_MS) await pingTradeStatus();
}

export async function pingTradeStatus(): Promise<{ ok: boolean; error?: string }> {
  let pending: ZipitTrade[] = [];
  try {
    await chrome.storage.local.set({ [StorageKey.LAST_TRADE_PING]: Date.now() });
    const res = await zipitFetch<{ trades: ZipitTrade[] }>("/extension/trades/pending");
    pending = res.trades ?? [];
    if (pending.length === 0) return { ok: true }; // not actively trading, nothing to verify

    const auth = await getSteamAuth({ useCache: true });
    const [history, offers] = await Promise.all([getTradeHistory(auth), getTradeOffers(auth)]);
    const h = await pingTradeHistory(history, pending, auth.steamID);
    const o = await pingOfferStates(offers, pending, auth.steamID);
    await pushInventoryAfterAcceptedOffers(relevantOffers(offers, pending));
    await chrome.storage.local.set({
      [StorageKey.TRADE_PING_DEBUG]: { at: new Date().toISOString(), ok: true, pending: pending.length, history: h, offers: o },
    });
    return { ok: true };
  } catch (e) {
    const error = String((e as Error)?.message || e);
    console.error("Trade ping failed:", e);
    await chrome.storage.local.set({ [StorageKey.TRADE_PING_DEBUG]: { at: new Date().toISOString(), ok: false, error } });
    await Promise.all(pending.map((t) => reportTradeError(t.trade_id, error)));
    return { ok: false, error };
  }
}

// The inventory changed only when a tracked offer was accepted, so push it then - once per offer - instead of on a timer.
async function pushInventoryAfterAcceptedOffers(offers: { offer_id: string; state: number }[]) {
  const accepted = offers.filter((o) => o.state === TradeOfferState.Accepted).map((o) => o.offer_id);
  if (accepted.length === 0) return;
  const { [StorageKey.INVENTORY_PUSHED_OFFERS]: done = [] } = await chrome.storage.local.get(StorageKey.INVENTORY_PUSHED_OFFERS);
  const fresh = accepted.filter((id) => !(done as string[]).includes(id));
  if (fresh.length === 0) return;
  const res = await pushInventory();
  if (res.ok) {
    await chrome.storage.local.set({ [StorageKey.INVENTORY_PUSHED_OFFERS]: [...(done as string[]), ...fresh].slice(-50) });
  }
}
