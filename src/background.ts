import { environment } from "./environment";

type SteamAuth = { steamID: string; token: string; sessionID: string; source: string };

function decodeJWTPayload(token: string): { sub?: unknown; exp?: unknown } | null {
  try {
    const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(payload));
  } catch {
    return null;
  }
}

// Load steamcommunity.com first so Steam refreshes an expired login cookie, then read
// steamLoginSecure ("<steamid>%7C%7C<jwt>"). Same flow as csfloat/extension PR #425.
async function getSteamAuth(): Promise<SteamAuth> {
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

async function fetchSteamToken(): Promise<{ ok: boolean; error?: string }> {
  try {
    const auth = await getSteamAuth();
    console.log(`Steam auth read from ${auth.source} for steamID ${auth.steamID}`);

    const req = {
      steamloginsecure: `${auth.steamID}||${auth.token}`,
      steamid: auth.steamID,
      sessionid: auth.sessionID,
    };

    const res = await fetch(`${environment.zipit_base_api_url_live}/add_steamloginsecure`, {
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

    await updateExtensionStatus(auth.steamID, 1);

    chrome.storage.local.set({
      steamToken: {
        token: auth.token,
        steamID: auth.steamID,
      },
      steamSessionID: auth.sessionID,
    }, () => {
      console.log(`Steam token, ID, and sessionID saved.`);
    });
    return { ok: true };
  } catch (error) {
    console.error("Error fetching Steam token:", error);
    return { ok: false, error: String((error as Error)?.message || error) };
  }
}

async function updateExtensionStatus(steamID: any, status: any) {
  try {
    const req = { extension_status: status, steamid: steamID };
    const res = await fetch(`${environment.zipit_base_api_url_live}/extension_status`, {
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

// Run the function when the extension starts
fetchSteamToken();

// Create an alarm to fetch the token every 24 hours (86400 seconds)
// Event listener for extension install (onInstalled)
chrome.runtime.onInstalled.addListener(async () => {
  chrome.storage.local.set({ extensionInstalled: true });
  chrome.alarms.create("fetchSteamTokenAlarm", {
    // periodInMinutes: 1440, // 24 hours
    periodInMinutes: 10,
  });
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
    fetchSteamToken();
  }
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

// Reads the logged-in user's CS2 inventory straight from Steam's Web API (same approach as csfloat/extension).
async function fetchSteamInventory(expectedSteamID?: string, startAssetID?: string, count = 5000) {
  const auth = await getSteamAuth();
  if (expectedSteamID && expectedSteamID !== auth.steamID) {
    throw new Error("User is not logged into the expected Steam account");
  }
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

  const resp = await fetch(
    `https://api.steampowered.com/IEconService/GetInventoryItemsWithDescriptions/v1/?${params}`
  );
  if (!resp.ok) throw new Error(`Steam inventory request failed (HTTP ${resp.status})`);
  const body = await resp.json().catch(() => null);
  if (!body?.response) throw new Error("Invalid response from Steam API");
  return body.response; // { assets, descriptions, asset_properties, last_assetid, total_inventory_count }
}

chrome.runtime.onMessageExternal.addListener(
  (
    message: { ping?: boolean , command?:string; type?: string; offerID?: string; partnerID?: string; steamID?: string; startAssetID?: string; count?: number },
    sender: chrome.runtime.MessageSender,
    sendResponse: (response: any) => void
  ) => {
    console.log("Received message:", message);

    if (message.command === "fetchInventory") {
      // The token can read the user's inventory, so only our own site may ask for it.
      if (!isTrustedOrigin(sender.origin)) {
        sendResponse({ success: false, error: "Untrusted origin" });
        return false;
      }
      fetchSteamInventory(message.steamID, message.startAssetID, message.count)
        .then((data) => sendResponse({ success: true, data }))
        .catch((err) => sendResponse({ success: false, error: String(err?.message || err) }));
      return true;
    }

    if (message.ping) {
      // Reply only after the token has been pushed to the backend, so the page can safely continue.
      fetchSteamToken().then((result) =>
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

