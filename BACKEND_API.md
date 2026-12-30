# Zipit Extension - Backend Integration Guide

Audience: backend developers implementing the API the browser extension calls.
Status: **the paths and shapes under "Proposed" are what the extension code calls today. The backend must implement them
(or tell the extension team the real ones - each path is defined in one place in the code, see section 10).**

---

## 1. Overview

The extension runs in the user's browser, reads Steam data with the user's own Steam login, and reports a **minimal,
filtered** subset to the Zipit backend so trades can be verified.

```
 Zipit site ──(external msg)──► Extension ──(Steam Web API, user's token)──► Steam
                                    │
                                    └──(JSON, Zipit login cookie)──► Zipit backend  (this document)
```

What the extension reads from Steam: inventory (CS2, contexts 2 and 16), trade history, trade offers.
What it sends to the backend: the Steam login token (existing), the inventory snapshot, only the trades/offers that
involve an asset of a **pending Zipit trade**, status, and error reports.

## 2. Environments

| Environment | API base | Site that selects it |
|---|---|---|
| Live | `https://cms.zipit.gg/api` | `zipit.gg`, `cms.zipit.gg` |
| Staging | `https://staging.cms.zipit.gg/api` | `staging.zipit.gg`, `staging.cms.zipit.gg`, any other `*.zipit.gg`, `http://localhost:3000` |

One extension build serves both. When a Zipit site messages the extension, the extension remembers which environment that
site belongs to and sends all later calls (including background timers) to that API. Default before any site has
messaged the extension: **live**. The extension does not send to both at once.

## 3. Common rules for every request

- Method/body: JSON, `Content-Type: application/json`.
- Auth: the browser sends the user's Zipit login cookie (`credentials: "include"`) for all endpoints marked **cookie**.
  The legacy `add_steamloginsecure` / `extension_status` calls send no cookie requirement (they carry the `steamid`).
- **The backend must verify that the `steamid` in the body belongs to the logged-in Zipit user.** The extension is
  user-controlled code; never trust `steamid` on its own.
- Success: HTTP 2xx with a JSON body. The extension treats any non-2xx as failure and (for trade pings) reports it via
  the error-report endpoint. Responses to POSTs are not read, except where noted.
- Idempotency: the extension re-sends the same data on every ping (every minute while trades are pending). **All POST
  endpoints must be idempotent** (upsert by `steam_trade_id` / `offer_id` / `steamid`).
- Request size: inventory snapshots can be several MB for large inventories. Allow >= 20 MB on that route.
- CORS is not needed: the extension calls the API from its background worker with host permission for `*.zipit.gg`.

## 4. Lifecycle: when each call happens

| # | Trigger | What the extension does |
|---|---|---|
| A | Zipit site sends `{ ping: true }` to the extension | Syncs the Steam token, then replies to the site. Also sets the active environment from the site's origin. |
| B | Extension start / browser start | Syncs the Steam token (call 5.1). |
| C | Every **120 minutes** (alarm `fetchSteamTokenAlarm`) | Syncs the token. If the user opted in (clicked Enable) also pushes the inventory (5.3). |
| D | User clicks **Enable** on steamcommunity.com/.../tradeoffers | Asks once for the browser permission `*.steampowered.com` (Chrome), syncs token, saves opt-in, starts the trade ping alarm, pushes inventory. Shows an error on the page if any step fails. |
| E | Every **1 minute** (alarm `zipitTradePingAlarm`, only after opt-in) | Trade ping (section 6). |
| F | Service worker wake-up, if last trade ping > **3 minutes** ago (only after opt-in) | Trade ping. Covers users who open the device briefly. |
| G | Browser/extension suspend | Sends `extension_status = 0` (5.2). |
| H | Zipit site sends `{ command: "cancelTradeOffer", offerID, tradeID }` | Cancels the Steam offer, then calls 5.8. |

Trade ping and inventory push run **only after the user opted in** via Enable. Token sync (A, B, C) runs for everyone.

## 5. Endpoints

### 5.1 `POST /add_steamloginsecure` (existing)
Stores the user's Steam web token. Called on A, B, C, D and from the popup.
```json
{ "steamloginsecure": "7656...||<jwt>", "steamid": "7656...", "sessionid": "<steam sessionid cookie>" }
```
Response must be `{ "status": "success" }` - **the extension treats any other value as failure.**

### 5.2 `POST /extension_status` (existing, cookie)
```json
{ "extension_status": 1, "steamid": "7656..." }
```
`1` after a successful token sync, `0` when the extension is suspended. Response is logged only.

### 5.3 `POST /extension/inventory` (proposed, cookie)
Full CS2 inventory snapshot. Sent on D and then every 2 hours (C).
```json
{
  "steamid": "7656...",
  "complete": true,
  "total_inventory_count": 120,
  "fetched_count": 120,
  "missing_count": 0,
  "pages": 2,
  "contexts": [
    { "contextid": "2",  "total": 100, "fetched": 100, "pages": 1 },
    { "contextid": "16", "total": 20,  "fetched": 20,  "pages": 1, "error": null }
  ],
  "assets": [
    { "assetid": "123", "classid": "1", "instanceid": "0", "amount": "1", "contextid": "16", "trade_protected": true }
  ],
  "descriptions": [
    { "classid": "1", "instanceid": "0", "market_hash_name": "P90 | ...", "tradable": 0, "marketable": 1, "tags": [], "descriptions": [] }
  ],
  "asset_properties": [
    { "assetid": "123", "contextid": "2", "asset_properties": [ { "propertyid": 2, "float_value": "0.0123" } ] }
  ]
}
```
| Field | Meaning |
|---|---|
| `complete` | `false` if any context errored or items are missing - **do not delete items from the DB when `false`**. |
| `contextid` | `"2"` main inventory, `"16"` trade-protected items (`trade_protected: true`). |
| `assets` | Unique per (`contextid`, `assetid`). |
| `descriptions` | Steam item descriptions, join to assets by (`classid`, `instanceid`). |
| `asset_properties` | `propertyid 2` = float, `6` = inspect link (Steam values). |
| `contexts[].error` | Present when that context failed; the other context is still valid. |

Backend: replace the stored snapshot for `steamid`. If `complete=false`, only upsert, do not delete.

### 5.4 `GET /extension/trades/pending` (proposed, cookie)
Zipit trades of the logged-in user that still need Steam verification. This drives everything in section 6.
```json
{
  "count": 1,
  "trades": [
    {
      "trade_id": "abc123",
      "state": "pending",
      "role": "seller",
      "asset_id": "123456",
      "steam_offer_id": "8019342739",
      "seller_steam_id": "7656...",
      "buyer_steam_id": "7656...",
      "created_at": "2026-11-30T10:00:00Z"
    }
  ]
}
```
| Field | Notes |
|---|---|
| `role` | The logged-in user's role in this trade. |
| `asset_id` | The CS2 asset being traded (string). Used to filter Steam data - **must be the asset id the seller owns before the trade.** |
| `steam_offer_id` | `null` until the seller has sent the Steam offer. |
| `state` | Backend's own state, informational. |

Return `{ "count": 0, "trades": [] }` when nothing is pending - the extension then makes **no Steam calls** at all.
Include only trades that still need verification (e.g. queued, pending, awaiting confirmation); once verified or
closed, drop them so the extension stops polling.

### 5.5 `POST /extension/trade-history` (proposed, cookie)
Steam trade-history entries that contain an asset of a pending trade (matched on `asset_id` **or** `new_asset_id`).
Nothing else from the user's history is sent.
```json
{
  "steamid": "7656...",
  "history": [
    {
      "steam_trade_id": "999",
      "steamid_other": "7656...",
      "time_init": 1764500000,
      "status": 3,
      "received_assets": [ { "asset_id": "123456", "new_asset_id": "777", "class_id": "1" } ],
      "given_assets": []
    }
  ]
}
```
`status` (Steam `GetTradeHistory`):

| Value | Name | Suggested backend meaning |
|---|---|---|
| 3 | Complete | Trade happened - **verified**. New asset id = `new_asset_id`. |
| 4 | Failed | Trade failed. |
| 5, 6, 7 | Rollback (support) | Trade was reversed. |
| 8, 9 | RollbackFailed / Abandoned | Reversal problem, review manually. |
| 10 | InEscrow | Held until the escrow date. |
| 11 | EscrowRollback | Reversed during escrow. |
| 0, 1, 2 | Init / PreCommitted / Committed | In progress. |

Matching tip: a received asset gets a **new** asset id after the trade; match the Zipit trade by `asset_id` (before) and
store `new_asset_id` (after).

### 5.6 `POST /extension/trade-offer-status` (proposed, cookie)
Sent/received Steam offers (last 7 days) that reference a pending trade's `steam_offer_id` or `asset_id`.
```json
{
  "steamid": "7656...",
  "offers": [
    {
      "offer_id": "8019342739",
      "state": 3,
      "steam_trade_id": "999",
      "time_updated": 1764500100,
      "escrow_end_date": 0,
      "items_to_give": ["123456"],
      "items_to_receive": []
    }
  ]
}
```
`state` (Steam `trade_offer_state`):

| Value | Name | Suggested meaning |
|---|---|---|
| 2 | Active | Offer sent, waiting for the buyer. |
| 3 | Accepted | Buyer accepted (confirm via trade history). |
| 5 | Expired | Offer expired. |
| 6 | Canceled | Seller cancelled. |
| 7 | Declined | Buyer declined. |
| 8 | InvalidItems | Items no longer available. |
| 9 | CreatedNeedsConfirmation | Seller must confirm in Steam Guard. |
| 10 | CanceledBySecondFactor | Not confirmed in time. |
| 11 | InEscrow | Accepted, held in escrow until `escrow_end_date` (unix seconds, `0` = none). |

`steam_trade_id` exists once accepted; join it to the history entry (5.5).

### 5.7 `POST /extension/trades/{trade_id}/report-error` (proposed, cookie)
Sent for **each pending trade** when a trade ping fails (e.g. Steam token expired, Steam down, backend error).
```json
{ "error": "Steam web API token is expired (log in to Steam again)." }
```
Use it to show "verification delayed" and alert support. The extension retries on the next minute automatically.

### 5.8 `POST /extension/trades/{trade_id}/cancel-ping` (proposed, cookie)
Sent after the extension has cancelled the Steam offer on the user's request (trigger H).
```json
{ "offer_id": "8019342739" }
```
Mark the trade as cancelled by the seller.

### 5.9 `/extension/listings` (bearer token)
Used by the **Sell on Zipit** button on the Steam inventory page. Implemented in `ExtensionListingController`.
All prices are whole **EUR cents**.

**`GET /extension/listings`** - active listings, for "On Zipit: €X". `shop_id` is null when the user's shop is off.
```json
{ "status": "success", "currency": "EUR", "fee_percent": 2, "shop_id": "abc",
  "listings": [ { "listing_id": "<m_uid>", "asset_id": "123456", "price_cents": 1250, "type": "buy_now", "private": false } ] }
```
**`GET /extension/listings/quote?asset_id=123456`** - what the popup shows first. `recommended_price_cents` is null without
a market price; `listing` is set when the item is already listed.
```json
{ "status": "success", "currency": "EUR", "fee_percent": 2, "recommended_price_cents": 1234, "listing": null }
```
On `ITEM_NOT_FOUND` the extension pushes the inventory (5.3) once and asks again.

**`POST /extension/listings`** - `type` is `buy_now` or `auction`; Auctions are always public and have an `auction_type`:
`regular` with `duration_days` (1-8), or `lighting` (60 minutes, no `duration_days`).
```json
{ "steamid": "7656...", "asset_id": "123456", "type": "auction", "price_cents": 1250, "private": false,
  "auction_type": "regular", "duration_days": 7 }
```
Returns `{ "status": "success", "listing": { ...as above } }`. Errors are non-2xx with
`{ "status": "error", "code": "...", "error": "message shown to the user" }`. Codes: `UNAUTHORIZED`, `ACCOUNT_MISMATCH`,
`BLOCKED`, `SETUP_REQUIRED`, `INVALID_*`, `ITEM_NOT_FOUND`, `ALREADY_LISTED`, `NOT_SELLABLE`.

### 5.10 `GET /extension/profiles/{steamid64}` (proposed, cookie)
Reputation badge shown on a Steam profile page (`steamcommunity.com/id/...`). Called for **any** profile the logged-in
user visits, so return only public data. Return 404 for unknown users (the extension then shows nothing).
```json
{ "verified_trades": 42, "reversed_trades": 1, "joined_at": "2025-03-01T00:00:00Z", "flagged": false,
  "profile_url": "https://zipit.gg/user/7656..." }
```
`flagged: true` shows a red warning. Rate-limit this route; it can be hit on every profile view.

### 5.11 Trade offer auto-fill (no new endpoint)
On `steamcommunity.com/tradeoffer/new/?partner=<accountid>` the extension calls **5.4 pending trades**, keeps trades where
`role = "seller"`, `buyer_steam_id` equals the partner and `state` is `queued` or `pending`, and auto-selects each
`asset_id` in the user's CS2 inventory (context 2). Make sure `buyer_steam_id` is the 17-digit SteamID64.

## 6. The trade ping (every minute, after opt-in)

```
1. GET  /extension/trades/pending                (5.4)        - none? stop (no Steam calls)
2. Read Steam: IEconService/GetTradeHistory  (max 50 trades, include_failed)
3. Read Steam: IEconService/GetTradeOffers   (sent + received, last 7 days)
4. Filter both to assets / offer ids of pending trades
5. POST /extension/trade-history           (5.5)  - only if something matched
6. POST /extension/trade-offer-status      (5.6)  - only if something matched
   any step failing -> POST /extension/trades/{id}/report-error (5.7) for every pending trade
```
Consequences for the backend:
- Expect the same entries **every minute** until the trade leaves the pending list - deduplicate.
- The extension sends nothing when no trade matches, so silence is normal for an offer not yet sent.
- To stop the polling for a trade, stop returning it in 5.4.
- Typical verified flow: 5.6 `state=2` -> `state=3` (+`steam_trade_id`) -> 5.5 `status=3` -> mark verified -> drop from 5.4.
- Failure flows: `state` 6/7/5/8/10 (5.6) or `status` 4/5-9/11 (5.5).

## 7. Messages the Zipit site can send to the extension

Sent with `chrome.runtime.sendMessage(EXTENSION_ID, message, callback)`. The extension only answers pages on
`https://zipit.gg`, `https://*.zipit.gg` and `http://localhost:3000`; any other origin gets `{ success: false, error: "Untrusted origin" }`.

| Message | Response | Purpose |
|---|---|---|
| `{ ping: true }` | `{ success, tokenUpdated, error?, message }` | Syncs the token to the backend **before** replying, so the site can continue safely. Also selects live/staging. |
| `{ command: "fetchAllInventory", steamID? }` | `{ success, data }` | Full inventory (both contexts) returned to the page. `data` has the same shape as 5.3 without `steamid`. Fails if `steamID` differs from the logged-in Steam account. |
| `{ command: "fetchInventory", steamID?, startAssetID?, count? }` | `{ success, data }` | One page of the main inventory. |
| `{ command: "startAccept", offerID, partnerID }` | `{ success: true }` | Opens the Steam offer page and auto-accepts it (buyer side). |
| `{ command: "cancelTradeOffer", offerID, tradeID? }` | `{ success, error? }` | Cancels the user's Steam offer; calls 5.8 when `tradeID` is given. |

## 8. Privacy and security notes

- The Steam token (`steamloginsecure`) **is uploaded to the backend** (5.1). It can read the user's inventory and trade
  data, so store it encrypted, restrict access, never log it, and delete it when the user disconnects.
- Trade data is filtered on the device to pending Zipit trades only. Do not request broader history.
- Verify `steamid` against the logged-in user on every endpoint (section 3).
- Users should be told this in the Enable banner / terms: the extension reads their Steam inventory and trades.

## 9. Debugging

In the extension's service worker console (chrome://extensions -> Inspect views):

```js
chrome.storage.local.get("steamTokenSyncDebug", console.log)   // last token sync: time, ok, error
chrome.storage.local.get("inventoryPushDebug", console.log)    // last inventory push: env, counts, error
chrome.storage.local.get("zipitTradePingDebug", console.log)   // last trade ping: pending, history sent, offers sent, error
chrome.storage.local.get("zipitEnv", console.log)              // "live" | "staging"
chrome.storage.local.get("zipitTrackingEnabled", console.log)  // user clicked Enable
```

## 10. Where each path is defined in the extension (to change a path/shape)

| Item | File |
|---|---|
| Token sync, extension status, 2h alarm | `src/lib/alarms/steam_token.ts` |
| Inventory push (`/extension/inventory`) | `src/lib/services/inventory_push.ts` |
| Trade ping orchestration, 1 min alarm, wake-up check | `src/lib/alarms/trade_ping.ts` |
| Trade history filter and send | `src/lib/alarms/trade_history.ts` |
| Offer state filter and send | `src/lib/alarms/offer_state.ts` |
| Error report | `src/lib/alarms/error_report.ts` |
| Cancel offer + cancel ping | `src/lib/bridge/handlers/cancel_trade_offer.ts` |
| List item | `src/lib/bridge/handlers/list_item.ts`, UI `src/lib/components/inventory/list_item_modal.ts` |
| Profile reputation | `src/lib/bridge/handlers/fetch_profile.ts`, UI `src/lib/components/profile/trust_badge.ts` |
| Auto-fill | `src/lib/page_scripts/trade_offer.ts` (+ `trade_offer_page.ts` in page context) |
| Enable/disable tracking (banner and popup) | `src/lib/services/tracking.ts`, `src/lib/bridge/internal_messages.ts` |
| Steam trade history / offers calls | `src/lib/services/steam_trades.ts` |
| Backend caller (base URL, cookie) | `src/lib/services/zipit_api.ts` |
| Live/staging selection | `src/environment.ts` |
| Message handling from the site | `src/background.ts` |

## 11. Open questions for the backend team

1. Confirm or replace the proposed paths in 5.3 - 5.8.
2. How is a pending trade's `asset_id` guaranteed to be the pre-trade asset id? (Needed for matching.)
3. Do you want `buyer`-role trades verified by the extension too, or seller only?
4. Retention: how long is the inventory snapshot and the Steam token kept?
