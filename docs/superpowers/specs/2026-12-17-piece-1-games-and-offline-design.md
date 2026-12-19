# Piece 1: games and offline foundation

**Date:** 2026-12-17
**Status:** Draft for approval
**Builds on:** [Piece 0](2026-12-17-piece-0-move-to-cloudflare-design.md) · **Decisions:** [ADR 0001](../../adr/0001-run-everything-on-cloudflare.md), [ADR 0002](../../adr/0002-own-sync-layer.md) · **Feature map:** [2026-12-17-feature-map-design.md](2026-12-17-feature-map-design.md)

## Intent

Give every later piece two things it would otherwise have to build itself: **a way to find a game** and **a way to save data offline**. The user sees BoardGameGeek search, game pages and placeholder games. Underneath, the sync layer is what later pieces (collection, plays, scoresheets) save through, so nothing logged at the table is lost when the connection drops.

BgTracker is for the owner and their friends, so the BGG non-commercial licence applies and load is small.

## Goals

- Search BoardGameGeek by name and open a game's page: picture, name, year, player count, best player count, play time, weight, BGG rating, description and expansions.
- Any game page seen before opens offline.
- Offline, the user can create a **placeholder game** from a typed name, and match it to the real BGG game later.
- A general sync layer: data written on the device syncs to D1 when online, survives app restarts and lost connections, and never duplicates.
- An expired login never locks the user out of the app while offline. Changes wait until they log in again.
- The app shows its sync state at all times.

## Non-goals

- Collection lists, plays, friends, or seeing other people's data. Those pieces extend the sync layer's visibility rules.
- Searching BGG offline.
- Background sync while the app is closed.
- Refresh tokens.

## Anti-goals

- A change made offline is lost, applied twice, or quietly overwritten by an older copy from the server.
- The app stops working, or sends the user to a login page that can't load, because the connection or the login lapsed.
- BGG data is changed, shown without credit, or fetched so often that BGG throttles the app.
- One user's data is visible to another person who logs in on the same device.

## Constraints

- BGG XML API2 needs a registered app token, sent as `Authorization: Bearer <token>`. The licence is non-commercial: credit BGG by name, show the "Powered by BGG" logo, and don't modify the data. The token is a Worker secret, `BGG_TOKEN`, and never reaches the browser.
- BGG search results contain only ID, name and year. Pictures and details need a separate `thing` request, which takes up to 20 IDs at once.
- Workers free plan: 50 outbound requests per invocation, and limited CPU time.
- Web Locks and the Storage persistence API are needed in browsers. Both are available in current Safari and Chrome.

## Approaches

Sync approach ([ADR 0002](../../adr/0002-own-sync-layer.md)):

1. **Our own sync layer with Dexie (chosen by the owner).** Small, runs through our API and logins, and simple rules suit the low conflict rate.
2. **PowerSync.** Proven, but an extra service, and its browser database alone would break the 1 MB build limit.
3. **RxDB-style self-syncing database.** Least code, but it syncs around our API.

Ruled out: service-worker queueing, because Angular's service worker only caches reads and iPhone Safari has no background sync.

Game data: the server stores each BGG game in D1 the first time anyone views it and refreshes it on a schedule. The browser only ever talks to our API. Calling BGG from the browser was rejected because it would expose the token and can't be rate-limited.

## Design

### 1. Games on the server

**D1 tables (migration `0002_games.sql`):**

`games`

| Column | Type | Notes |
|---|---|---|
| `bgg_id` | INTEGER PK | |
| `kind` | TEXT | `base` or `expansion` |
| `name` | TEXT | BGG primary name |
| `year` | INTEGER | Nullable |
| `min_players`, `max_players` | INTEGER | |
| `best_players` | TEXT | Comma-separated counts BGG voters rate "Best", e.g. `3,4`. Nullable |
| `min_time`, `max_time`, `playing_time` | INTEGER | Minutes |
| `weight` | REAL | BGG average weight, 1–5 |
| `bgg_rating` | REAL | BGG average rating |
| `bgg_ratings_count` | INTEGER | Number of BGG ratings, used to rank search results |
| `description` | TEXT | As BGG provides it, with HTML entities decoded only for display |
| `image_url`, `thumbnail_url` | TEXT | BGG image URLs |
| `fetched_at` | TEXT | ISO 8601 |

`game_links`: one row for each base game and expansion pair, `(base_bgg_id, expansion_bgg_id)` primary key, plus `expansion_name` and `base_name`. The rows are filled from both directions: a base game's `thing` lists its expansions, and an expansion's `thing` lists its base games, marked `inbound="true"`. An expansion can belong to more than one base game.

**BGG client** (`server/src/bgg/`):

- `search(query)` → `GET https://boardgamegeek.com/xmlapi2/search?query=…&type=boardgame,boardgameexpansion`.
- `things(ids[])` → `GET /xmlapi2/thing?id=…&stats=1`, in batches of 20.
- XML is parsed with `fast-xml-parser`, since Workers have no `DOMParser`.
- Every request sends the bearer token and a `BgTracker` User-Agent.
- A 429 or 5xx response is retried once after 2 seconds. If it fails again, the API returns 503 `{ error: "BoardGameGeek is busy, try again shortly" }`.

**API** (all require login):

| Method | Path | Returns |
|---|---|---|
| GET | `/api/games/search?q=` | `{ base: GameSummary[], expansions: GameSummary[] }` |
| GET | `/api/games/:bggId` | `{ game: Game }` with `expansions: { bggId, name }[]` and `baseGames: { bggId, name }[]` |
| GET | `/api/games?ids=1,2,…` | `{ games: Game[] }`, up to 50 IDs, read from D1 only, for refreshing the device's copies |

- **Search** asks BGG, then picks up to 20 IDs: names that exactly match the query first, then names that start with it, then the rest, each group in BGG's order. It loads any of those not already fresh in D1 with one `things` call, and returns summaries with thumbnails, split into base games and expansions. BGG's search order isn't by popularity, so within each section exact matches come first, then results ordered by `bgg_ratings_count`, highest first. That puts the well-known game above obscure entries with similar names *(proposed)*. Search responses are cached in the Workers Cache API for 24 hours, keyed by the lowercased, trimmed query.
- **`q`** must be at least 2 characters.
- **`GET /api/games/:bggId`** answers from D1. If the game is missing, or older than 30 days, it fetches the game from BGG first.
- **Rate limit:** 30 searches per minute per user, using the Workers Rate Limiting binding.

**Refresh job:** a daily Cron Trigger refreshes up to 100 games whose `fetched_at` is older than 30 days, oldest first. That's 5 `things` calls of 20 each, run one after another.

**Images:** game pictures are served through `/img/bgg/*`, a Worker route that fetches only from `cf.geekdo-images.com` and caches the response at the edge for 30 days. Because the pictures are then same-origin, the Angular service worker can cache them for offline use (see section 4). If the builder confirms that Angular's service worker caches the cross-origin images directly, the proxy can be dropped *(builder's call, after checking)*.

**Credit:** the search page and every game page show the "Powered by BGG" logo, linked to boardgamegeek.com. Each game page also links to that game's BGG page.

### 2. The sync layer on the server

**What syncs:** user-owned records in *synced tables*. In piece 1 the only synced table is `placeholder_games`. Later pieces register more tables. BGG game data is reference data, so it does not go through sync (see section 3).

**Every synced table has these columns:** `id` (TEXT UUID created on the device), `user_id`, `updated_seq` (INTEGER), `deleted` (INTEGER 0/1), `created_at`, `updated_at`, plus its own fields.

**Sequence:** a single-row `sync_seq` table holds the last sequence number. Every accepted change increments it in the same D1 batch as the write and stores the new value in the record's `updated_seq`. D1 batches are transactional, so sequence numbers never repeat and are never skipped.

**Applied mutations:** `sync_mutations(user_id, mutation_id, applied_at)` records every change already applied, so a resent change is acknowledged without being applied again. Rows older than 30 days are deleted by the daily cron.

**Registry** (`server/src/sync/tables.ts`): each synced table declares:
- its validation schema for the fields a device may write
- a write check: in piece 1, the user may only write records where `user_id` is themselves
- a visibility filter, used as SQL in pulls: in piece 1, `user_id = :me`

Later pieces widen the visibility filter, for example to friends' collections or plays you were in. They do not change the sync protocol.

**Push:** `POST /api/sync/push`

```json
{ "mutations": [ { "mutationId": "uuid", "table": "placeholder_games", "op": "upsert", "record": { "id": "uuid", "name": "Cascadia?", "matchedBggId": null } } ] }
```

- Up to 100 mutations, applied in order. `op` is `upsert` or `delete`. A delete sets `deleted = 1` and keeps the row as a tombstone.
- The server sets `user_id`, `updated_seq` and `updated_at` itself. It never trusts the device for them.
- The response gives one result per mutation, in order: `ok`, or `rejected` with a reason (validation, or not yours).
- A rejected mutation is not retried. The device drops it, and the next pull restores the server's version.
- Last write wins per record, in the order the server applies the changes.

**Pull:** `GET /api/sync/pull?since=<seq>`

- Returns `{ changes: { <table>: Record[] }, cursor, hasMore }`: records visible to the user with `updated_seq > since`, tombstones included, at most 500 per page, ordered by `updated_seq`.
- `cursor` is the highest `updated_seq` in the page, or the current sequence if there were no changes.
- `since=0` returns everything visible.

### 3. The sync layer on the device

**Database:** Dexie, one IndexedDB database per user, named `bg-tracker-<userId>`. Its stores:

| Store | Holds |
|---|---|
| `games`, `gameLinks` | Copies of BGG game data, with a `cachedAt` timestamp |
| `recentGames` | `bggId` and `viewedAt`, used to rank "Seen before" in search |
| `placeholder_games` | Synced records |
| `outbox` | `++localSeq`, `mutationId`, `table`, `op`, `record`, `attempts` |
| `meta` | `cursor`, `lastSyncAt`, `lastError`, `rejections` (refused changes the user hasn't seen yet) |

**Writing:** features call `SyncStore.upsert(table, record)` and `SyncStore.remove(table, id)`. Each call writes the local record and its outbox entry in one Dexie transaction, then schedules a sync two seconds later. Features never call the sync API directly.

**Reading:** features read from Dexie with live queries (`liveQuery`, exposed to Angular as signals), so screens update when sync brings in changes.

**The sync run, one at a time across tabs** (using a Web Lock named `bg-tracker-sync`):

1. **Push** the outbox in order, in batches of 100. Remove acknowledged and rejected entries. A rejected entry is also recorded in `meta.rejections`, which the app shows until the user has seen it.
2. **Pull** pages from `meta.cursor` until `hasMore` is false. Apply each record to its store, but skip any record that still has a pending outbox entry, so a local edit isn't overwritten before it is pushed. Save the cursor after each page.
3. On a network failure, stop and back off: retry after 5 s, then 15 s, then 60 s, then every 5 minutes while the app is open.

**When sync runs:** on app start after login, on the browser's `online` event, when the app becomes visible again, two seconds after a local write, and every 5 minutes while the app is open and online.

**Game data on the device:**
- **Opening a game page** shows the Dexie copy at once. If online and the copy is more than a day old, it fetches `/api/games/:bggId` and updates the copy.
- **Search results** from the server are saved into Dexie, so any game that has appeared in search opens offline.
- **Opening a game** records it in `recentGames`.

**Storage:** after the first login on a device, the app calls `navigator.storage.persist()`.

**Sync status:** a signal with one of these states: `synced`, `syncing`, `pending` (with a count), `offline`, `needs-login`, `error`.

### 4. Logins offline

- `AuthService` reads the token's `exp` claim. `authenticated` means "a token is stored, even an expired one", so the route guard lets the user into the app offline. A separate `sessionExpired` signal is true once `exp` has passed.
- **When the session has expired, or the API returns 401,** sync stops with `needs-login`. Local data and the outbox are kept. A banner shows "Log in to sync · N changes waiting" and links to the login page, which needs a connection.
- **Logging back in as the same user** keeps the device database and resumes sync. **Logging in as a different user** opens that user's own database.
- **Logout** deletes the current user's device database. If the outbox is not empty, it first warns: "N changes haven't synced and will be lost."
- The user record is saved with the token, as today, so the app can show who is logged in while offline.

### 5. The Angular service worker

`ngsw-config.json`:
- `navigationUrls` exclude `/api/**` and `/img/**`.
- A `dataGroups` entry for `/img/bgg/**`: strategy `performance`, `maxSize` 1000, `maxAge` 90 days.
- No `dataGroups` for `/api/**`. Offline data comes from Dexie, not the service worker.

### 6. Screens

- **Frame:** piece 1 builds the app's frame as shown in the approved mockups (`docs/mockups/index.html`, screen `frame-play`; see `2026-12-18-ui-mockups-design.md`). It replaces the slide-out sidebar:
  - Phone: bottom tabs. Computer (760px and wider): a side menu with the same items.
  - Piece 1 adds the **Games** tab. Each later tab (Collection, Play, Friends, Stats) arrives with its piece, and Play becomes the home screen once piece 3 exists. *(Claude's call: no tabs that lead nowhere.)*
  - Theme toggle and logout move into an account menu.
  - The "Log in to sync · N changes waiting" banner.
- **Sync status:** a small icon with a label in the header (side menu on a computer): "Synced", "Syncing…", "3 waiting", "Offline", "Log in to sync" or "Sync problem". Tapping it shows the time of the last sync and any rejected change.
- **Search (`/games`):**
  - A search box that searches 300 ms after typing stops, from 2 characters.
  - Sections in order: **Seen before** (games on the device whose names contain the query, most recently viewed first), **BoardGameGeek** (base games) and **Expansions**.
  - Each result shows a thumbnail, name and year.
  - **Offline:** the BoardGameGeek and Expansions sections are replaced by "Searching BoardGameGeek needs a connection" and a button: **Add "⟨query⟩" as a placeholder game**.
  - "Powered by BGG" at the bottom.
- **Game page (`/games/:bggId`):**
  - Picture, name and year.
  - Players "2–5 (best 3–4)", time "40–80 min", weight "2.4 / 5", BGG rating "7.8".
  - The description.
  - **Expansions** (names linking to their pages), and for an expansion, **Expands** (its base games).
  - "View on BoardGameGeek" and "Powered by BGG".
  - Offline, for a game never seen: "This game isn't available offline yet."
- **Placeholder page (`/games/p/:id`):**
  - The typed name and a "Placeholder" badge, with Rename and Delete.
  - **Find on BoardGameGeek** opens search with the name filled in. Choosing a result sets `matchedBggId`, and the placeholder page then redirects to the real game's page.
  - Placeholders also appear in the Seen before section of search.

The layout works on phones (one column) and computers (search results in a grid, the game page with picture and facts side by side). Visual style follows the existing Tailwind and dark-mode conventions.

### Tests

- **BGG parsing:** saved XML fixtures for a base game, an expansion with two base games, a search response, and missing fields such as no year and no poll results.
- **Games API** (vitest-pool-workers, with BGG mocked using outbound fetch mocks): fetching and storing on first view; serving from D1 within 30 days and refreshing after; search caching; a 429 retried and then a 503; the rate limit; the image proxy rejecting other hosts; the refresh cron choosing the oldest games.
- **Sync API:** upsert and delete; a resent `mutationId` applied once; a write to another user's record rejected; a validation reject; pull paging and the cursor; tombstones; `since=0`; sequence numbers increasing across batches.
- **Device sync** (Vitest with `fake-indexeddb` and a mocked HTTP layer): a write saves the record and its outbox entry together; push acknowledgement clears the outbox; a network failure keeps the outbox and backs off; a pulled record doesn't overwrite one with a pending change; a 401 gives `needs-login` and keeps the data; separate databases per user; logout warns when changes are pending.
- **Screens:** search offline shows the placeholder button; the game page offline with and without a saved copy; placeholder matching redirects to the game.

## Left to the builder

- File and service names within the structure above, and how `liveQuery` is wrapped as signals.
- The exact Dexie schema version and indexes.
- Whether the image proxy is needed (section 1).
- The icon set for the sync indicator, from FontAwesome.

## Done when

- On the deployed app, on a phone: search a game, open it, turn on airplane mode, and the game page still opens with its picture. Add a placeholder offline, go back online, and it appears on another device logged in as the same user.
- An expired token while offline still opens the app and shows "Log in to sync". Logging in syncs the waiting changes.
- All tests pass, and the production build stays within its budget.
