import { CARD, GREEN_BUTTON, el, sendMessage } from "../common_dom";

export function openListItemModal(assetId: string, contextId: number, itemName: string) {
  document.getElementById("zipit-list-modal")?.remove();
  const host = el("div", { id: "zipit-list-modal", style: "position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;" });
  const root = host.attachShadow({ mode: "open" });

  const price = el("input", { type: "number", min: "0.01", step: "0.01", placeholder: "Price in USD", style: "width:100%;padding:6px;margin:10px 0;box-sizing:border-box;" });
  const status = el("div", { style: "font-size:13px;min-height:18px;color:#8f98a0;" });
  const submit = el("button", { textContent: "List on Zipit", style: GREEN_BUTTON });
  const cancel = el("button", { textContent: "Close", style: GREEN_BUTTON + "background:#3a3a3a;margin-left:8px;" });
  cancel.onclick = () => host.remove();

  submit.onclick = async () => {
    const cents = Math.round(parseFloat(price.value) * 100);
    if (!Number.isFinite(cents) || cents < 1) {
      status.textContent = "Enter a valid price.";
      return;
    }
    submit.disabled = true;
    status.textContent = "Listing...";
    const res = await sendMessage<{ ok: boolean; url?: string; error?: string }>({
      type: "ZIPIT_LIST_ITEM",
      asset_id: assetId,
      context_id: contextId,
      price_cents: cents,
    });
    submit.disabled = false;
    status.textContent = "";
    if (!res?.ok) {
      status.textContent = `Failed: ${res?.error ?? "unknown error"}`;
      return;
    }
    status.append("Listed! ");
    if (res.url) status.append(el("a", { href: res.url, target: "_blank", textContent: "View listing", style: "color:#66c0f4;" }));
  };

  root.append(
    el(
      "div",
      { style: CARD + "width:340px;" },
      el("div", { style: "font-size:16px;" }, `List ${itemName || "item"} on Zipit`),
      price,
      status,
      el("div", { style: "margin-top:10px;" }, submit, cancel)
    )
  );
  document.body.appendChild(host);
}
