import { getSteamAuth } from "../services/steam";
import { getTradeHistory, getTradeOffers } from "../services/steam_trades";
import { hasZipitToken, zipitFetch } from "../services/zipit_api";
import { StorageKey } from "../storage/keys";
import type { ZipitTrade } from "../types/zipit_trade";
import { pingTradeHistory } from "./trade_history";
import { pingOfferStates } from "./offer_state";
import { reportTradeError } from "./error_report";
import { ext } from "../ext";

export const TRADE_PING_ALARM = "zipitTradePingAlarm";
const TRADE_PING_PERIOD_MINUTES = 1;
const MIN_GAP_MS = 3 * 60 * 1000; // service-worker wake-ups don't ping more often than this

export async function registerTradeAlarmIfEnabled() {
  const s = await ext.storage.local.get(StorageKey.TRACKING_ENABLED);
  if (s[StorageKey.TRACKING_ENABLED]) chrome.alarms.create(TRADE_PING_ALARM, { periodInMinutes: TRADE_PING_PERIOD_MINUTES });
}

// Wake-up check: some people open the device briefly to send an offer, so don't rely on the alarm only.
export async function pingTradeStatusIfStale() {
  const s = await ext.storage.local.get([StorageKey.TRACKING_ENABLED, StorageKey.LAST_TRADE_PING]);
  if (!s[StorageKey.TRACKING_ENABLED]) return;
  const last = s[StorageKey.LAST_TRADE_PING] as number | undefined;
  if (!last || last < Date.now() - MIN_GAP_MS) await pingTradeStatus();
}

export async function pingTradeStatus(): Promise<{ ok: boolean; error?: string }> {
  if (!(await hasZipitToken())) return { ok: false, error: "Logged out of Zipit" };
  let pending: ZipitTrade[] = [];
  try {
    await ext.storage.local.set({ [StorageKey.LAST_TRADE_PING]: Date.now() });
    const res = await zipitFetch<{ trades: ZipitTrade[] }>("/extension/trades/pending");
    pending = res.trades ?? [];
    if (pending.length === 0) return { ok: true }; // not actively trading, nothing to verify

    const auth = await getSteamAuth({ useCache: true });
    const [history, offers] = await Promise.all([getTradeHistory(auth), getTradeOffers(auth)]);
    const h = await pingTradeHistory(history, pending, auth.steamID);
    const o = await pingOfferStates(offers, pending, auth.steamID);
    await ext.storage.local.set({
      [StorageKey.TRADE_PING_DEBUG]: { at: new Date().toISOString(), ok: true, pending: pending.length, history: h, offers: o },
    });
    return { ok: true };
  } catch (e) {
    const error = String((e as Error)?.message || e);
    console.error("Trade ping failed:", e);
    await ext.storage.local.set({ [StorageKey.TRADE_PING_DEBUG]: { at: new Date().toISOString(), ok: false, error } });
    await Promise.all(pending.map((t) => reportTradeError(t.trade_id, error)));
    return { ok: false, error };
  }
}
