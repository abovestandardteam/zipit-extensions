import { ZipitEnv, apiUrl, getActiveEnv } from "../../environment";
import { getSteamAuth } from "../services/steam";
import { StorageKey } from "../storage/keys";

export const STEAM_TOKEN_ALARM = "fetchSteamTokenAlarm";
export const STEAM_TOKEN_ALARM_PERIOD_MINUTES = 120; // every 2 hours


// So you can always answer "is it even trying?" from chrome.storage.local without having to
// catch the service worker console at the right moment:
//   chrome.storage.local.get("steamTokenSyncDebug", console.log)
async function recordSyncAttempt(result: { ok: boolean; error?: string }) {
  await chrome.storage.local.set({
    [StorageKey.STEAM_TOKEN_SYNC_DEBUG]: {
      lastAttemptAt: new Date().toISOString(),
      ok: result.ok,
      error: result.error ?? null,
    },
  });
}

export async function fetchSteamToken(env?: ZipitEnv): Promise<{ ok: boolean; error?: string }> {
  try {
    env = env ?? (await getActiveEnv());
    const auth = await getSteamAuth();
    console.log(`Steam auth read from ${auth.source} for steamID ${auth.steamID}`);

    const req = {
      steamloginsecure: `${auth.steamID}||${auth.token}`,
      steamid: auth.steamID,
      sessionid: auth.sessionID,
    };

    const res = await fetch(`${apiUrl(env)}/add_steamloginsecure`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(req),
    });

    const resBody = await res.json();
    console.log(resBody, "Backend response");

    if (!res.ok || resBody?.status !== "success") {
      console.error("❌ Token NOT updated in DB:", res.status, resBody);
      throw new Error(`Token not updated in DB (HTTP ${res.status}, status: ${resBody?.status})`);
    }
    console.log(`✅ Token updated in DB for steamID ${auth.steamID} at ${new Date().toISOString()}`);

    await updateExtensionStatus(auth.steamID, 1, env);

    chrome.storage.local.set({
      [StorageKey.STEAM_TOKEN]: {
        token: auth.token,
        steamID: auth.steamID,
      },
      [StorageKey.STEAM_SESSION_ID]: auth.sessionID,
    }, () => {
      console.log(`Steam token, ID, and sessionID saved.`);
    });
    await recordSyncAttempt({ ok: true });
    return { ok: true };
  } catch (error) {
    console.error("Error fetching Steam token:", error);
    const result = { ok: false, error: String((error as Error)?.message || error) };
    await recordSyncAttempt(result);
    return result;
  }
}

export async function updateExtensionStatus(steamID: any, status: any, env?: ZipitEnv) {
  try {
    env = env ?? (await getActiveEnv());
    const req = { extension_status: status, steamid: steamID };
    const res = await fetch(`${apiUrl(env)}/extension_status`, {
      credentials: "include",
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(req),
    });

    const resBody = await res.json();
    console.log("Updated extension status:", resBody);
  } catch (error) {
    console.error("Error updating extension status:", error);
  }
}
