import { readSteamIDFromCookie } from "../../services/steam";
import { hasSteamPermission } from "../../services/steam_permission";
import { isTrackingEnabled } from "../../services/tracking";

export type SteamStatus = "OK" | "NOT_LOGGED_IN" | "ACCOUNT_MISMATCH";

/**
 * What the site shows under its header. Asked on every page, so it only reads local data (no Steam or Zipit
 * request). `trackingEnabled` is false for as long as the banner on the Steam trade offers page is shown.
 */
export async function getStatus(expectedSteamID?: string): Promise<{ success: true; trackingEnabled: boolean; steam: SteamStatus }> {
  const [enabled, permitted, steamID] = await Promise.all([isTrackingEnabled(), hasSteamPermission(), readSteamIDFromCookie()]);
  const steam = !steamID ? "NOT_LOGGED_IN" : expectedSteamID && steamID !== expectedSteamID ? "ACCOUNT_MISMATCH" : "OK";
  return { success: true, trackingEnabled: enabled && permitted, steam };
}
