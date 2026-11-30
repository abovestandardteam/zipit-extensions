import { CARD, el } from "../common_dom";
import type { ZipitProfile } from "../../bridge/handlers/fetch_profile";

export const BADGE_ID = "zipit-trust-badge";

export function createTrustBadge(p: ZipitProfile): HTMLElement {
  const warn = p.flagged || p.reversed_trades > 0;
  const box = el(
    "div",
    { id: BADGE_ID, style: CARD + `margin-bottom:10px;border-left:4px solid ${p.flagged ? "#b30000" : warn ? "#e5a800" : "#a4d007"};` },
    el("div", { style: "font-size:15px;" }, "Zipit reputation"),
    el(
      "div",
      { style: "color:#8f98a0;font-size:13px;margin-top:4px;" },
      `${p.verified_trades} verified trade${p.verified_trades === 1 ? "" : "s"} - ${p.reversed_trades} reversed` +
        (p.joined_at ? ` - member since ${new Date(p.joined_at).getFullYear()}` : "")
    )
  );
  if (p.flagged) box.append(el("div", { style: "color:#ff6b6b;font-size:13px;margin-top:4px;" }, "This user has been flagged on Zipit. Be careful."));
  if (p.profile_url) box.append(el("a", { href: p.profile_url, target: "_blank", textContent: "View on Zipit", style: "color:#66c0f4;font-size:12px;" }));
  return box;
}
