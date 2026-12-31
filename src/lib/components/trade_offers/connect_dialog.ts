// Firefox only: Zipit's own Allow / Deny question after Connect. Chrome shows its browser popup instead; Firefox
// grants the Steam hosts at install and never shows its popup for a click on Steam's page.
import { ZIPIT_BUTTON, ZIPIT_GRADIENT, el, zipitLogo } from "../common_dom";

const HOST_ID = "zipit-connect-dialog";

/** Resolves true on Allow; false on Deny, Escape or a click outside. */
export function askToConnect(): Promise<boolean> {
  document.getElementById(HOST_ID)?.remove();
  return new Promise((resolve) => {
    const answer = (allowed: boolean) => {
      document.removeEventListener("keydown", onKey, true);
      host.remove();
      resolve(allowed);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      answer(false);
    };
    const allow = el("button", { type: "button", textContent: "Allow", style: ZIPIT_BUTTON + "padding:10px 24px;", onclick: () => answer(true) });
    const deny = el("button", {
      type: "button", textContent: "Deny", style: ZIPIT_BUTTON + "padding:10px 24px;background:#211a38;", onclick: () => answer(false),
    });
    const card = el(
      "div",
      { style: "box-sizing:border-box;width:420px;max-width:100%;padding:22px;background:#130f22;border:1px solid #2f2750;border-radius:12px;" },
      el(
        "div",
        { style: "display:flex;align-items:center;gap:14px;margin-bottom:14px;" },
        el("div", { style: `display:flex;align-items:center;justify-content:center;flex:none;width:40px;height:40px;border-radius:50%;background:${ZIPIT_GRADIENT};` }, zipitLogo(20)),
        el("div", { style: "font-size:18px;font-weight:600;" }, "Connect Steam to Zipit?")
      ),
      el("div", { style: "color:#c9c4da;" }, "Zipit will use your Steam login session to:"),
      el(
        "ul",
        { style: "margin:8px 0 20px;padding-left:20px;color:#c9c4da;" },
        el("li", {}, "check your trade offers and confirm your Zipit trades"),
        el("li", {}, "keep your Steam inventory up to date on Zipit")
      ),
      el("div", { style: "display:flex;justify-content:flex-end;gap:10px;" }, deny, allow)
    );
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", "true");
    card.setAttribute("aria-label", "Connect Steam to Zipit?");
    const backdrop = el(
      "div",
      { style: "position:fixed;inset:0;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,.65);font:14px/1.5 'Motiva Sans',Arial,sans-serif;color:#fff;" },
      card
    );
    backdrop.addEventListener("click", (e) => e.target === backdrop && answer(false));
    const host = el("div", { id: HOST_ID, style: "position:fixed;inset:0;z-index:99999;" });
    host.attachShadow({ mode: "open" }).append(backdrop);
    document.addEventListener("keydown", onKey, true);
    document.body.append(host);
    allow.focus();
  });
}
