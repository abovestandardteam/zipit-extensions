// Content script for steamcommunity.com/*/tradeoffers: injects the tracking banner.
import { BANNER_ID, createBanner } from "../components/trade_offers/tracking_banner";
import { StorageKey } from "../storage/keys";
import { ext } from "../ext";

async function inject() {
  if (document.getElementById(BANNER_ID)) return;
  // Prefer the left content column so the banner matches the offers' width (not the full-width page wrapper).
  const column = document.querySelector(".profile_leftcol");
  const anchor = column ?? document.querySelector(".tradeoffer, #tradeoffer_items_container, .maincontent");
  if (!anchor) return;
  const stored = await ext.storage.local.get(StorageKey.TRACKING_ENABLED);
  const banner = createBanner(!!stored[StorageKey.TRACKING_ENABLED]);
  if (column) column.prepend(banner);
  else anchor.parentElement?.insertBefore(banner, anchor);
}

inject();
