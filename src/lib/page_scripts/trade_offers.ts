// Content script for steamcommunity.com/*/tradeoffers: injects the tracking banner until tracking is set up.
import { sendMessage } from "../components/common_dom";
import { BANNER_ID, createBanner } from "../components/trade_offers/tracking_banner";

async function inject() {
  const state = await sendMessage<{ ok: boolean; enabled?: boolean; permitted?: boolean }>({ type: "ZIPIT_GET_TRACKING" });
  if (!state?.ok || (state.enabled && state.permitted)) return;
  if (document.getElementById(BANNER_ID)) return;
  // Prefer the left content column so the banner matches the offers' width (not the full-width page wrapper).
  const column = document.querySelector(".profile_leftcol");
  const anchor = column ?? document.querySelector(".tradeoffer, #tradeoffer_items_container, .maincontent");
  if (!anchor) return;
  const banner = createBanner();
  if (column) column.prepend(banner);
  else anchor.parentElement?.insertBefore(banner, anchor);
}

inject();
