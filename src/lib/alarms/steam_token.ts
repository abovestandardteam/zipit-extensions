import { ZipitEnv, apiUrl, getActiveEnv } from "../../environment";
import { getSteamAuth } from "../services/steam";
import { StorageKey } from "../storage/keys";
import { ext } from "../ext";

export const STEAM_TOKEN_ALARM = "fetchSteamTokenAlarm";
export const STEAM_TOKEN_ALARM_PERIOD_MINUTES = 120; // every 2 hours


// So you can always answer "is it even trying?" from chrome.storage.local without having to
// catch the service worker console at the right moment:
//   chrome.storage.local.get("steamTokenSyncDebug", console.log)
async function recordSyncAttempt(result: { ok: boolean; error?: string }) {
  await ext.storage.local.set({
    [StorageKey.STEAM_TOKEN_SYNC_DEBUG]: {
      lastAttemptAt: new Date().toISOString(),
      ok: result.ok,
      error: result.error ?? null,
    },
  });
}

const MIN_SYNC_GAP_MS = 10 * 60 * 1000; // automatic triggers (worker start, site ping) skip if synced this recently
const FAILED_RETRY_GAP_MS = 2 * 60 * 1000; // ...and don't retry a failed sync more often than this

// force=true (banner/popup clicks, the 2h alarm) always syncs. Everything else is throttled so
// service-worker restarts and repeated site pings don't turn into a burst of Steam + backend calls.
type SyncResult = { ok: boolean; error?: string };
let inFlight: Promise<SyncResult> | null = null;

// Single-flight: a double-clicked Confirm, a page-load ping and a worker start that overlap share ONE
// Steam page load + backend call instead of each making their own.
export function fetchSteamToken(env?: ZipitEnv, opts: { force?: boolean } = {}): Promise<SyncResult> {
  if (!inFlight) inFlight = syncSteamToken(env, opts).finally(() => (inFlight = null));
  return inFlight;
}

async function syncSteamToken(env?: ZipitEnv, opts: { force?: boolean } = {}): Promise<SyncResult> {
  try {
    env = env ?? (await getActiveEnv());
    if (!opts.force) {
      const s = await ext.storage.local.get([StorageKey.STEAM_TOKEN_LAST_OK, StorageKey.STEAM_TOKEN_SYNC_DEBUG]);
      const lastOk = s[StorageKey.STEAM_TOKEN_LAST_OK] as { at: number; env: string } | undefined;
      if (lastOk && lastOk.env === env && Date.now() - lastOk.at < MIN_SYNC_GAP_MS) return { ok: true };
      const dbg = s[StorageKey.STEAM_TOKEN_SYNC_DEBUG] as { lastAttemptAt: string; ok: boolean; error: string | null } | undefined;
      if (dbg && !dbg.ok && Date.now() - Date.parse(dbg.lastAttemptAt) < FAILED_RETRY_GAP_MS) {
        return { ok: false, error: dbg.error ?? "recent sync failed, waiting before retry" };
      }
    }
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
    await ext.storage.local.set({ [StorageKey.STEAM_TOKEN_LAST_OK]: { at: Date.now(), env } });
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
