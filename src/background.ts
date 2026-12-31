import { envFromOrigin, isStagingBuild, setActiveEnv, ZipitEnv } from "./environment";
import { getSteamAuth, checkSteamSession, assertExpectedAccount, fetchAllSteamInventory, fetchSteamInventory } from "./lib/services/steam";
import {
  STEAM_TOKEN_ALARM,
  STEAM_TOKEN_ALARM_PERIOD_MINUTES,
  fetchSteamToken,
  updateExtensionStatus,
} from "./lib/alarms/steam_token";
import { pushInventory } from "./lib/services/inventory_push";
import { getInventory } from "./lib/services/inventory_cache";
import { disableTracking, enableTracking, isTrackingEnabled } from "./lib/services/tracking";
import { isTrustedOrigin } from "./lib/utils/origin";
import { StorageKey } from "./lib/storage/keys";
import { TRADE_PING_ALARM, pingTradeStatus, pingTradeStatusIfStale, registerTradeAlarmIfEnabled } from "./lib/alarms/trade_ping";
import { registerInternalMessages } from "./lib/bridge/internal_messages";
import { getStatus } from "./lib/bridge/handlers/get_status";
import { isLoggedOut, logout, logoutIfLoginIsGone, onCookieChanged, rememberLoginSite } from "./lib/bridge/handlers/logout";
import { cancelTradeOffer } from "./lib/bridge/handlers/cancel_trade_offer";
import { ext } from "./lib/ext";

// Callback form on purpose: Firefox's chrome.alarms.get() returns undefined (not a Promise) without a callback.
function alarmExists(name: string): Promise<boolean> {
  return new Promise((resolve) => chrome.alarms.get(name, (alarm) => resolve(!!alarm)));
}
async function ensureTokenAlarm() {
  if (!(await alarmExists(STEAM_TOKEN_ALARM))) {
    chrome.alarms.create(STEAM_TOKEN_ALARM, { periodInMinutes: STEAM_TOKEN_ALARM_PERIOD_MINUTES });
  }
}

// Create the 2h alarm only if it is missing (e.g. never created, or cleared). Re-creating an existing
// alarm RESETS its schedule, and with the 1-minute trade ping waking the worker constantly, the 2h
// alarm would be pushed back every minute and never fire.
ensureTokenAlarm();

// Run the function when the extension starts, unless the user is logged out of Zipit
logoutIfLoginIsGone().then(isLoggedOut).then((loggedOut) => {
  if (!loggedOut) fetchSteamToken();
});

// Trade tracking (only after the user clicked Enable on the tradeoffers banner).
registerTradeAlarmIfEnabled();
pingTradeStatusIfStale();

chrome.runtime.onInstalled.addListener(async () => {
  chrome.storage.local.set({ [StorageKey.EXTENSION_INSTALLED]: true });
  await ensureTokenAlarm();
});

// When the extension is suspended
chrome.runtime.onSuspend.addListener(async () => {
  try {
    console.log("Extension suspended.");
    const stored = await ext.storage.local.get(StorageKey.STEAM_TOKEN);
    if (stored[StorageKey.STEAM_TOKEN]) {
      await updateExtensionStatus(stored[StorageKey.STEAM_TOKEN].steamID, 0);
    }
  } catch (error) {
    console.error("Error during extension suspension:", error);
  }
});

// Single-flight: a double page load / React strict-mode double effect shares ONE Steam fetch + backend push.
let syncInFlight: ReturnType<typeof runInventorySync> | null = null;
async function runInventorySync(steamID?: string, env?: ZipitEnv, force?: boolean) {
  const session = await checkSteamSession(steamID);
  if (!session.ok) return { ok: false as const, error: session.error, code: session.code, fetched: undefined, steamID: undefined, fromCache: undefined, fetchedAt: undefined };
  const r = await pushInventory(env, session.steamID, { force });
  return { ...r, code: undefined as string | undefined, steamID: session.steamID };
}
function syncInventoryOnce(steamID?: string, env?: ZipitEnv, force?: boolean) {
  if (!syncInFlight) syncInFlight = runInventorySync(steamID, env, force).finally(() => (syncInFlight = null));
  return syncInFlight;
}

// Alarm: re-sync the token, and the inventory too if the user opted in via the banner.
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === TRADE_PING_ALARM) pingTradeStatus();
  if (alarm.name === STEAM_TOKEN_ALARM) {
    logoutIfLoginIsGone().then(isLoggedOut).then(async (loggedOut) => {
      if (loggedOut) return;
      const r = await fetchSteamToken(undefined, { force: true });
      if (!r.ok) return; // not logged in to Steam: nothing to refresh
      // Every 2h refresh the cached inventory from Steam (no opt-in needed - it stays on this device)...
      const stored = await ext.storage.local.get(StorageKey.TRACKING_ENABLED);
      if (stored[StorageKey.TRACKING_ENABLED]) {
        pushInventory(undefined, undefined, { force: true }); // ...and send it to Zipit only if the user opted in
      } else {
        getInventory({ force: true }).catch((e) => console.warn("Inventory cache refresh failed:", e));
      }
    });
  }
});

// The user logged out on the Zipit site, or the login there expired.
chrome.cookies.onChanged.addListener((change) => void onCookieChanged(change));

// Messages from our own content scripts and popup (banner, auto-fill, listing, profile badge).
registerInternalMessages();

type SiteMessageHandler = (
    message: { force?: boolean; ping?: boolean; extensionToken?: string; command?:string; type?: string; offerID?: string; tradeID?: string; partnerID?: string; steamID?: string; startAssetID?: string; count?: number },
    sender: chrome.runtime.MessageSender,
    sendResponse: (response: any) => void
  ) => boolean | void;

const handleSiteMessage: SiteMessageHandler = (message, sender, sendResponse) => {
    console.log("Received message:", message);

    // A staging test build must not pick up the live site's login token.
    if (isStagingBuild() && envFromOrigin(sender.origin) === "live") {
      sendResponse({ success: false, error: "This is a staging test build" });
      return false;
    }

    // Lets our own site turn Steam Tracking on/off (same as the Steam banner / popup toggle).
    if (message.command === "enableTracking" || message.command === "disableTracking") {
      if (!isTrustedOrigin(sender.origin)) {
        sendResponse({ success: false, error: "Untrusted origin" });
        return false;
      }
      const run: Promise<{ ok: boolean; error?: string; code?: string; steamID?: string }> =
        message.command === "enableTracking" ? enableTracking(message.steamID) : disableTracking().then(() => ({ ok: true }));
      run
        .then((r) => sendResponse({ success: r.ok, error: r.error, code: r.code, steamID: r.steamID }))
        .catch((err) => sendResponse({ success: false, error: String(err?.message || err) }));
      return true;
    }

    // Notices under the site's header.
    if (message.command === "getStatus") {
      if (!isTrustedOrigin(sender.origin)) {
        sendResponse({ success: false, error: "Untrusted origin" });
        return false;
      }
      getStatus(message.steamID, envFromOrigin(sender.origin))
        .then(sendResponse)
        .catch((err) => sendResponse({ success: false, error: String(err?.message || err) }));
      return true;
    }

    // The user logged out on the site.
    if (message.command === "logout") {
      if (!isTrustedOrigin(sender.origin)) {
        sendResponse({ success: false, error: "Untrusted origin" });
        return false;
      }
      logout(envFromOrigin(sender.origin))
        .then(sendResponse)
        .catch((err) => sendResponse({ success: false, error: String(err?.message || err) }));
      return true;
    }

    // Inventory page asks for a sync. Not gated by the Steam Tracking opt-in: the user is on Zipit asking for it.
    // The page must have pinged first (that hands over the Zipit auth token and picks the live/staging API).
    if (message.command === "syncInventory") {
      if (!isTrustedOrigin(sender.origin)) {
        sendResponse({ success: false, error: "Untrusted origin" });
        return false;
      }
      syncInventoryOnce(message.steamID, envFromOrigin(sender.origin) ?? undefined, !!message.force)
        .then((r) => sendResponse({ success: r.ok, error: r.error, code: r.code, fetched: r.fetched, steamID: r.steamID, fromCache: r.fromCache, fetchedAt: r.fetchedAt }))
        .catch((err) => sendResponse({ success: false, error: String(err?.message || err) }));
      return true;
    }

    if (message.command === "fetchAllInventory") {
      if (!isTrustedOrigin(sender.origin)) {
        sendResponse({ success: false, error: "Untrusted origin" });
        return false;
      }
      fetchAllSteamInventory(message.steamID)
        .then((data) => sendResponse({ success: true, data }))
        .catch((err) => sendResponse({ success: false, error: String(err?.message || err) }));
      return true;
    }

    if (message.command === "fetchInventory") {
      // The token can read the user's inventory, so only our own site may ask for it.
      if (!isTrustedOrigin(sender.origin)) {
        sendResponse({ success: false, error: "Untrusted origin" });
        return false;
      }
      getSteamAuth()
        .then((auth) => {
          assertExpectedAccount(auth, message.steamID);
          return fetchSteamInventory(auth, message.startAssetID, message.count);
        })
        .then((data) => sendResponse({ success: true, data }))
        .catch((err) => sendResponse({ success: false, error: String(err?.message || err) }));
      return true;
    }

    if (message.ping) {
      // Reply only after the token has been pushed to the backend, so the page can safely continue.
      // The requesting site decides the backend: staging site -> staging API, live site -> live API.
      const callerEnv = envFromOrigin(sender.origin);
      if (callerEnv) setActiveEnv(callerEnv);
      // The site mints this via POST /extension/issue-token and hands it over here - it's
      // the bearer token every /extension/* call authenticates with (see zipit_api.ts).
      if (message.extensionToken) {
        chrome.storage.local.set({ [StorageKey.ZIPIT_AUTH_TOKEN]: message.extensionToken, [StorageKey.LOGGED_OUT]: false });
        if (sender.origin) rememberLoginSite(sender.origin);
      }
      // Forced: the user just logged in (possibly as a different Steam account), so never skip the sync.
      // trackingEnabled lets the site (seller confirm) ask the user to enable Steam Tracking first.
      fetchSteamToken(callerEnv ?? undefined, { force: true }).then(async (result) =>
        sendResponse({
          success: result.ok,
          tokenUpdated: result.ok,
          trackingEnabled: await isTrackingEnabled(),
          error: result.error,
          message: "Hello from Chrome Extension!",
        })
      );
      return true;
    }

    // if (message.type === "ZIPIT_BUYER_ACCEPT_OFFER") {
    
    //   const { offerID, partnerID } = message;
    //   console.log(offerID, partnerID, "Offer ID and Partner ID");
      
    //   // 🚨 Validate required fields
    //   if (!offerID || !partnerID) {
    //     sendResponse({
    //       success: false,
    //       error: "Missing offerID or partnerID",
    //     });
    //     return; // No need to keep the message channel open
    //   }
  
    //   acceptOffer(offerID, partnerID)
    //     .then((res) => {
    //       console.log(res, "res");
    //       sendResponse({ success: true, data: res });
    //     })
    //     .catch((err) => {
    //       console.error("Error accepting offer:", err);
    //       sendResponse({ success: false, error: err });
    //     });
  
    //   return true; // Tell Chrome this is async
    // }

    if (message.command === "cancelTradeOffer") {
      if (!isTrustedOrigin(sender.origin)) {
        sendResponse({ success: false, error: "Untrusted origin" });
        return false;
      }
      cancelTradeOffer(String(message.offerID), message.tradeID).then((r) => sendResponse({ success: r.ok, error: r.error }));
      return true;
    }

    if (message.command === 'startAccept') {
      const { offerID, partnerID } = message;
      chrome.tabs.create({
        url: `https://steamcommunity.com/tradeoffer/${offerID}/?zipit_trader_accept=true&partner=${partnerID}`
      });
      sendResponse({ success: true });
    }

    return false;
};

// Chrome: the site talks to us directly (externally_connectable).
chrome.runtime.onMessageExternal.addListener(handleSiteMessage);

// Firefox has no externally_connectable: the page posts to our content script (content.ts), which relays
// it here. The origin comes from the browser-reported tab URL, never from the message, so only the
// trusted Zipit sites pass the same isTrustedOrigin checks as above.
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type !== "ZIPIT_SITE_MESSAGE" || sender.id !== chrome.runtime.id || !sender.url) return false;
  let origin: string;
  try {
    origin = new URL(sender.url).origin;
  } catch {
    return false;
  }
  if (!isTrustedOrigin(origin)) {
    sendResponse({ success: false, error: "Untrusted origin" }); // the Firefox content script also runs on other http pages
    return false;
  }
  return handleSiteMessage(msg.payload ?? {}, { ...sender, origin } as chrome.runtime.MessageSender, sendResponse);
});

//buyer offer accept code 

// chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
//   if (message.type === "ZIPIT_BUYER_ACCEPT_OFFER") {
    
//     const { offerID, partnerID } = message;
//     console.log(offerID, partnerID, "Offer ID and Partner ID");
    
//     // 🚨 Validate required fields
//     if (!offerID || !partnerID) {
//       sendResponse({
//         success: false,
//         error: "Missing offerID or partnerID",
//       });
//       return; // No need to keep the message channel open
//     }

//     acceptOffer(offerID, partnerID)
//       .then((res) => {
//         console.log(res, "res");
//         sendResponse({ success: true, data: res });
//       })
//       .catch((err) => {
//         sendResponse({ success: false, error: err });
//       });

//     return true; // Tell Chrome this is async
//   }
// });

// const acceptOffer = (_offerID, _partnerID) => {
//   return new Promise((_resolve, _reject) => {
//     chrome.storage.local.get(['steamSessionID'], ({ steamSessionID }) => {
//       console.log(steamSessionID, "Steam Session ID");
//       _resolve('Success');
//     });
//   });
// };


// const acceptOffer = (offerID, partnerID) => {
//   return new Promise((resolve, reject) => {
//     chrome.storage.local.get(['steamSessionID'], ({ steamSessionID }) => {
//       const myHeaders = new Headers();
//       myHeaders.append('Content-Type', 'application/x-www-form-urlencoded; charset=UTF-8');

//       const request = new Request(`https://steamcommunity.com/tradeoffer/${offerID}/accept`,
//         {
//           method: 'POST',
//           headers: myHeaders,
//           referrer: `https://steamcommunity.com/tradeoffer/${offerID}/`,
//           body: `sessionid=${steamSessionID}&serverid=1&tradeofferid=${offerID}&partner=${partnerID}&captcha=`,
//         });

//       fetch(request).then((response) => {
//         if (!response.ok) {
//           reject({ status: response.status, statusText: response.statusText });
//         } else return response.json();
//       }).then(resolve).catch(reject);
//     });
//   });
// };


// Helper to get Steam cookies
// function getSteamCookies(callback) {
//   chrome.cookies.getAll({ domain: ".steamcommunity.com" }, (cookies) => {
//     const cookieHeader = cookies.map(c => `${c.name}=${c.value}`).join("; ");
//     callback(cookieHeader);
//   });
// }

// function acceptOffer(offerID, partnerID) {
//   return new Promise((resolve, reject) => {
//     if (!offerID || !partnerID) {
//       return reject("Missing offerID or partnerID");
//     }

//     chrome.storage.local.get(['steamSessionID'], ({ steamSessionID }) => {
//       if (!steamSessionID) {
//         return reject("Missing steamSessionID");
//       }

//       getSteamCookies((cookieHeader) => {
//         const headers = new Headers();
//         headers.append('Content-Type', 'application/x-www-form-urlencoded; charset=UTF-8');
//         headers.append('Cookie', cookieHeader);

//         const body = `sessionid=${steamSessionID}&serverid=1&tradeofferid=${offerID}&partner=${partnerID}&captcha=`;

//         const request = new Request(`https://steamcommunity.com/tradeoffer/${offerID}/accept`, {
//           method: 'POST',
//           headers,
//           referrer: `https://steamcommunity.com/tradeoffer/${offerID}/`,
//           body,
//         });

//         fetch(request)
//           .then((res) => {
//             if (!res.ok) {
//               reject({ status: res.status, statusText: res.statusText });
//             } else {
//               return res.json();
//             }
//           })
//           .then(resolve)
//           .catch(reject);
//       });
//     });
//   });
// }


// const acceptOffer = (offerID, partnerID) => {
//   return new Promise((resolve, reject) => {
//     chrome.storage.local.get(['steamSessionID'], ({ steamSessionID }) => {
//       if (!steamSessionID) {
//         reject("steamSessionID is missing");
//         return;
//       }

//       const myHeaders = new Headers();
//       myHeaders.append('Content-Type', 'application/x-www-form-urlencoded; charset=UTF-8');

//       chrome.cookies.getAll({ domain: ".steamcommunity.com" }, (cookies) => {
//         const cookieHeader = cookies.map(c => `${c.name}=${c.value}`).join("; ");
//         myHeaders.append('Cookie', cookieHeader);

//         const request = new Request(`https://steamcommunity.com/tradeoffer/${offerID}/accept`, {
//           method: 'POST',
//           headers: myHeaders,
//           referrer: `https://steamcommunity.com/tradeoffer/${offerID}/`,
//           body: `sessionid=${steamSessionID}&serverid=1&tradeofferid=${offerID}&partner=${partnerID}&captcha=`,
//           credentials: 'include',
//         });

//         fetch(request).then((response) => {
//           if (!response.ok) {
//             reject({ status: response.status, statusText: response.statusText });
//           } else return response.json();
//         }).then(resolve).catch(reject);
//       });
//     });
//   });
// };

