// Every chrome.storage.local key the extension uses, in one place.
export enum StorageKey {
  EXTENSION_INSTALLED = "extensionInstalled",
  STEAM_TOKEN = "steamToken", // { token, steamID }
  STEAM_SESSION_ID = "steamSessionID",
  STEAM_BLOCKED_UNTIL = "steamBlockedUntil", // { until, strikes } cooldown after Steam 429/403
  STEAM_TOKEN_LAST_OK = "steamTokenLastOk", // { at, env } last successful token sync (throttle)
  STEAM_TOKEN_SYNC_DEBUG = "steamTokenSyncDebug",
  INVENTORY_PUSH_DEBUG = "inventoryPushDebug",
  INVENTORY_CACHE = "inventoryCache", // { steamID, fetchedAt, data } last complete Steam inventory (refreshed every 2h)
  ZIPIT_ENV = "zipitEnv", // "live" | "staging"
  LAST_TRADE_PING = "zipitLastTradePing",
  TRADE_PING_DEBUG = "zipitTradePingDebug",
  TRACKING_ENABLED = "zipitTrackingEnabled", // user clicked Enable on the tradeoffers banner
  ZIPIT_AUTH_TOKEN = "zipitAuthToken", // bearer token for /extension/* calls, minted by the site on ping
  LOGIN_SITE = "zipitLoginSite", // origin of the site that handed over the token, when its login cookie can be read
  LOGGED_OUT = "zipitLoggedOut", // the user logged out on the site; cleared when the site hands over a new token
}
