// Messages from the extension's own content scripts (Steam pages) and popup. Site messages are in background.ts.
import { zipitFetch } from "../services/zipit_api";
import { disableTracking, enableTrackingFromClick, isTrackingEnabled } from "../services/tracking";
import { hasSteamPermission } from "../services/steam_permission";
import { getListings, getQuote, listItem } from "./handlers/list_item";
import { fetchProfile } from "./handlers/fetch_profile";
import type { ListItemRequest } from "../types/listing";
import type { ZipitTrade } from "../types/zipit_trade";

const fromSteamPage = (s: chrome.runtime.MessageSender) =>
  s.id === chrome.runtime.id && !!s.url?.startsWith("https://steamcommunity.com/");
const fromExtensionPage = (s: chrome.runtime.MessageSender) =>
  s.id === chrome.runtime.id && !!s.url?.startsWith(chrome.runtime.getURL(""));

export function registerInternalMessages() {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const reply = (p: Promise<unknown>) => {
      p.then(sendResponse).catch((e) => sendResponse({ ok: false, error: String(e?.message || e) }));
      return true;
    };
    const deny = () => {
      sendResponse({ ok: false, error: "Untrusted sender" });
      return false;
    };

    switch (message?.type) {
      // Steam page banner or popup toggle
      case "ZIPIT_ENABLE_TRACKING":
        return fromSteamPage(sender) || fromExtensionPage(sender) ? reply(enableTrackingFromClick()) : deny();
      case "ZIPIT_DISABLE_TRACKING":
        return fromExtensionPage(sender) ? reply(disableTracking().then(() => ({ ok: true }))) : deny();
      case "ZIPIT_GET_TRACKING":
        return fromSteamPage(sender) || fromExtensionPage(sender)
          ? reply(
              Promise.all([isTrackingEnabled(), hasSteamPermission()]).then(([enabled, permitted]) => ({ ok: true, enabled, permitted }))
            )
          : deny();

      // Trade offer page auto-fill
      case "ZIPIT_GET_PENDING_TRADES":
        return fromSteamPage(sender)
          ? reply(
              zipitFetch<{ trades: ZipitTrade[] }>("/extension/trades/pending").then((r) => ({ ok: true, trades: r.trades ?? [] }))
            )
          : deny();

      // Inventory page: list on Zipit
      case "ZIPIT_GET_LISTINGS":
        return fromSteamPage(sender) ? reply(getListings()) : deny();
      case "ZIPIT_GET_QUOTE":
        return fromSteamPage(sender) ? reply(getQuote(String(message.asset_id))) : deny();
      case "ZIPIT_LIST_ITEM":
        return fromSteamPage(sender) ? reply(listItem(message.request as ListItemRequest)) : deny();

      // Profile page reputation badge
      case "ZIPIT_GET_PROFILE":
        return fromSteamPage(sender) ? reply(fetchProfile(String(message.steamID))) : deny();
    }
    return false;
  });
}
