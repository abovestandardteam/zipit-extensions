import { AppId, ContextId } from "../types/steam_constants";
import { assertSteamNotBlocked, recordSteamResponse, steamHttpError } from "./steam_guard";
import { ext } from "../ext";

export type SteamAuth = { steamID: string; token: string; sessionID: string; source: string };

export function decodeJWTPayload(token: string): { sub?: unknown; exp?: unknown } | null {
  try {
    const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(payload));
  } catch {
    return null;
  }
}

// Firefox with first-party isolation only returns cookies when firstPartyDomain is given; Chrome rejects that
// option, so try the plain call first and fall back to it.
async function getSteamCookie(name: string) {
  const details: any = { url: "https://steamcommunity.com", name };
  try {
    const c = await ext.cookies.get(details);
    if (c) return c;
  } catch {
    /* fall through to the Firefox variant */
  }
  try {
    return await ext.cookies.get({ ...details, firstPartyDomain: "steamcommunity.com" });
  } catch {
    return null;
  }
}

// Reads the logged-in SteamID straight from the cookie (no network). null = not logged in.
export async function readSteamIDFromCookie(): Promise<string | null> {
  const c = await getSteamCookie("steamLoginSecure");
  if (!c?.value) return null;
  const id = decodeURIComponent(c.value).split("||")[0];
  return /^\d{17}$/.test(id) ? id : null;
}

// Short in-memory cache for frequent callers (trade ping): avoids reloading steamcommunity.com every time.
const AUTH_CACHE_MS = 5 * 60 * 1000;
let authCache: { auth: SteamAuth; at: number } | null = null;
function isExpiringSoon(token: string): boolean {
  const exp = decodeJWTPayload(token)?.exp;
  return typeof exp !== "number" || exp * 1000 <= Date.now() + 60_000;
}

// Load steamcommunity.com first so Steam refreshes an expired login cookie, then read
// steamLoginSecure ("<steamid>%7C%7C<jwt>"). Same flow as csfloat/extension PR #425.
export async function getSteamAuth(opts: { useCache?: boolean } = {}): Promise<SteamAuth> {
  if (opts.useCache && authCache && authCache.at > Date.now() - AUTH_CACHE_MS && !isExpiringSoon(authCache.auth.token)) {
    return authCache.auth;
  }
  await assertSteamNotBlocked();
  const resp = await fetch("https://steamcommunity.com", { credentials: "include" });

  await recordSteamResponse(resp);

  const [secure, session] = await Promise.all([getSteamCookie("steamLoginSecure"), getSteamCookie("sessionid")]);
  if (!secure?.value || !session?.value) {
    throw new Error("Steam cookies not found (not logged in to Steam).");
  }
  const [steamID, token] = decodeURIComponent(secure.value).split("||");
  if (!steamID || !token) throw new Error("Failed to parse steamLoginSecure cookie.");

  // Steam leaves an expired JWT in the cookie when it can't refresh the session.
  // Compare against Steam's clock (Date header) since the user's clock can drift.
  const steamNow = Date.parse(resp.headers.get("date") ?? "") || Date.now();
  const { exp, sub } = decodeJWTPayload(token) ?? {};
  if (typeof exp !== "number" || exp * 1000 <= steamNow) {
    throw new Error("Steam web API token is expired (log in to Steam again).");
  }
  if (typeof sub === "string" && sub !== steamID) {
    throw new Error("Steam ID in cookie does not match token.");
  }
  const auth: SteamAuth = { steamID, token, sessionID: session.value, source: "cookies" };
  authCache = { auth, at: Date.now() };
  return auth;
}


// Reads the logged-in user's CS2 inventory straight from Steam's Web API (same approach as csfloat/extension).
export function assertExpectedAccount(auth: SteamAuth, expectedSteamID?: string) {
  if (expectedSteamID && expectedSteamID !== auth.steamID) {
    throw new Error("User is not logged into the expected Steam account");
  }
}

export type SteamSessionResult =
  | { ok: true; steamID: string }
  | { ok: false; code: "NOT_LOGGED_IN" | "SESSION_EXPIRED" | "ACCOUNT_MISMATCH" | "STEAM_ERROR"; error: string };

// Checks the live Steam login and (optionally) that it is the Zipit user's account. Never throws.
export async function checkSteamSession(expectedSteamID?: string): Promise<SteamSessionResult> {
  try {
    const auth = await getSteamAuth();
    assertExpectedAccount(auth, expectedSteamID);
    return { ok: true, steamID: auth.steamID };
  } catch (e) {
    const error = String((e as Error)?.message || e);
    if (/expected Steam account/.test(error)) {
      return { ok: false, code: "ACCOUNT_MISMATCH", error: "You are logged in to a different Steam account than your Zipit account. Switch accounts on steamcommunity.com and try again." };
    }
    if (/not found|not logged in/i.test(error)) return { ok: false, code: "NOT_LOGGED_IN", error: "You are not logged in to Steam. Log in on steamcommunity.com and try again." };
    if (/expired/i.test(error)) return { ok: false, code: "SESSION_EXPIRED", error: "Your Steam session expired. Log in to Steam again." };
    return { ok: false, code: "STEAM_ERROR", error };
  }
}

// Context 2 = main inventory, 16 = trade-protected items (e.g. skins listed on the market since Valve's Mar 2026 update).
const PAGE_DELAY_MS = 500;
export const INVENTORY_CONTEXTS = [String(ContextId.PRIMARY), String(ContextId.PROTECTED)];

export async function fetchSteamInventory(
  auth: SteamAuth,
  startAssetID?: string,
  count = 5000,
  contextID: string = "2"
) {
  const params = new URLSearchParams({
    access_token: auth.token,
    steamid: auth.steamID,
    appid: String(AppId.CSGO),
    contextid: contextID,
    count: String(count),
    get_descriptions: "true",
    get_asset_properties: "true",
  });
  if (startAssetID) params.set("start_assetid", startAssetID);

  // Retry transient Steam errors (5xx). A 429/403 is NOT retried: it starts a cooldown for all Steam calls.
  await assertSteamNotBlocked();
  let resp: Response | undefined;
  for (let attempt = 0; attempt < 4; attempt++) {
    resp = await fetch(`https://api.steampowered.com/IEconService/GetInventoryItemsWithDescriptions/v1/?${params}`);
    await recordSteamResponse(resp);
    if (resp.ok || resp.status < 500) break;
    await new Promise((r) => setTimeout(r, 1500 * 2 ** attempt));
  }
  if (!resp || !resp.ok) throw steamHttpError("Steam inventory request", resp?.status ?? 0);
  const body = await resp.json().catch(() => null);
  if (!body?.response) throw new Error("Invalid response from Steam API");
  return body.response; // { assets, descriptions, asset_properties, last_assetid, total_inventory_count }
}

// Fetches EVERY page of EVERY inventory context and verifies nothing is missing before returning.
export async function fetchAllSteamInventory(expectedSteamID?: string) {
  const assets = new Map<string, any>();
  const descriptions = new Map<string, any>();
  const assetProperties = new Map<string, any>();
  const contexts: { contextid: string; total: number; fetched: number; pages: number; error?: string }[] = [];
  // Authenticate once for the whole sync instead of reloading steamcommunity.com per page.
  const auth = await getSteamAuth();
  assertExpectedAccount(auth, expectedSteamID);

  for (const contextID of INVENTORY_CONTEXTS) {
    const ctx = { contextid: contextID, total: 0, fetched: 0, pages: 0 } as (typeof contexts)[number];
    contexts.push(ctx);
    try {
      let cursor: string | undefined;
      for (;;) {
        const page = await fetchSteamInventory(auth, cursor, 2000, contextID);
        ctx.pages++;
        ctx.total = page.total_inventory_count ?? ctx.total;

        const before = assets.size;
        for (const a of page.assets ?? []) {
          assets.set(`${contextID}_${a.assetid}`, { ...a, contextid: contextID, trade_protected: contextID === String(ContextId.PROTECTED) });
        }
        for (const d of page.descriptions ?? []) descriptions.set(`${d.classid}_${d.instanceid}`, d);
        for (const ap of page.asset_properties ?? []) assetProperties.set(`${contextID}_${ap.assetid}`, { ...ap, contextid: contextID });

        const next: string | undefined = page.last_assetid;
        // Done when Steam stops handing out a cursor / says no more items.
        if (!next || page.more_items === false) break;
        // Guard against an endless loop if Steam repeats a page.
        if (assets.size === before || next === cursor) break;
        cursor = next;
        await new Promise((r) => setTimeout(r, PAGE_DELAY_MS)); // be gentle between pages
        if (ctx.pages > 200) throw new Error("Too many inventory pages, aborting");
      }
    } catch (e) {
      // Never silently skip a context: report it so the caller sees the sync is incomplete.
      ctx.error = String((e as Error)?.message || e);
    }
    ctx.fetched = Array.from(assets.keys()).filter((k) => k.startsWith(`${contextID}_`)).length;
  }

  const total = contexts.reduce((n, c) => n + c.total, 0);
  const missing = contexts.reduce((n, c) => n + Math.max(0, c.total - c.fetched), 0);
  const errors = contexts.filter((c) => c.error);
  return {
    // The account the data was really read from (live Steam session), so callers never label it with a stale ID.
    steamid: auth.steamID,
    complete: missing === 0 && errors.length === 0,
    total_inventory_count: total,
    fetched_count: assets.size,
    missing_count: missing,
    pages: contexts.reduce((n, c) => n + c.pages, 0),
    contexts,
    assets: Array.from(assets.values()),
    descriptions: Array.from(descriptions.values()),
    asset_properties: Array.from(assetProperties.values()),
  };
}
