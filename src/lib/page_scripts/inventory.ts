// Content script for the Steam inventory page: "Sell on Zipit" button (or "On Zipit: €X") in the item's panel.
import { ZIPIT_BUTTON, el, sendMessage, zipitLogo } from "../components/common_dom";
import { openListItemModal } from "../components/inventory/list_item_modal";
import type { Listing, MyListings, Result, SelectedItem } from "../types/listing";
import { buttonState, formatEur } from "../utils/listing_price";

const ROW_CLASS = "zipit-listing";
const RELOAD_AFTER_MS = 30_000;

let item: SelectedItem | null = null;
let mine: MyListings = { listings: [], shop_id: null };
let siteUrl = "";
let loadedAt = 0;
let shownRow: HTMLElement | null = null;

function injectPageScript() {
  const s = document.createElement("script");
  s.src = chrome.runtime.getURL("inventory-page.js");
  s.onload = () => s.remove();
  (document.head || document.documentElement).appendChild(s);
}

async function loadListings() {
  if (Date.now() - loadedAt < RELOAD_AFTER_MS) return;
  loadedAt = Date.now();
  const res = await sendMessage<Result<MyListings>>({ type: "ZIPIT_GET_LISTINGS" });
  if (!res?.ok) {
    // Not connected to Zipit (any more): the popup explains it when the user clicks.
    if (res?.code === "NOT_CONNECTED" && mine.listings.length) {
      mine = { listings: [], shop_id: null };
      render();
    }
    return;
  }
  mine = { listings: res.listings, shop_id: res.shop_id };
  siteUrl = res.siteUrl;
  render();
}

function onListed(listing: Listing, site: string) {
  mine.listings = mine.listings.filter((l) => l.asset_id !== listing.asset_id).concat(listing);
  siteUrl = site;
  render();
}

function buildRow(key: string, state: "list" | Listing): HTMLElement {
  const content =
    state === "list"
      ? el("button", { type: "button", style: ZIPIT_BUTTON }, zipitLogo(16), "Sell on Zipit")
      : el(
          "a",
          { href: `${siteUrl}/market/${encodeURIComponent(state.listing_id)}`, target: "_blank", rel: "noopener", style: ZIPIT_BUTTON + "background:#1f7a3d;" },
          zipitLogo(16),
          el("span", {}, state.type === "auction" ? "Zipit auction: " : "On Zipit: ", el("b", {}, formatEur(state.price_cents)))
        );
  if (state === "list") {
    content.onclick = () => item && openListItemModal(item, mine.shop_id, onListed);
  }
  const row = el("div", { className: ROW_CLASS, style: "margin:10px 0;" }, content);
  row.dataset.key = key;
  return row;
}

function render() {
  const state = buttonState(item, mine.listings);
  const panel = item && document.getElementById(item.panelId);
  document.querySelectorAll<HTMLElement>(`.${ROW_CLASS}`).forEach((row) => {
    // A row we did not make is a dead copy: another extension rewrote the panel's HTML.
    if (state === "hidden" || !panel?.contains(row) || row !== shownRow) row.remove();
  });
  if (state === "hidden" || !panel) return;

  // Below the "Counter-Strike 2 / rarity" block when Steam has drawn it, else at the end of the panel.
  const gameIcon = panel.querySelector('a[href^="https://store.steampowered.com/app/730"] > img');
  const block = gameIcon?.parentElement?.parentElement;
  const parent = block?.parentElement ?? panel;
  const key = state === "list" ? "list" : `${siteUrl}|${state.listing_id}|${state.price_cents}|${state.type}`;
  // Only the parent is compared: other extensions also insert right below the block.
  if (shownRow?.dataset.key === key && shownRow.parentElement === parent) return;
  shownRow?.remove();
  const row = (shownRow = buildRow(key, state));
  if (block) block.after(row);
  else panel.append(row);
}

window.addEventListener("message", (e) => {
  if (e.source !== window || e.data?.zipit !== "SELECTED_ITEM") return;
  item = e.data.item;
  render();
  if (item?.isOwner && !loadedAt) loadListings();
});
// Back from Zipit: something may have been sold or removed there.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && item?.isOwner) loadListings();
});
// Steam draws the panel after the selection changed, and may redraw it.
new MutationObserver(render).observe(document.body, { childList: true, subtree: true });
injectPageScript();
