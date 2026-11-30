// Content script for the Steam inventory page: adds a "List on Zipit" button to the selected item's panel.
import { GREEN_BUTTON, el } from "../components/common_dom";
import { openListItemModal } from "../components/inventory/list_item_modal";

const BUTTON_CLASS = "zipit-list-btn";
const APP_CS2 = "730";

// Steam marks the selected item with class "activeInfo"; element ids look like "730_<context>_<assetid>".
function selectedItem(): { assetId: string; contextId: number; name: string } | null {
  const node = document.querySelector<HTMLElement>(".itemHolder .item.activeInfo");
  const m = node?.id.match(/^(\d+)_(\d+)_(\d+)$/);
  if (!m || m[1] !== APP_CS2) return null;
  const panel = document.querySelector<HTMLElement>(".inventory_iteminfo:not([style*='display: none'])");
  const name = panel?.querySelector(".hover_item_name")?.textContent?.trim() ?? "";
  return { assetId: m[3], contextId: Number(m[2]), name };
}

function ensureButton() {
  const item = selectedItem();
  const panel = document.querySelector<HTMLElement>(".inventory_iteminfo:not([style*='display: none'])");
  if (!item || !panel) return;
  const actions = panel.querySelector<HTMLElement>("[id$='_item_actions']") ?? panel;
  const existing = actions.querySelector<HTMLButtonElement>(`.${BUTTON_CLASS}`);
  if (existing) {
    existing.dataset.assetId = item.assetId;
    return;
  }
  const btn = el("button", { className: BUTTON_CLASS, textContent: "List on Zipit", style: GREEN_BUTTON + "margin:6px 0;" });
  btn.dataset.assetId = item.assetId;
  btn.onclick = () => {
    const current = selectedItem();
    if (current) openListItemModal(current.assetId, current.contextId, current.name);
  };
  actions.appendChild(btn);
}

new MutationObserver(ensureButton).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style"] });
ensureButton();
