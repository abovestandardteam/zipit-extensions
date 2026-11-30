import { ZipitEnv, apiUrl, envFromOrigin, getActiveEnv, setActiveEnv } from "./environment";
import { getSteamAuth, assertExpectedAccount, fetchAllSteamInventory, fetchSteamInventory } from "./steam";

// So you can always answer "is it even trying?" from chrome.storage.local without having to
// catch the service worker console at the right moment:
//   chrome.storage.local.get("steamTokenSyncDebug", console.log)
async function recordSyncAttempt(result: { ok: boolean; error?: string }) {
  await chrome.storage.local.set({
    steamTokenSyncDebug: {
      lastAttemptAt: new Date().toISOString(),
      ok: result.ok,
      error: result.error ?? null,
    },
  });
}

async function fetchSteamToken(env?: ZipitEnv): Promise<{ ok: boolean; error?: string }> {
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
      steamToken: {
        token: auth.token,
        steamID: auth.steamID,
      },
      steamSessionID: auth.sessionID,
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

// Pushes the user's full CS2 inventory (contexts 2 + 16) to the Zipit backend.
// Endpoint contract (backend to implement): POST {api}/extension/inventory, JSON body =
//   { steamid, complete, total_inventory_count, fetched_count, missing_count, pages, contexts,
//     assets, descriptions, asset_properties }
// The Steam token is NOT part of this payload.
const INVENTORY_PUSH_PATH = "/extension/inventory";

async function pushInventory(env?: ZipitEnv): Promise<{ ok: boolean; error?: string; fetched?: number }> {
  try {
    env = env ?? (await getActiveEnv());
    const { steamToken } = await chrome.storage.local.get("steamToken");
    const inventory = await fetchAllSteamInventory(steamToken?.steamID);
    const steamID = steamToken?.steamID ?? (await getSteamAuth()).steamID;

    const res = await fetch(`${apiUrl(env)}${INVENTORY_PUSH_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ steamid: steamID, ...inventory }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`Inventory push failed (HTTP ${res.status})`);

    const result = { ok: true, fetched: inventory.fetched_count };
    await chrome.storage.local.set({
      inventoryPushDebug: {
        at: new Date().toISOString(), ok: true, env, complete: inventory.complete,
        fetched: inventory.fetched_count, missing: inventory.missing_count, response: body?.status ?? null,
      },
    });
    return result;
  } catch (error) {
    const msg = String((error as Error)?.message || error);
    console.error("Error pushing inventory:", error);
    await chrome.storage.local.set({ inventoryPushDebug: { at: new Date().toISOString(), ok: false, error: msg } });
    return { ok: false, error: msg };
  }
}

async function updateExtensionStatus(steamID: any, status: any, env?: ZipitEnv) {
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

const STEAM_TOKEN_ALARM_PERIOD_MINUTES = 120; // every 2 hours

// Re-creating an existing alarm just resets its schedule, so this is safe to call on every
// service worker start - not only on install/update - in case the alarm was ever missed
// (e.g. this build was loaded before this alarm existed, or Chrome skipped onInstalled).
chrome.alarms.create("fetchSteamTokenAlarm", { periodInMinutes: STEAM_TOKEN_ALARM_PERIOD_MINUTES });

// Run the function when the extension starts
fetchSteamToken();

chrome.runtime.onInstalled.addListener(async () => {
  chrome.storage.local.set({ extensionInstalled: true });
  chrome.alarms.create("fetchSteamTokenAlarm", { periodInMinutes: STEAM_TOKEN_ALARM_PERIOD_MINUTES });
});

// When the extension is suspended
chrome.runtime.onSuspend.addListener(async () => {
  try {
    console.log("Extension suspended.");
    const storedData = await chrome.storage.local.get("steamToken");
    if (storedData.steamToken) {
      await updateExtensionStatus(storedData.steamToken.steamID, 0);
    }
  } catch (error) {
    console.error("Error during extension suspension:", error);
  }
});

// Listen for the alarm and fetch the token
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "fetchSteamTokenAlarm") {
    fetchSteamToken().then(async (r) => {
      const { zipitTrackingEnabled } = await chrome.storage.local.get("zipitTrackingEnabled");
      if (r.ok && zipitTrackingEnabled) pushInventory();
    });
  }
});

// Opt-in from the banner injected on steamcommunity.com/*/tradeoffers (see trade-banner.ts).
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== "ZIPIT_ENABLE_TRACKING") return false;
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith("https://steamcommunity.com/")) {
    sendResponse({ ok: false, error: "Untrusted sender" });
    return false;
  }
  fetchSteamToken().then(async (result) => {
    if (!result.ok) return sendResponse(result);
    await chrome.storage.local.set({ zipitTrackingEnabled: true });
    const inv = await pushInventory();
    sendResponse(inv.ok ? { ok: true } : { ok: false, error: `Inventory sync failed: ${inv.error}` });
  });
  return true;
});

function isTrustedOrigin(origin?: string): boolean {
  if (!origin) return false;
  try {
    const { hostname, protocol } = new URL(origin);
    return (
      (protocol === "https:" && (hostname === "zipit.gg" || hostname.endsWith(".zipit.gg"))) ||
      origin === "http://localhost:3000"
    );
  } catch {
    return false;
  }
}

chrome.runtime.onMessageExternal.addListener(
  (
    message: { ping?: boolean , command?:string; type?: string; offerID?: string; partnerID?: string; steamID?: string; startAssetID?: string; count?: number },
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
      fetchSteamToken(callerEnv ?? undefined).then((result) =>
        sendResponse({ success: result.ok, tokenUpdated: result.ok, error: result.error, message: "Hello from Chrome Extension!" })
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

