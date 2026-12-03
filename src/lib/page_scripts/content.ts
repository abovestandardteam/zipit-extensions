// Page -> extension bridge (needed on Firefox, where a web page cannot message the extension directly).
// The page posts { type: "ZIPIT_EXT_REQUEST", id, payload }; the reply comes back as { type: "ZIPIT_EXT_RESPONSE", id, response }.
// The background worker decides who is trusted from the real page URL, not from anything in the message.
window.addEventListener("message", (event: MessageEvent) => {
  if (event.source !== window || event.origin !== window.location.origin) return;
  const d = event.data;
  if (d?.type !== "ZIPIT_EXT_REQUEST" || typeof d.id !== "string") return;
  const reply = (response: unknown) =>
    window.postMessage({ type: "ZIPIT_EXT_RESPONSE", id: d.id, response }, window.location.origin);
  try {
    chrome.runtime.sendMessage({ type: "ZIPIT_SITE_MESSAGE", payload: d.payload }, (response) => {
      if (chrome.runtime.lastError) return reply({ success: false, error: chrome.runtime.lastError.message });
      reply(response);
    });
  } catch (e) {
    reply({ success: false, error: String((e as Error)?.message || e) });
  }
});

window.addEventListener("message", (event:any) => {
  if (event.data?.type === "CHECK_IF_ZIPIT_MARKET_EXTENSION") {
    // Ensure the request is coming from an allowed origin
    // const allowedOrigins = [
    //   "https://zipit.gg",
    //   "http://localhost:3000/inventory",
    //   "https://staging.zipit.gg",
    //   "https://cms.zipit.gg",
    //   "https://staging.cms.zipit.gg",
    // ];

    // if (!allowedOrigins.includes(event.origin)) {
    //   console.warn("Blocked message from unauthorized origin:", event.origin);
    //   return;
    // }

    // Respond to the webpage
    // window.postMessage (not event.source) so the reply also reaches the page from Firefox's content-script sandbox.
    window.postMessage({ extensionDetected: true }, window.location.origin);
  }
});

// Announce on load too, in case the page's listener was added after (or before) its own check message.
window.postMessage({ extensionDetected: true }, window.location.origin);

const urlParams = new URLSearchParams(window.location.search);
if (urlParams.get('zipit_trader_accept') === 'true') {
  const offerID = window.location.pathname.split('/')[2];
  const partnerID = urlParams.get('partner');

  const acceptInterval = setInterval(() => {
    acceptOffer(offerID, partnerID).then(() => {
      clearInterval(acceptInterval);
      window.close();
    });
  }, 2000);
}

function acceptOffer(offerID, partnerID) {
  return new Promise((resolve, reject) => {
    chrome.storage.local.get(['steamSessionID'], ({ steamSessionID }) => {
      const myHeaders = new Headers();
      myHeaders.append('Content-Type', 'application/x-www-form-urlencoded; charset=UTF-8');

      const request = new Request(`https://steamcommunity.com/tradeoffer/${offerID}/accept`, {
        method: 'POST',
        headers: myHeaders,
        referrer: `https://steamcommunity.com/tradeoffer/${offerID}/`,
        body: `sessionid=${steamSessionID}&serverid=1&tradeofferid=${offerID}&partner=${partnerID}&captcha=`
      });

      fetch(request)
        .then(response => {
          if (!response.ok) {
            console.log(`Error code: ${response.status}`);
            reject({ status: response.status });
          } else {
            return response.json();
          }
        })
        .then(resolve)
        .catch(reject);
    });
  });
}
