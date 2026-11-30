// Injects a "Setup Steam Tracking on Zipit" banner on steamcommunity.com/*/tradeoffers
// (same idea as the CSFloat extension's banner). Clicking Enable asks the background worker
// to sync the Steam token to Zipit and remembers the opt-in in chrome.storage.local.

const BANNER_ID = "zipit-tracking-banner";

function createBanner(enabled: boolean): HTMLElement {
  const root = document.createElement("div");
  root.id = BANNER_ID;
  root.style.cssText =
    "display:flex;align-items:center;justify-content:space-between;gap:16px;padding:16px;margin-bottom:16px;" +
    "background:#1b1b1b;border-radius:4px;color:#fff;font-family:'Motiva Sans',Arial,sans-serif;";

  const text = document.createElement("div");
  const title = document.createElement("div");
  title.style.cssText = "font-size:18px;font-weight:500;";
  const sub = document.createElement("div");
  sub.style.cssText = "font-size:13px;color:#8f98a0;margin-top:4px;";
  text.append(title, sub);

  const btn = document.createElement("button");
  btn.style.cssText =
    "background:linear-gradient(#a4d007,#536904);color:#fff;border:0;border-radius:2px;padding:4px 14px;cursor:pointer;font-size:12px;";

  const render = (isEnabled: boolean, msg?: string) => {
    title.textContent = isEnabled ? "Steam Tracking on Zipit is enabled" : "Setup Steam Tracking on Zipit";
    sub.textContent =
      msg ?? (isEnabled ? "Your trades and inventory are verified on Zipit." : "Verify trades and inventory contents while preserving your privacy.");
    btn.textContent = isEnabled ? "Re-sync" : "Enable";
  };
  render(enabled);

  btn.addEventListener("click", () => {
    btn.disabled = true;
    btn.textContent = "Working...";
    chrome.runtime.sendMessage({ type: "ZIPIT_ENABLE_TRACKING" }, (res) => {
      btn.disabled = false;
      if (chrome.runtime.lastError || !res?.ok) {
        render(false, `Failed: ${res?.error ?? chrome.runtime.lastError?.message ?? "unknown error"}`);
        return;
      }
      render(true);
    });
  });

  root.append(text, btn);
  return root;
}

async function inject() {
  if (document.getElementById(BANNER_ID)) return;
  const anchor = document.querySelector(".tradeoffer, .profile_leftcol, #tradeoffer_items_container, .maincontent");
  if (!anchor?.parentElement) return;
  const { zipitTrackingEnabled } = await chrome.storage.local.get("zipitTrackingEnabled");
  anchor.parentElement.insertBefore(createBanner(!!zipitTrackingEnabled), anchor);
}

inject();
