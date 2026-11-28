export type SteamAuth = { steamID: string; token: string; sessionID: string; source: string };

export function decodeJWTPayload(token: string): { sub?: unknown; exp?: unknown } | null {
  try {
    const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(payload));
  } catch {
    return null;
  }
}

// Load steamcommunity.com first so Steam refreshes an expired login cookie, then read
// steamLoginSecure ("<steamid>%7C%7C<jwt>"). Same flow as csfloat/extension PR #425.
export async function getSteamAuth(): Promise<SteamAuth> {
  const resp = await fetch("https://steamcommunity.com", { credentials: "include" });

  const [secure, session] = await Promise.all([
    chrome.cookies.get({ url: "https://steamcommunity.com", name: "steamLoginSecure" }),
    chrome.cookies.get({ url: "https://steamcommunity.com", name: "sessionid" }),
  ]);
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
  return { steamID, token, sessionID: session.value, source: "cookies" };
}


// Reads the logged-in user's CS2 inventory straight from Steam's Web API (same approach as csfloat/extension).
export function assertExpectedAccount(auth: SteamAuth, expectedSteamID?: string) {
  if (expectedSteamID && expectedSteamID !== auth.steamID) {
    throw new Error("User is not logged into the expected Steam account");
  }
}

export async function fetchSteamInventory(auth: SteamAuth, startAssetID?: string, count = 5000) {
  const params = new URLSearchParams({
    access_token: auth.token,
    steamid: auth.steamID,
    appid: "730",
    contextid: "2",
    count: String(count),
    get_descriptions: "true",
    get_asset_properties: "true",
  });
  if (startAssetID) params.set("start_assetid", startAssetID);

  // Retry rate limits / transient Steam errors so a page is never silently skipped.
  let resp: Response | undefined;
  for (let attempt = 0; attempt < 4; attempt++) {
    resp = await fetch(`https://api.steampowered.com/IEconService/GetInventoryItemsWithDescriptions/v1/?${params}`);
    if (resp.ok || (resp.status !== 429 && resp.status < 500)) break;
    await new Promise((r) => setTimeout(r, 1500 * 2 ** attempt));
  }
  if (!resp || !resp.ok) throw new Error(`Steam inventory request failed (HTTP ${resp?.status})`);
  const body = await resp.json().catch(() => null);
  if (!body?.response) throw new Error("Invalid response from Steam API");
  return body.response; // { assets, descriptions, asset_properties, last_assetid, total_inventory_count }
}

// Fetches EVERY page of the inventory and verifies nothing is missing before returning.
export async function fetchAllSteamInventory(expectedSteamID?: string) {
  const assets = new Map<string, any>();
  const descriptions = new Map<string, any>();
  const assetProperties = new Map<string, any>();
  let total = 0;
  let cursor: string | undefined;
  let pages = 0;
  // Authenticate once for the whole sync instead of reloading steamcommunity.com per page.
  const auth = await getSteamAuth();
  assertExpectedAccount(auth, expectedSteamID);

  for (;;) {
    const page = await fetchSteamInventory(auth, cursor, 2000);
    pages++;
    total = page.total_inventory_count ?? total;

    const before = assets.size;
    for (const a of page.assets ?? []) assets.set(a.assetid, a);
    for (const d of page.descriptions ?? []) descriptions.set(`${d.classid}_${d.instanceid}`, d);
    for (const ap of page.asset_properties ?? []) assetProperties.set(ap.assetid, ap);

    const next: string | undefined = page.last_assetid;
    // Done when Steam stops handing out a cursor / says no more items.
    if (!next || page.more_items === false) break;
    // Guard against an endless loop if Steam repeats a page.
    if (assets.size === before || next === cursor) break;
    cursor = next;
    if (pages > 200) throw new Error("Too many inventory pages, aborting");
  }

  const missing = Math.max(0, total - assets.size);
  return {
    complete: missing === 0,
    total_inventory_count: total,
    fetched_count: assets.size,
    missing_count: missing,
    pages,
    assets: Array.from(assets.values()),
    descriptions: Array.from(descriptions.values()),
    asset_properties: Array.from(assetProperties.values()),
  };
}

