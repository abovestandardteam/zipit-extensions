// Content script for steamcommunity.com/tradeoffer/new/*: auto-fills the item of a pending Zipit trade
// (like CSFloat's auto_fill). Selecting items needs Steam's page functions, so the actual fill runs in
// trade_offer_page.ts (page context) and we talk to it with window.postMessage.
import { CARD, el, sendMessage } from "../components/common_dom";
import type { ZipitTrade } from "../types/zipit_trade";

const STEAM64_BASE = "76561197960265728";

function partnerSteamId(): string | null {
  const partner = new URLSearchParams(location.search).get("partner"); // 32-bit account id
  if (!partner || !/^\d+$/.test(partner)) return null;
  return (BigInt(STEAM64_BASE) + BigInt(partner)).toString();
}

function injectPageScript() {
  const s = document.createElement("script");
  s.src = chrome.runtime.getURL("trade-offer-page.js");
  s.onload = () => s.remove();
  (document.head || document.documentElement).appendChild(s);
}

function showBanner(trades: ZipitTrade[], failed: string[]) {
  document.getElementById("zipit-autofill")?.remove();
  const ok = failed.length === 0;
  const box = el(
    "div",
    { id: "zipit-autofill", style: CARD + `margin:10px 0;border-left:4px solid ${ok ? "#a4d007" : "#b30000"};` },
    el("div", { style: "font-size:16px;" }, ok ? "Zipit trade auto-filled" : "Zipit auto-fill failed"),
    el(
      "div",
      { style: "color:#8f98a0;font-size:13px;margin-top:4px;" },
      ok
        ? `Trade${trades.length > 1 ? "s" : ""} ${trades.map((t) => "#" + t.trade_id).join(", ")}: the agreed item was added. Send only this item.`
        : `Could not find asset ${failed.join(", ")} in your inventory. You may have traded it away - DO NOT send anything else for this trade.`
    )
  );
  (document.querySelector(".trade_area") ?? document.body).prepend(box);
}

async function main() {
  const partner = partnerSteamId();
  if (!partner) return;
  const res = await sendMessage<{ ok: boolean; trades?: ZipitTrade[] }>({ type: "ZIPIT_GET_PENDING_TRADES" });
  if (!res?.ok) return; // not logged in to Zipit / tracking not available: leave the page alone

  const trades = (res.trades ?? []).filter(
    (t) => t.role === "seller" && t.buyer_steam_id === partner && ["queued", "pending"].includes(t.state)
  );
  if (trades.length === 0) return;

  window.addEventListener("message", (e) => {
    if (e.source !== window || e.data?.zipit !== "AUTOFILL_RESULT") return;
    showBanner(trades, e.data.failed ?? []);
  });
  injectPageScript();
  // The page script announces itself; send the work once it is listening.
  window.addEventListener("message", function ready(e) {
    if (e.source !== window || e.data?.zipit !== "PAGE_READY") return;
    window.removeEventListener("message", ready);
    window.postMessage(
      { zipit: "AUTOFILL", trades: trades.map((t) => ({ trade_id: t.trade_id, asset_id: t.asset_id })) },
      location.origin
    );
  });
}

main();
