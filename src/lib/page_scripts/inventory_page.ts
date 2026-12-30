// Runs in the Steam inventory page context (injected by inventory.ts): only there can Steam's own
// variables be read. Reports the selected CS2 item to the content script whenever it changes.
import type { SelectedItem } from "../types/listing";

const APP_CS2 = 730;
const CTX_MAIN = "2"; // 16 = trade protected, cannot be sold

function selected(): SelectedItem | null {
  const w = window as any;
  const inventory = w.g_ActiveInventory;
  const item = inventory?.selectedItem;
  if (!item?.description || Number(item.appid) !== APP_CS2) return null;
  // The panel that is fading out is position:absolute.
  const panelId = ["iteminfo0", "iteminfo1"].filter((id) => {
    const panel = document.getElementById(id);
    return panel && panel.style.display !== "none" && panel.style.position !== "absolute";
  })[0];
  if (!panelId) return null;
  return {
    assetId: String(item.assetid),
    name: String(item.description.market_hash_name ?? item.description.name ?? ""),
    isOwner: !!w.g_steamID && inventory.m_owner?.strSteamId === w.g_steamID,
    tradable: Number(item.description.tradable) === 1 && String(item.contextid) === CTX_MAIN,
    panelId,
  };
}

let last = "";
function report(force = false) {
  const item = selected();
  const key = JSON.stringify(item);
  if (!force && key === last) return;
  last = key;
  window.postMessage({ zipit: "SELECTED_ITEM", item }, location.origin);
}

setInterval(report, 250);
report(true);
