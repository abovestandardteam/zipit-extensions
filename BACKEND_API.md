# Backend API the extension expects

Base URL: `https://cms.zipit.gg/api` (live) or `https://staging.cms.zipit.gg/api` (staging). The extension picks the one
matching the Zipit site that talked to it. All requests are JSON and sent with `credentials: "include"` (Zipit login cookie).
**These paths and shapes are proposals - the backend must implement them (or tell us the real ones).**

## Already used (existing)
| Method | Path | Body |
|---|---|---|
| POST | `/add_steamloginsecure` | `{ steamloginsecure, steamid, sessionid }` |
| POST | `/extension_status` | `{ extension_status: 0\|1, steamid }` |

## 1. Inventory push - `POST /extension/inventory`
Sent when the user clicks Enable, then every 2 hours.
```json
{ "steamid": "7656...", "complete": true, "total_inventory_count": 120, "fetched_count": 120,
  "missing_count": 0, "pages": 2,
  "contexts": [{ "contextid": "2", "total": 100, "fetched": 100, "pages": 1 }, { "contextid": "16", "total": 20, "fetched": 20, "pages": 1 }],
  "assets": [{ "assetid": "1", "classid": "", "instanceid": "", "contextid": "16", "trade_protected": true }],
  "descriptions": [{ "classid": "", "instanceid": "", "market_hash_name": "", "tradable": 0, "...": "Steam fields" }],
  "asset_properties": [{ "assetid": "1", "contextid": "2", "asset_properties": [{ "propertyid": 2, "float_value": "0.01" }] }] }
```
Store per `steamid`; replace the previous snapshot. `trade_protected: true` = context 16.

## 2. Pending trades - `GET /extension/trades/pending`
Zipit trades of the logged-in user that still need Steam verification (polled every minute while trades exist).
```json
{ "count": 1, "trades": [{ "trade_id": "abc", "state": "pending", "role": "seller", "asset_id": "123456",
  "steam_offer_id": "8019342739", "seller_steam_id": "7656...", "buyer_steam_id": "7656...", "created_at": "2026-11-30T10:00:00Z" }] }
```
`steam_offer_id` may be null until the seller sends the offer. Return `{ "count": 0, "trades": [] }` when none.

## 3. Trade history - `POST /extension/trade-history`
Only Steam trades that contain an asset of a pending trade (matched by `asset_id` or `new_asset_id`).
```json
{ "steamid": "7656...", "history": [{ "steam_trade_id": "999", "steamid_other": "7656...", "time_init": 1764500000,
  "status": 3, "received_assets": [{ "asset_id": "123456", "new_asset_id": "777", "class_id": "1" }], "given_assets": [] }] }
```
`status`: 3 Complete, 4 Failed, 6/7 Rolled back, 10 InEscrow, 11 EscrowRollback (Steam `GetTradeHistory` values).
Use it to mark the trade verified/failed/rolled back; `new_asset_id` is the asset's id after the trade.

## 4. Offer status - `POST /extension/trade-offer-status`
```json
{ "steamid": "7656...", "offers": [{ "offer_id": "8019342739", "state": 3, "steam_trade_id": "999",
  "time_updated": 1764500100, "escrow_end_date": 0, "items_to_give": ["123456"], "items_to_receive": [] }] }
```
`state`: 2 Active, 3 Accepted, 5 Expired, 6 Canceled, 7 Declined, 8 InvalidItems, 11 InEscrow.

## 5. Error report - `POST /extension/trades/{trade_id}/report-error`
`{ "error": "Steam API token is expired (log in to Steam again)." }` - sent for each pending trade when a ping fails.

## 6. Cancel ping - `POST /extension/trades/{trade_id}/cancel-ping`
`{ "offer_id": "8019342739" }` - sent after the extension cancels the Steam offer.
The Zipit site triggers it with the external message `{ command: "cancelTradeOffer", offerID, tradeID }`.

## Identifying the user
Requests carry the Zipit login cookie, so `steamid` in the body must be checked against the logged-in user's linked Steam ID.
