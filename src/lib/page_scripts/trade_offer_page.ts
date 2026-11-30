// Runs in the Steam page context (injected by trade_offer.ts). Uses Steam's own globals to pick the item.
declare const UserYou: any;
declare const ShowItemInventory: any;
declare const MoveItemToTrade: any;
declare const $J: any;

const APP_CS2 = 730;
const CTX_MAIN = 2;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function findElement(assetId: string) {
  for (let i = 0; i < 40; i++) {
    const element = UserYou?.findAsset?.(APP_CS2, CTX_MAIN, assetId)?.element;
    if (element) return element;
    await sleep(500);
  }
  return null;
}

async function autoFill(trades: { trade_id: string; asset_id: string }[]) {
  const failed: string[] = [];
  try {
    ShowItemInventory(APP_CS2, CTX_MAIN);
    $J("#inventory_select_your_inventory").click();
  } catch (e) {
    console.error(e);
  }

  for (const t of trades) {
    const element = await findElement(t.asset_id);
    if (!element) {
      failed.push(t.asset_id);
      continue;
    }
    MoveItemToTrade(element);
  }

  const note = document.getElementById("trade_offer_note") as HTMLTextAreaElement | null;
  if (note && trades.length > 0 && failed.length === 0) {
    note.value = `Zipit Trade ${trades.map((t) => "#" + t.trade_id).join(", ")}\n\nThanks for using Zipit!`;
  }

  // Only the agreed item(s) should be sendable.
  const inventories = document.getElementById("inventories");
  if (inventories) {
    inventories.style.opacity = "0.5";
    inventories.style.pointerEvents = "none";
  }
  window.postMessage({ zipit: "AUTOFILL_RESULT", failed }, location.origin);
}

window.addEventListener("message", (e) => {
  if (e.source !== window || e.data?.zipit !== "AUTOFILL") return;
  autoFill(e.data.trades ?? []);
});
window.postMessage({ zipit: "PAGE_READY" }, location.origin);
