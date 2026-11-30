# Backend Setup Guide - building the API from scratch

Audience: the developer who will build the Zipit backend side of the extension.
Companion to [BACKEND_API.md](BACKEND_API.md), which is the reference for every request and response.
**Read this first**: it says what to build, in which order, and how to test it.

The examples use **Node.js + Express + PostgreSQL** because that is a common stack. The design does not depend on it -
translate the SQL and handlers to whatever your backend uses (Laravel, Django, Strapi, ...).

---

## 1. What you are building

The extension already works on the browser side. The backend must do 4 jobs:

| Job | What it means |
|---|---|
| **Store** | Save the user's Steam token and inventory snapshot. |
| **Tell** | Tell the extension which Zipit trades are waiting for verification (`GET /extension/trades/pending`). |
| **Verify** | Receive the Steam trade history / offer states the extension finds and decide: verified, failed, reversed. |
| **Alert** | Receive error reports so you know when verification is delayed. |

Without the backend, the extension still syncs nothing and the **Enable** button on the Steam page will show
"Inventory sync failed (HTTP 404)". That is expected until step 6 below is done.

## 2. Build order (do it in this order)

| Step | Build | Why first |
|---|---|---|
| 1 | Database tables (section 4) | Everything stores into them. |
| 2 | Auth middleware (section 5) | Every endpoint needs the logged-in user. |
| 3 | Check/finish the two existing endpoints (`add_steamloginsecure`, `extension_status`) | They already exist; confirm they behave as section 6.1 says. |
| 4 | `GET /extension/trades/pending` | Lets the extension start; trivially testable with curl. |
| 5 | `POST /extension/trade-history` + `POST /extension/trade-offer-status` + the verification logic (section 7) | The core feature. |
| 6 | `POST /extension/inventory` | Enable button needs it to succeed. |
| 7 | `report-error` and `cancel-ping` | Small, finish last. |
| 8 | Deploy to **staging**, test with the extension (section 9), then live | The extension talks to staging from `staging.zipit.gg`. |

## 3. Architecture

```
 Browser                                  Zipit backend                      Database
 ┌────────────────────┐   cookie auth     ┌───────────────────────┐        ┌───────────┐
 │ Extension           │ ───────────────► │ /extension/* routes    │ ─────► │ trades    │
 │  - reads Steam      │ ◄─────────────── │ verification service   │ ◄───── │ offers    │
 │  - filters data     │   pending trades │ (7. state machine)     │        │ history   │
 └────────────────────┘                   └───────────────────────┘        │ inventory │
                                                                            │ tokens    │
                                                                            └───────────┘
```
The backend never calls Steam for this feature - the extension does, with the user's own token, and sends results.
That is also why `steamid` in every body **must be checked** (section 5).

## 4. Database

PostgreSQL. Column names are suggestions; keep the meaning.

```sql
-- 4.1 One row per user who installed the extension. steam token is secret.
CREATE TABLE extension_accounts (
  user_id            BIGINT PRIMARY KEY REFERENCES users(id),  -- your existing users table
  steam_id           TEXT NOT NULL UNIQUE,
  steam_login_secure TEXT,            -- ENCRYPT at rest (e.g. AES-GCM with a key from env/KMS)
  steam_session_id   TEXT,
  extension_status   SMALLINT NOT NULL DEFAULT 0,   -- 1 = extension online
  token_updated_at   TIMESTAMPTZ,
  tracking_enabled   BOOLEAN NOT NULL DEFAULT FALSE -- set true on first inventory push
);

-- 4.2 Inventory snapshot (replace per user on each complete push).
CREATE TABLE inventory_items (
  steam_id         TEXT NOT NULL,
  asset_id         TEXT NOT NULL,
  context_id       SMALLINT NOT NULL,        -- 2 main, 16 trade-protected
  trade_protected  BOOLEAN NOT NULL DEFAULT FALSE,
  class_id         TEXT, instance_id TEXT,
  market_hash_name TEXT,
  tradable         BOOLEAN,
  float_value      NUMERIC,                  -- from asset_properties propertyid 2
  properties       JSONB,                    -- raw asset_properties
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (steam_id, context_id, asset_id)
);

-- 4.3 Your existing Zipit trade table needs at least these columns (add what is missing):
--   id, seller_user_id, buyer_user_id, asset_id (pre-trade asset), steam_offer_id (nullable),
--   state, verified_at, new_asset_id, created_at
-- state values suggested: 'queued' | 'pending' | 'verified' | 'failed' | 'cancelled' | 'reversed'
ALTER TABLE trades
  ADD COLUMN IF NOT EXISTS steam_offer_id TEXT,
  ADD COLUMN IF NOT EXISTS steam_trade_id TEXT,
  ADD COLUMN IF NOT EXISTS new_asset_id   TEXT,
  ADD COLUMN IF NOT EXISTS steam_offer_state SMALLINT,
  ADD COLUMN IF NOT EXISTS steam_trade_status SMALLINT,
  ADD COLUMN IF NOT EXISTS escrow_end_date TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_extension_ping TIMESTAMPTZ;

-- 4.4 Raw evidence, kept for disputes (idempotent upserts).
CREATE TABLE steam_trade_history (
  steam_trade_id TEXT PRIMARY KEY,
  reporter_steam_id TEXT NOT NULL,
  steamid_other  TEXT,
  time_init      TIMESTAMPTZ,
  status         SMALLINT NOT NULL,
  received_assets JSONB NOT NULL,
  given_assets    JSONB NOT NULL,
  first_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE steam_trade_offers (
  offer_id TEXT PRIMARY KEY,
  reporter_steam_id TEXT NOT NULL,
  state SMALLINT NOT NULL,
  steam_trade_id TEXT,
  escrow_end_date TIMESTAMPTZ,
  items_to_give JSONB NOT NULL,
  items_to_receive JSONB NOT NULL,
  time_updated TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 4.5 Extension errors.
CREATE TABLE trade_errors (
  id BIGSERIAL PRIMARY KEY,
  trade_id BIGINT NOT NULL REFERENCES trades(id),
  reporter_user_id BIGINT NOT NULL,
  error TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON trade_errors (trade_id, created_at DESC);
```

## 5. Authentication and the `steamid` check

Every `/extension/*` route needs the logged-in Zipit user (cookie session you already use). Then link it to the Steam
ID:

```js
// middleware: loads req.user and req.account, rejects mismatched steamid
async function requireExtensionUser(req, res, next) {
  if (!req.user) return res.status(401).json({ status: 'error', error: 'not logged in' });
  const acc = await db.oneOrNone('SELECT * FROM extension_accounts WHERE user_id = $1', [req.user.id]);
  // Prefer the Steam ID your site already linked to the user (user.steam_id). Do not trust the body.
  const linkedSteamId = req.user.steam_id ?? acc?.steam_id;
  if (!linkedSteamId) return res.status(403).json({ status: 'error', error: 'no steam account linked' });
  if (req.body?.steamid && req.body.steamid !== linkedSteamId)
    return res.status(403).json({ status: 'error', error: 'steamid does not match logged in user' });
  req.steamId = linkedSteamId;
  next();
}
```
Also:
- CORS is **not** needed (the extension calls from its background worker).
- The extension calls `cms.zipit.gg` from a different origin; whether your session cookie is attached depends on its
  `SameSite` setting - see section 11, question 1, and test it first on staging.

## 6. Endpoint implementations

All handlers use `requireExtensionUser`. `db` is any promise-based Postgres client (pg-promise style).

### 6.1 Existing endpoints - what they must do

```js
// POST /add_steamloginsecure   body { steamloginsecure, steamid, sessionid }
app.post('/add_steamloginsecure', async (req, res) => {
  const { steamloginsecure, steamid, sessionid } = req.body;
  // Validate: steamloginsecure looks like "<steamid>||<jwt>" and the prefix equals steamid
  if (!steamloginsecure?.startsWith(`${steamid}||`)) return res.status(400).json({ status: 'error' });
  await db.none(
    `INSERT INTO extension_accounts (user_id, steam_id, steam_login_secure, steam_session_id, token_updated_at)
     VALUES ($1,$2,$3,$4, now())
     ON CONFLICT (user_id) DO UPDATE SET steam_id=$2, steam_login_secure=$3, steam_session_id=$4, token_updated_at=now()`,
    [req.user.id, steamid, encrypt(steamloginsecure), sessionid]);
  res.json({ status: 'success' });   // the extension requires EXACTLY status: "success"
});

// POST /extension_status   body { extension_status: 0|1, steamid }
app.post('/extension_status', requireExtensionUser, async (req, res) => {
  await db.none('UPDATE extension_accounts SET extension_status=$1 WHERE user_id=$2', [req.body.extension_status, req.user.id]);
  res.json({ status: 'success' });
});
```

### 6.2 `GET /extension/trades/pending`

```js
app.get('/extension/trades/pending', requireExtensionUser, async (req, res) => {
  const rows = await db.any(
    `SELECT id, state, asset_id, steam_offer_id, seller_steam_id, buyer_steam_id, created_at,
            CASE WHEN seller_user_id = $1 THEN 'seller' ELSE 'buyer' END AS role
       FROM trades
      WHERE (seller_user_id = $1 OR buyer_user_id = $1)
        AND state IN ('queued','pending')                       -- still needs verification
        AND created_at > now() - interval '14 days'`,           -- stop polling stale trades
    [req.user.id]);
  res.json({
    count: rows.length,
    trades: rows.map(r => ({
      trade_id: String(r.id), state: r.state, role: r.role, asset_id: r.asset_id,
      steam_offer_id: r.steam_offer_id, seller_steam_id: r.seller_steam_id,
      buyer_steam_id: r.buyer_steam_id, created_at: r.created_at,
    })),
  });
});
```
Rules: return only trades that still need work; the extension polls this every minute, so keep the query indexed
(`seller_user_id`, `buyer_user_id`, `state`).

### 6.3 `POST /extension/trade-history` and 6.4 `POST /extension/trade-offer-status`

Both: **store the evidence, then run the verification** (section 7). Always respond quickly with `{ status: 'success' }`.

```js
app.post('/extension/trade-history', requireExtensionUser, async (req, res) => {
  const { history = [] } = req.body;
  if (history.length > 200) return res.status(413).json({ status: 'error' });   // sanity limit
  await db.tx(async t => {
    for (const h of history) {
      await t.none(
        `INSERT INTO steam_trade_history (steam_trade_id, reporter_steam_id, steamid_other, time_init, status, received_assets, given_assets)
         VALUES ($1,$2,$3, to_timestamp($4), $5, $6, $7)
         ON CONFLICT (steam_trade_id) DO UPDATE SET status=$5, received_assets=$6, given_assets=$7, updated_at=now()`,
        [h.steam_trade_id, req.steamId, h.steamid_other, h.time_init, h.status,
         JSON.stringify(h.received_assets), JSON.stringify(h.given_assets)]);
    }
  });
  for (const h of history) await verifyFromHistory(req.user.id, req.steamId, h);   // section 7
  res.json({ status: 'success' });
});

app.post('/extension/trade-offer-status', requireExtensionUser, async (req, res) => {
  const { offers = [] } = req.body;
  for (const o of offers) {
    await db.none(
      `INSERT INTO steam_trade_offers (offer_id, reporter_steam_id, state, steam_trade_id, escrow_end_date, items_to_give, items_to_receive, time_updated)
       VALUES ($1,$2,$3,$4, NULLIF(to_timestamp($5),to_timestamp(0)), $6, $7, to_timestamp($8))
       ON CONFLICT (offer_id) DO UPDATE SET state=$3, steam_trade_id=$4, escrow_end_date=NULLIF(to_timestamp($5),to_timestamp(0)), time_updated=to_timestamp($8), updated_at=now()`,
      [o.offer_id, req.steamId, o.state, o.steam_trade_id ?? null, o.escrow_end_date ?? 0,
       JSON.stringify(o.items_to_give), JSON.stringify(o.items_to_receive), o.time_updated]);
    await verifyFromOffer(req.user.id, req.steamId, o);                               // section 7
  }
  res.json({ status: 'success' });
});
```

### 6.5 `POST /extension/inventory`

```js
app.post('/extension/inventory', requireExtensionUser, async (req, res) => {
  const { complete, assets = [], descriptions = [], asset_properties = [] } = req.body;
  const desc = new Map(descriptions.map(d => [`${d.classid}_${d.instanceid}`, d]));
  const props = new Map(asset_properties.map(p => [`${p.contextid}_${p.assetid}`, p.asset_properties]));
  await db.tx(async t => {
    for (const a of assets) {
      const d = desc.get(`${a.classid}_${a.instanceid}`) ?? {};
      const p = props.get(`${a.contextid}_${a.assetid}`) ?? null;
      const float = p?.find(x => x.propertyid === 2)?.float_value ?? null;
      await t.none(
        `INSERT INTO inventory_items (steam_id, asset_id, context_id, trade_protected, class_id, instance_id, market_hash_name, tradable, float_value, properties)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT (steam_id, context_id, asset_id) DO UPDATE SET trade_protected=$4, market_hash_name=$7, tradable=$8, float_value=$9, properties=$10, updated_at=now()`,
        [req.steamId, a.assetid, a.contextid, !!a.trade_protected, a.classid, a.instanceid,
         d.market_hash_name ?? null, d.tradable === 1, float, p ? JSON.stringify(p) : null]);
    }
    // Only remove items that vanished when the snapshot is complete.
    if (complete) {
      await t.none(`DELETE FROM inventory_items WHERE steam_id=$1 AND updated_at < now() - interval '1 minute'`, [req.steamId]);
    }
    await t.none('UPDATE extension_accounts SET tracking_enabled = TRUE WHERE user_id = $1', [req.user.id]);
  });
  res.json({ status: 'success', stored: assets.length });
});
```
Large inventories: raise the body limit (`express.json({ limit: '25mb' })`) on this route and insert in batches
(`pg-promise` `helpers.insert`) if it is slow.

### 6.6 `report-error` and `cancel-ping`

```js
app.post('/extension/trades/:id/report-error', requireExtensionUser, async (req, res) => {
  const trade = await getTradeForUser(req.params.id, req.user.id);   // must belong to the user, else 404
  if (!trade) return res.status(404).json({ status: 'error' });
  await db.none('INSERT INTO trade_errors (trade_id, reporter_user_id, error) VALUES ($1,$2,$3)',
                [trade.id, req.user.id, String(req.body.error ?? '').slice(0, 500)]);
  res.json({ status: 'success' });
});

app.post('/extension/trades/:id/cancel-ping', requireExtensionUser, async (req, res) => {
  const trade = await getTradeForUser(req.params.id, req.user.id);
  if (!trade || trade.seller_user_id !== req.user.id) return res.status(404).json({ status: 'error' });
  await db.none(`UPDATE trades SET state='cancelled' WHERE id=$1 AND state IN ('queued','pending')`, [trade.id]);
  res.json({ status: 'success' });
});
```
Rate-limit `report-error` (it fires every minute per pending trade while Steam is failing): store at most one row per
trade per 10 minutes, or collapse identical errors.

## 7. Verification logic (the core)

Inputs come from two sources; either can complete a trade. Treat the extension as **evidence**, not truth: only act
when the evidence matches a Zipit trade that belongs to the reporting user.

### 7.1 State machine

```
queued ──offer sent──► pending ──history status 3──► verified
                         │  ├─ offer state 6/7/5/8/10 ─► cancelled / failed
                         │  ├─ history status 4 ───────► failed
                         │  └─ history status 5–9,11 ──► reversed  (also after verified, within the reversal window)
                         └─ offer state 11 / history 10 ─► pending (escrow_end_date set; re-check later)
```

### 7.2 Code

```js
const TRADE_STATUS = { COMPLETE: 3, FAILED: 4, ESCROW: 10, ESCROW_ROLLBACK: 11 };
const ROLLBACK = new Set([5, 6, 7, 8, 9, 11]);
const OFFER = { ACTIVE: 2, ACCEPTED: 3, EXPIRED: 5, CANCELED: 6, DECLINED: 7, INVALID: 8, NEEDS_CONFIRM: 9, CANCELED_2FA: 10, ESCROW: 11 };

// Find the Zipit trade this evidence is about. Evidence is only accepted from a participant.
function findTrade(userId, assetIds) {
  return db.oneOrNone(
    `SELECT * FROM trades
      WHERE (seller_user_id=$1 OR buyer_user_id=$1)
        AND (asset_id = ANY($2) OR new_asset_id = ANY($2))
        AND state IN ('queued','pending','verified')       -- verified: watch for reversals
      ORDER BY created_at DESC LIMIT 1`, [userId, assetIds]);
}

async function verifyFromHistory(userId, steamId, h) {
  const assets = [...h.received_assets, ...h.given_assets];
  const ids = assets.flatMap(a => [a.asset_id, a.new_asset_id].filter(Boolean));
  const trade = await findTrade(userId, ids);
  if (!trade) return;

  // Safety: the other party in Steam's trade must be the other Zipit participant.
  const other = steamId === trade.seller_steam_id ? trade.buyer_steam_id : trade.seller_steam_id;
  if (h.steamid_other !== other) return;

  const moved = assets.find(a => a.asset_id === trade.asset_id);
  if (h.status === TRADE_STATUS.COMPLETE && moved) {
    await db.none(`UPDATE trades SET state='verified', verified_at=now(), steam_trade_id=$2,
                   new_asset_id=$3, steam_trade_status=3 WHERE id=$1 AND state IN ('queued','pending')`,
                  [trade.id, h.steam_trade_id, moved.new_asset_id ?? null]);
  } else if (h.status === TRADE_STATUS.FAILED) {
    await db.none(`UPDATE trades SET state='failed', steam_trade_status=4 WHERE id=$1 AND state IN ('queued','pending')`, [trade.id]);
  } else if (ROLLBACK.has(h.status)) {
    await db.none(`UPDATE trades SET state='reversed', steam_trade_status=$2 WHERE id=$1`, [trade.id, h.status]);
    // TODO: dispute/refund flow
  } else if (h.status === TRADE_STATUS.ESCROW) {
    await db.none(`UPDATE trades SET steam_trade_status=10 WHERE id=$1`, [trade.id]);
  }
}

async function verifyFromOffer(userId, steamId, o) {
  const trade = await findTrade(userId, [...o.items_to_give, ...o.items_to_receive]);
  if (!trade) return;
  await db.none(`UPDATE trades SET steam_offer_id = COALESCE(steam_offer_id,$2), steam_offer_state=$3,
                 steam_trade_id = COALESCE($4, steam_trade_id),
                 escrow_end_date = NULLIF(to_timestamp($5), to_timestamp(0)) WHERE id=$1`,
                [trade.id, o.offer_id, o.state, o.steam_trade_id ?? null, o.escrow_end_date ?? 0]);
  if ([OFFER.CANCELED, OFFER.DECLINED, OFFER.EXPIRED, OFFER.INVALID, OFFER.CANCELED_2FA].includes(o.state)) {
    await db.none(`UPDATE trades SET state='cancelled' WHERE id=$1 AND state IN ('queued','pending')`, [trade.id]);
  }
  // state ACCEPTED alone is NOT final: wait for history status 3 (or confirm via inventory).
}
```
Why both sources: the offer endpoint tells you early ("accepted"), the history confirms the items actually moved.
Do not mark `verified` from the offer alone.

### 7.3 Things that will go wrong (handle them)

| Problem | Handling |
|---|---|
| The same evidence arrives every minute | All writes are upserts / guarded by `state IN (...)`. Safe. |
| Evidence comes only from one party | Either seller or buyer may report; the other-party check (7.2) prevents faking. |
| Asset id changes after the trade | Match on `asset_id` or `new_asset_id`; store `new_asset_id`. |
| Trade in escrow | `escrow_end_date` set; keep `pending`; the extension keeps reporting until it completes. |
| Reversal after verification | Keep `verified` trades matchable for your reversal window (7.2 `findTrade` includes `verified`). |
| Nobody reports (extension off) | Add a job: pending trades with no evidence after N hours -> alert/timeout. |

## 8. Security checklist

- [ ] Steam token encrypted at rest; key not in the database.
- [ ] Token never logged (mask `steamloginsecure` in request logs).
- [ ] `steamid` compared with the logged-in user on every endpoint.
- [ ] Evidence accepted only for trades the user participates in (7.2).
- [ ] Rate limits: `/extension/*` ~ 120 req/min per user; `report-error` deduplicated.
- [ ] Body size limits: 25 MB inventory, 1 MB others.
- [ ] Staging and live use separate databases and separate encryption keys.
- [ ] Users are told (banner / privacy policy) that Zipit reads their Steam inventory and trades.

## 9. Testing

### 9.1 With curl (no extension)
Log in to staging in the browser, copy the session cookie, then:
```bash
API=https://staging.cms.zipit.gg/api
COOKIE='session=...'

# pending trades (create one in the DB first)
curl -s -H "Cookie: $COOKIE" $API/extension/trades/pending

# simulate Steam saying "trade completed"
curl -s -X POST -H "Cookie: $COOKIE" -H 'Content-Type: application/json' $API/extension/trade-history -d '{
  "steamid":"7656...","history":[{"steam_trade_id":"999","steamid_other":"7656...OTHER","time_init":1764500000,
  "status":3,"received_assets":[{"asset_id":"123456","new_asset_id":"777","class_id":"1"}],"given_assets":[]}]}'
# then check: SELECT state, steam_trade_id, new_asset_id FROM trades WHERE asset_id='123456';  -> verified
```
Run it twice: the second run must change nothing (idempotency).

### 9.2 With the extension on staging
1. `npm run build:chrome`, load `dist/chrome` in Chrome (chrome://extensions -> Load unpacked).
2. Open `https://staging.zipit.gg` (this selects the staging API), log in.
3. Open `steamcommunity.com/id/<you>/tradeoffers`, click **Enable** on the banner.
4. In the extension's service worker console:
   ```js
   chrome.storage.local.get(["zipitEnv","inventoryPushDebug","zipitTradePingDebug"], console.log)
   ```
   Expected: `zipitEnv: "staging"`, `inventoryPushDebug.ok: true`, then after a minute `zipitTradePingDebug.ok: true`.
5. Create a staging trade for an item you own with a second test account and complete it in Steam; within ~1 minute
   the trade should become `verified`.

### 9.3 Automated tests to write
- `verifyFromHistory`: complete / failed / rollback / escrow / wrong other-party / unrelated asset.
- Idempotency: same payload twice.
- Auth: wrong `steamid` -> 403; not logged in -> 401; other user's trade -> 404.
- `/trades/pending`: only the user's trades, only `queued|pending`, empty list.

## 10. Rollout

1. Build and test on **staging** (sections 2 and 9).
2. Run staging for a week with test accounts; watch `trade_errors`.
3. Apply the same migrations on live, deploy, then ship the extension build (`npm run build:chrome`) - the same
   build works for both environments.
4. Monitor: count of `trade_errors` per hour, pending trades older than 24 h, token sync age (`token_updated_at`).

## 11. Decisions you must make

1. **Cookie vs token auth for the extension.** The extension sends the Zipit login cookie. Browsers may or may not
   attach a `SameSite=Lax` cookie to requests made by an extension (it depends on browser and version), so **test this on
   staging first**. If calls arrive without the cookie (401), either set `SameSite=None; Secure`, or tell us and we will
   switch the extension to a bearer token issued by the site (`{ ping: true }` handshake).
2. **Who may report?** Both seller and buyer (recommended) or seller only.
3. **Reversal window** (how long a `verified` trade stays watchable) and what happens on reversal.
4. **Retention** for the Steam token, inventory snapshots and raw evidence tables.
5. **Pending trade window** (the guide uses 14 days) and the timeout when no evidence ever arrives.
