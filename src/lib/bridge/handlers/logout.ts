import { ZipitEnv, apiUrl, envFromOrigin, getActiveEnv } from "../../../environment";
import { ext } from "../../ext";
import { StorageKey } from "../../storage/keys";

/**
 * Automatic syncs stop after a logout. Not the same as "no Zipit token": users who update from a version without
 * that token have none yet, and their Steam sync must go on.
 */
export async function isLoggedOut(): Promise<boolean> {
  const s = await ext.storage.local.get(StorageKey.LOGGED_OUT);
  return !!s[StorageKey.LOGGED_OUT];
}

/**
 * The user logged out on the Zipit site. Steam tracking stays switched on (it does nothing without a token), so the
 * next login on the site is enough to continue.
 */
export function logout(site: ZipitEnv | null): Promise<{ success: true }> {
  // The site's message and its removed cookie arrive together: handle them as one logout.
  if (!running) running = removeTokens(site).finally(() => (running = null));
  return running;
}
let running: Promise<{ success: true }> | null = null;

async function removeTokens(site: ZipitEnv | null): Promise<{ success: true }> {
  // Being logged out on staging says nothing about a token that came from the live site, and the other way around.
  if (site !== (await getActiveEnv())) return { success: true };

  const { [StorageKey.ZIPIT_AUTH_TOKEN]: token } = await ext.storage.local.get(StorageKey.ZIPIT_AUTH_TOKEN);
  const keys: string[] = [
    StorageKey.ZIPIT_AUTH_TOKEN,
    StorageKey.STEAM_TOKEN,
    StorageKey.STEAM_SESSION_ID,
    StorageKey.STEAM_TOKEN_LAST_OK,
    StorageKey.LOGIN_SITE,
  ];
  await ext.storage.local.remove(keys);
  await ext.storage.local.set({ [StorageKey.LOGGED_OUT]: true });
  // Cancels only the extension's own token on the server. The local copy is gone even if this fails.
  if (token) {
    await fetch(`${apiUrl(site)}/steam_logout`, { headers: { Authorization: `Bearer ${token}` } }).catch((e) =>
      console.warn("Could not cancel the token on the server:", e)
    );
  }
  return { success: true };
}

const LOGIN_COOKIE = "Bearer_Token";
const SITES: Record<string, { env: ZipitEnv; url: string }> = {
  "zipit.gg": { env: "live", url: "https://zipit.gg" },
  "staging.zipit.gg": { env: "staging", url: "https://staging.zipit.gg" },
  localhost: { env: "staging", url: "http://localhost:3000" },
};

/** Notices a logout from the site's login cookie, so it does not depend on the site sending the logout message. */
export async function onCookieChanged({ removed, cause, cookie }: chrome.cookies.CookieChangeInfo): Promise<void> {
  if (!removed || cause === "overwrite" || cookie.name !== LOGIN_COOKIE) return;
  const site = SITES[cookie.domain.replace(/^\./, "")];
  if (!site) return;
  // Still there: the site only renewed it.
  if (await ext.cookies.get({ url: site.url, name: LOGIN_COOKIE })) return;
  await logout(site.env);
}

const hasLoginCookie = (url: string): Promise<boolean> =>
  Promise.resolve(ext.cookies.get({ url, name: LOGIN_COOKIE })).then((cookie) => !!cookie, () => false);

/**
 * Remembers which site handed over the token. Only when its login cookie is readable here: it is not in, for example,
 * a private window or a Firefox container, and a missing cookie must not count as a logout there.
 */
export async function rememberLoginSite(origin: string): Promise<void> {
  await ext.storage.local.set({ [StorageKey.LOGIN_SITE]: (await hasLoginCookie(origin)) ? origin : null });
}

/** Catches a logout that was missed when it happened, e.g. with the extension off or the browser closed. */
export async function logoutIfLoginIsGone(): Promise<void> {
  const { [StorageKey.LOGIN_SITE]: origin } = await ext.storage.local.get(StorageKey.LOGIN_SITE);
  if (origin && !(await hasLoginCookie(origin))) await logout(envFromOrigin(origin));
}
