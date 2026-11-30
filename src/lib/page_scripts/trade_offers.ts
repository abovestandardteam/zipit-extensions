// Content script for steamcommunity.com/*/tradeoffers: injects the tracking banner.
import { BANNER_ID, createBanner } from "../components/trade_offers/tracking_banner";
import { StorageKey } from "../storage/keys";

async function inject() {
  if (document.getElementById(BANNER_ID)) return;
  const anchor = document.querySelector(".tradeoffer, .profile_leftcol, #tradeoffer_items_container, .maincontent");
  if (!anchor?.parentElement) return;
  const stored = await chrome.storage.local.get(StorageKey.TRACKING_ENABLED);
  anchor.parentElement.insertBefore(createBanner(!!stored[StorageKey.TRACKING_ENABLED]), anchor);
}

inject();
