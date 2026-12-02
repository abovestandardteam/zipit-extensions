import { envFromOrigin, setActiveEnv } from "./environment";
import { getSteamAuth, assertExpectedAccount, fetchAllSteamInventory, fetchSteamInventory } from "./lib/services/steam";
import {
  STEAM_TOKEN_ALARM,
  STEAM_TOKEN_ALARM_PERIOD_MINUTES,
  fetchSteamToken,
  updateExtensionStatus,
} from "./lib/alarms/steam_token";
import { pushInventory } from "./lib/services/inventory_push";
import { isTrustedOrigin } from "./lib/utils/origin";
import { StorageKey } from "./lib/storage/keys";
import { TRADE_PING_ALARM, pingTradeStatus, pingTradeStatusIfStale, registerTradeAlarmIfEnabled } from "./lib/alarms/trade_ping";
import { registerInternalMessages } from "./lib/bridge/internal_messages";
import { cancelTradeOffer } from "./lib/bridge/handlers/cancel_trade_offer";

// Re-creating an existing alarm just resets its schedule, so this is safe to call on every
// service worker start - not only on install/update - in case the alarm was ever missed.
chrome.alarms.create(STEAM_TOKEN_ALARM, { periodInMinutes: STEAM_TOKEN_ALARM_PERIOD_MINUTES });

// Run the function when the extension starts
fetchSteamToken();

// Trade tracking (only after the user clicked Enable on the tradeoffers banner).
registerTradeAlarmIfEnabled();
pingTradeStatusIfStale();

chrome.runtime.onInstalled.addListener(async () => {
  chrome.storage.local.set({ [StorageKey.EXTENSION_INSTALLED]: true });
  chrome.alarms.create(STEAM_TOKEN_ALARM, { periodInMinutes: STEAM_TOKEN_ALARM_PERIOD_MINUTES });
});

// When the extension is suspended
chrome.runtime.onSuspend.addListener(async () => {
  try {
    console.log("Extension suspended.");
    const stored = await chrome.storage.local.get(StorageKey.STEAM_TOKEN);
    if (stored[StorageKey.STEAM_TOKEN]) {
      await updateExtensionStatus(stored[StorageKey.STEAM_TOKEN].steamID, 0);
    }
  } catch (error) {
    console.error("Error during extension suspension:", error);
  }
});

// Alarm: re-sync the token, and the inventory too if the user opted in via the banner.
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === TRADE_PING_ALARM) pingTradeStatus();
  if (alarm.name === STEAM_TOKEN_ALARM) {
    fetchSteamToken(undefined, { force: true }).then(async (r) => {
      const stored = await chrome.storage.local.get(StorageKey.TRACKING_ENABLED);
      if (r.ok && stored[StorageKey.TRACKING_ENABLED]) pushInventory(undefined, { force: true });
    });
  }
});

// Messages from our own content scripts and popup (banner, auto-fill, listing, profile badge).
registerInternalMessages();

chrome.runtime.onMessageExternal.addListener(
  (
    message: { ping?: boolean; extensionToken?: string; command?:string; type?: string; offerID?: string; tradeID?: string; partnerID?: string; steamID?: string; startAssetID?: string; count?: number },
    sender: chrome.runtime.MessageSender,
    sendResponse: (response: any) => void
  ) => {
    console.log("Received message:", message);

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
        chrome.storage.local.set({ [StorageKey.ZIPIT_AUTH_TOKEN]: message.extensionToken });
      }
      // ONE ping does both jobs: sync the token (forced - the user just logged in, possibly as a
      // different Steam account), then push the inventory so the site's inventory page has data.
      // pushInventory is single-flight and throttled per account, so repeated pings stay cheap.
      (async () => {
        const result = await fetchSteamToken(callerEnv ?? undefined, { force: true });
        const inv = result.ok ? await pushInventory(callerEnv ?? undefined) : null;
        sendResponse({
          success: result.ok,
          tokenUpdated: result.ok,
          inventoryUpdated: inv?.ok ?? false,
          inventoryError: inv && !inv.ok ? inv.error : undefined,
          error: result.error,
          message: "Hello from Chrome Extension!",
        });
      })();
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
  }
);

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

