// Content script for steamcommunity.com/(id|profiles)/<x>: shows the user's Zipit reputation.
import { BADGE_ID, createTrustBadge } from "../components/profile/trust_badge";
import { sendMessage } from "../components/common_dom";
import type { ZipitProfile } from "../bridge/handlers/fetch_profile";

function profileSteamId(): string | null {
  const fromUrl = location.pathname.match(/^\/profiles\/(\d{17})\/?$/);
  if (fromUrl) return fromUrl[1];
  // Vanity URLs (/id/name): the numeric id is in the page's profile data script.
  const m = document.documentElement.innerHTML.match(/"steamid":"(\d{17})"/);
  return m ? m[1] : null;
}

async function main() {
  if (!/^\/(id|profiles)\/[^/]+\/?$/.test(location.pathname)) return; // not the main profile page
  if (document.getElementById(BADGE_ID)) return;
  const steamID = profileSteamId();
  if (!steamID) return;
  const res = await sendMessage<{ ok: boolean; profile?: ZipitProfile }>({ type: "ZIPIT_GET_PROFILE", steamID });
  if (!res?.ok || !res.profile) return; // no Zipit data: show nothing
  const anchor = document.querySelector(".profile_rightcol") ?? document.querySelector(".profile_leftcol");
  anchor?.prepend(createTrustBadge(res.profile));
}

main();
