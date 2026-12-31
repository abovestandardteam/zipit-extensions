import { fetchSteamToken } from "../alarms/steam_token";
import { TRADE_PING_ALARM, registerTradeAlarmIfEnabled } from "../alarms/trade_ping";
import { StorageKey } from "../storage/keys";
import { pushInventory } from "./inventory_push";
import { checkSteamSession } from "./steam";
import { requestSteamPermission } from "./steam_permission";
import { hasZipitToken } from "./zipit_api";
import { ext } from "../ext";

export async function isTrackingEnabled(): Promise<boolean> {
  const s = await ext.storage.local.get(StorageKey.TRACKING_ENABLED);
  return !!s[StorageKey.TRACKING_ENABLED];
}

// Opt-in (banner Enable button or popup toggle): sync token, remember the choice, start trade pings, push inventory.
export async function enableTracking(expectedSteamID?: string): Promise<{ ok: boolean; error?: string; code?: string; steamID?: string }> {
  // Wrong account must stop here, before any token reaches the backend or the opt-in is saved.
  const session = await checkSteamSession(expectedSteamID);
  if (!session.ok) return { ok: false, error: session.error, code: session.code };
  if (!(await hasZipitToken())) return { ok: false, code: "NOT_CONNECTED", error: "Log in to Zipit, open your Zipit inventory page, then click Connect again." };
  const token = await fetchSteamToken(undefined, { force: true });
  if (!token.ok) return token;
  await ext.storage.local.set({ [StorageKey.TRACKING_ENABLED]: true });
  await registerTradeAlarmIfEnabled();
  // Not awaited: it can take long or fail, but the user is connected already. The 2h alarm sends it again.
  pushInventory(undefined, session.steamID);
  return { ok: true, steamID: session.steamID };
}

/** Enable button: the browser's permission popup first (see requestSteamPermission), then the opt-in. */
export function enableTrackingFromClick(): ReturnType<typeof enableTracking> {
  return requestSteamPermission().then((granted) =>
    granted
      ? enableTracking()
      : { ok: false, code: "PERMISSION_DENIED", error: "Click Connect again and choose Allow to finish." }
  );
}

export async function disableTracking() {
  await ext.storage.local.set({ [StorageKey.TRACKING_ENABLED]: false });
  await ext.alarms.clear(TRADE_PING_ALARM);
}
