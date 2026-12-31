import { readSteamIDFromCookie } from "../../services/steam";
import { hasSteamPermission } from "../../services/steam_permission";
import { isTrackingEnabled } from "../../services/tracking";
import { hasZipitToken } from "../../services/zipit_api";
import { ZipitEnv, getActiveEnv } from "../../../environment";

export type SteamStatus = "OK" | "NOT_LOGGED_IN" | "ACCOUNT_MISMATCH";

/**
 * What the site shows under its header. Asked on every page, so it only reads local data (no Steam or Zipit
 * request). `connected` is false when the extension needs a (new) token from this site.
 * `trackingEnabled` is false for as long as the banner on the Steam trade offers page is shown.
 */
export async function getStatus(
  expectedSteamID?: string,
  site?: ZipitEnv | null
): Promise<{ success: true; connected: boolean; trackingEnabled: boolean; steam: SteamStatus }> {
  const [enabled, permitted, steamID, hasToken, env] = await Promise.all([
    isTrackingEnabled(), hasSteamPermission(), readSteamIDFromCookie(), hasZipitToken(), getActiveEnv(),
  ]);
  const steam = !steamID ? "NOT_LOGGED_IN" : expectedSteamID && steamID !== expectedSteamID ? "ACCOUNT_MISMATCH" : "OK";
  return { success: true, connected: hasToken && (!site || site === env), trackingEnabled: enabled && permitted, steam };
}
