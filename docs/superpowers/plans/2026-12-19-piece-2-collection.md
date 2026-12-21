# Piece 2: Collection Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Owned, Wishlist and Want to Play lists that work offline, filled from game pages or a reviewed BoardGameGeek import.

**Architecture:** One synced record per game per list (`collection_entries`), with an ID derived from user, game and list. The Worker reads a BGG collection and returns a preview; the device works out what is new, and saves the user's choices through the existing sync. A background loader on the device fills in missing game details 20 at a time.

**Tech Stack:** Hono, D1, Valibot, `fast-xml-parser`; Angular 21 (signals, standalone), Dexie 4, Tailwind 4, Vitest. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-19-piece-2-collection-design.md` (approved). Mockups: `docs/mockups/piece-2-computer.png` (layout B), `docs/mockups/piece-2-phone.png`. Conventions: `server/CLAUDE.md`, `src/CLAUDE.md`.

## Progress (2026-12-21)

Executed with superpowers:executing-plans on branch `piece-2-collection`. Tasks 1–12 are done, and the branch review with its round of fixes. Last full run: 339 app tests, 183 server tests, types, script tests and build (498 kB initial) all pass. A real collection imported locally: 103 games, removing and importing again, and a change made while the Worker was down all behaved as planned.

Deployed on 2026-12-21 (secret, remote migration, deploy). The owner imported their collection on the live app: the preview used 24 ms CPU, no errors in the Worker's logs, and D1 holds 104 entries (75 Owned, 23 Want to Play, 6 Wishlist), so the CPU fallback isn't needed. The phone kept its cached version after the deploy, so the app now checks for a new version when it comes back to the screen and offers a reload (deployed the same day). The owner then went through the spec's "Done when" list on the live app, phone included: all pass.

**Left, in order:**

1. superpowers:finishing-a-development-branch. The branch is already deployed, so `main` should catch up; ask the owner before pushing or merging.

**Rulings made while building** (repeat them in the final message, with what each costs if wrong):

1. Order: 2, 3, 5–11, then 1, 4, 12, because only the import depends on BGG. Task 11 was built against the response shape in this plan. Cost: the screen changes if the API does.
2. Task 7: the user-switch test waits one tick between the switch and the answer, because fake timers and Dexie stall otherwise. With real timers the app is unaffected. Cost: none.
3. Task 8: `ownedExpansions(owned, games)` returns a map of base game to expansions instead of taking one base game. Cost: none, internal.
4. Task 8: an owned expansion that only extends another expansion keeps its own row, or it would vanish under a hidden one. Cost: an extra row.
5. Task 9: the Minutes and Weight columns are hidden when the table is narrower than 672px, because the side menu leaves too little room at 760px. Cost: two columns missing on narrow tablets.
6. Task 9: `CollectionService` also exposes the stored copies of listed games, for the Collection tab and the game page. Cost: none.
7. Task 4: BGG log lines name the path without its query, for searches too, so usernames stay out of the Worker's logs. Cost: a failed search's log no longer shows what was searched.
8. Task 4: `removed` holds all of the user's deleted entries, not only those for games in the preview, because D1 allows 100 bound parameters. Cost: a larger answer for someone who has removed many games.
9. Review: an owned expansion counts under its base game's row only when that base game is owned, as the spec says; before, a Wishlist base game also counted it, though it had its own row. Cost: none.
10. Review: a BGG item without a name is imported as `#<id>`, because the server refuses a record without one. Cost: that name until details load.
11. Review, left for the owner: an item marked want to buy with wishlist priority 5 goes on Wishlist, reading the spec's "Wishlist or want to buy → Wishlist, except wishlist priority 5" as the exception applying to the wishlist only. Cost if wrong: such games are offered for Wishlist.
12. Review, left as is: the Log in link shown when the login expires during an import doesn't return to the import. The import screen reads the device database once rather than with `liveSignal`, since its review is a snapshot. The collection table's `matchMedia('(min-width: 47.5rem)')` repeats the `nav:` breakpoint. Cost: a second step after logging in; the breakpoint must be changed in two places.

## Global Constraints

- Lists are `owned`, `wishlist`, `want_to_play` in data; `Owned`, `Wishlist`, `Want to Play` on screen.
- Every API error is JSON `{ "error": string }`; expected failures throw `ApiError(message, status)`.
- `BGG_TOKEN` never reaches the browser, a log or a commit. No real person's BGG username or collection is committed.
- Free-plan limits per Worker invocation: 50 outbound requests, 50 D1 queries (a batch counts as one).
- Features write user data only through `SyncStore` and read with `liveSignal`.
- The server ignores the device for `user_id`, `updated_seq`, `updated_at`.
- `nav:` (760px) is the only layout breakpoint. Every screen supports light and dark. Tailwind only. Touch targets at least 44px.
- Checkboxes and list buttons are labelled `<game name>: <list label>`; list buttons use `aria-pressed`.
- Production build stays under the 1 MB initial limit.
- Server tests: `cd server && npx vitest run`. Server types: `cd server && npx tsc --noEmit`. Frontend tests: `npx ng test --watch=false`. Build: `npm run build`.
- Commit messages end with the attribution line the session gives.

## Rulings made while planning

1. **The preview makes both BGG requests even when the first answers 202,** so BGG prepares both at once.
2. **An item in both BGG responses counts as an expansion,** because the base-game response is the one known to mislabel.
3. **The last BGG username is kept in the device's `meta` store,** so it goes away on logout.
4. **Players sort by lowest count, then highest. Minutes sort by `playingTime`, else `maxTime`, else `minTime`.**
5. **The Undo message stays 8 seconds,** and a newer change replaces it.
6. **"Loading details · X of Y"** counts all listed games (Y) and those with a stored copy (X).

## Review Focus

1. **Games whose names are numbers** ("1830", "007"): the name stays exact text. Test in Task 4.
2. **The login expires while the import is waiting on BGG:** it stops and asks the user to log in, and adds nothing. Test in Task 11.
3. **Pressing Add twice, or importing on two devices:** one record per game and list. Tests in Tasks 6 and 11.
4. **An expansion shown before its details load:** it has its own row, then moves under its base game once the link is known. Test in Task 8.
5. **A game BGG no longer has:** the row stays usable with its name and dashes, and the loader doesn't ask forever. Tests in Tasks 7 and 8.

## File Structure

| File | Responsibility |
|---|---|
| `server/migrations/0004_collection.sql` | `collection_entries` |
| `server/src/sync/tables.ts` | + `collectionEntries` registration |
| `server/src/bgg/parse.ts`, `client.ts` | + `parseCollection`, `BggClient.collection` |
| `server/src/collection/service.ts`, `routes.ts` | Preview: mapping, removed entries, `/api/collection/*` |
| `server/src/games/service.ts`, `routes.ts` | + `loadGames`, `POST /api/games/load` |
| `src/app/sync/app-db.ts`, `sync-store.ts` | Device store, version 2; `SyncStore.apply` |
| `src/app/collection/collection.types.ts` | List names, labels, `CollectionEntry` |
| `src/app/collection/entry-id.ts` | Version 5 UUID |
| `src/app/collection/collection.service.ts` | Read and change lists, Wishlist rule, undo |
| `src/app/collection/details-loader.ts` | Fills in missing game details |
| `src/app/collection/collection-rows.ts` | Entries and games → rows, sorting (pure) |
| `src/app/collection/collection-page/` | `/collection` |
| `src/app/collection/list-buttons.ts` | The three buttons on a game page |
| `src/app/collection/import/import-plan.ts` | Preview and lists → review sections (pure) |
| `src/app/collection/import/import-api.ts`, `import-page.ts`, `.html` | `/collection/import` |

---

### Task 1: Confirm how BGG answers

The spec's facts about BGG collections are unconfirmed. Settle them before writing the parser.

**Files:**
- Create: `server/scripts/fetch-collection.mjs`, `server/test/fixtures/bgg-collection.ts`

- [x] **Step 1: Ask the owner for a BGG username to test with.** Ideally the largest collection in the group. Don't write it in any committed file.
- [x] **Step 2: Write the script.** `node --env-file=.dev.vars scripts/fetch-collection.mjs <username> <outDir>` sends the token and User-Agent as `BggClient` does, retries a 202 every 5 s for up to 2 minutes, waits 5 s between requests, and saves to `<outDir>`: base games (`excludesubtype=boardgameexpansion`), expansions (`subtype=boardgameexpansion`), both again with `brief=1`, and an unknown username. It prints each status, size and item count, never the token. Use a folder outside the repo for `<outDir>`.
- [x] **Step 3: Run it and record the answers** under a new heading "Confirmed on <date>" in the spec's "Check first" section: whether the two requests separate expansions; whether every item has a `<status>` with `own`, `wishlist`, `wanttobuy`, `wanttoplay` when no status filter is sent; whether `brief=1` keeps `<name>` and `<status>`; the name of the wishlist priority attribute and the meaning of 5; the status and body for an unknown username.
- [x] **Step 4: If an answer contradicts the spec, stop** and tell the owner what changes before going on. Otherwise use `brief=1` from here on if it keeps names and statuses.
- [x] **Step 5: Write fixtures** in the confirmed shape, with made-up data: `COLLECTION_BASE` (Cascadia 295947 owned and want-to-play; Root 237182 want-to-buy only; a game named `1830` owned; a game named `007` owned; one wishlist with priority 5; one wishlist with priority 3; one previously owned only; one owned and wishlist; Azul 230802 twice, once owned and once want-to-play), `COLLECTION_EXPANSIONS` (Landmarks 314343 owned), `COLLECTION_EMPTY`, `COLLECTION_UNKNOWN_USER`.
- [x] **Step 6: Commit** — `Confirm how BoardGameGeek answers collection requests`

---

### Task 2: Sync collection entries on the server

**Files:**
- Create: `server/migrations/0004_collection.sql`
- Modify: `server/src/sync/tables.ts`
- Test: `server/test/sync-collection.test.ts`

**Interfaces:**
- Produces: synced table `collection_entries` with writable fields `bggId`, `list`, `name`, `kind`.

- [x] **Step 1: Write the failing tests,** pushing and pulling through the API as `sync-pull.test.ts` does:
  - `stores an entry and returns it`: push `{ id, bggId: 295947, list: 'owned', name: 'Cascadia', kind: 'base' }` → `ok`; pull from 0 returns those fields with `deleted: false`.
  - `refuses a bad entry`, one case each → `rejected`: `bggId` 0, `bggId` 1.5, `list: 'sold'`, `name: ''`, a 301-character name, `kind: 'other'`.
  - `refuses another user's entry`: user B pushes A's ID → `rejected` with reason `Not yours`; A's record is unchanged.
  - `restores a removed entry`: upsert, delete, upsert the same ID → one record, `deleted: false`.
  - `hides entries from other users`: B's pull from 0 has none of A's.
- [x] **Step 2: Run** `npx vitest run test/sync-collection.test.ts`. Expected: FAIL, reason `Unknown table`.
- [x] **Step 3: Write the migration.** Columns as `placeholder_games`, with `bgg_id INTEGER NOT NULL`, `list TEXT NOT NULL`, `name TEXT NOT NULL`, `kind TEXT NOT NULL` in place of its own two, and index `collection_entries_user_seq (user_id, updated_seq)`. No unique constraint (the spec says why).
- [x] **Step 4: Register the table** with the same `canWrite` and `visibility` as `placeholderGames`. Messages: `list must be owned, wishlist or want_to_play`, `kind must be base or expansion`. Don't trim `name`.
- [x] **Step 5: Run the whole server suite and `npx tsc --noEmit`.** Expected: PASS.
- [x] **Step 6: Commit** — `Sync collection entries on the server`

---

### Task 3: Load many games at once

**Files:**
- Modify: `server/src/games/service.ts`, `server/src/games/routes.ts`, `server/CLAUDE.md`
- Test: `server/test/games-load.test.ts`

**Interfaces:**
- Produces: `GamesService.loadGames(ids: number[]): Promise<Game[]>` (in the order asked, unknown IDs left out); `POST /api/games/load` `{ ids: number[] }` → `{ games: Game[] }`.

- [x] **Step 1: Write the failing tests:**
  - `fetches only missing and old games, in one request`: D1 has one fresh and one 31-day-old game; asking for those and one missing calls BGG once, with exactly the old and missing IDs; all three come back.
  - `doesn't call BGG when everything is fresh`.
  - `leaves out games BGG doesn't know`: 200, without that ID.
  - `refuses bad input`: `[]`, 21 IDs, `[0]`, `['a']` → 400 `ids needs 1 to 20 game ids`.
  - `asks BGG once for a repeated ID`.
  - `requires a login` → 401.
  - `shares the games rate limit`: the 31st request in a minute → 429 (follow the existing search limit test).
- [x] **Step 2: Run them.** Expected: FAIL with 404.
- [x] **Step 3: Implement.** Move the have/missing/refetch part of `search` into `loadGames` and have `search` call it. Use `sValidator` with `rejectInvalid` for the body and the existing `rateLimit`.
- [x] **Step 4: Run the whole server suite and type check.** Expected: PASS, search tests unchanged.
- [x] **Step 5: Add one line on the endpoint to `server/CLAUDE.md`, then commit** — `Load up to 20 games in one request`

---

### Task 4: Preview a BGG collection

**Files:**
- Modify: `server/src/bgg/parse.ts`, `server/src/bgg/client.ts`, `server/src/env.ts`, `server/src/index.ts`, `server/wrangler.jsonc`, `server/test/bgg-mock.ts`, `server/CLAUDE.md`
- Create: `server/src/collection/service.ts`, `server/src/collection/routes.ts`
- Test: `server/test/bgg-collection.test.ts`, `server/test/collection-preview.test.ts`

**Interfaces:**
- Consumes: fixtures and confirmed facts from Task 1; `collection_entries` from Task 2.
- Produces:
  ```ts
  type ListName = 'owned' | 'wishlist' | 'want_to_play';
  // parse.ts; one item per <item>, not merged
  type ParsedCollectionItem = {
    bggId: number; name: string;
    own: boolean; wishlist: boolean; wishlistPriority: number | null; wantToBuy: boolean; wantToPlay: boolean;
  };
  function parseCollection(xml: string): ParsedCollectionItem[];
  // client.ts; null while BGG is preparing it, ApiError 404 for an unknown user
  collection(username: string, kind: 'base' | 'expansion'): Promise<ParsedCollectionItem[] | null>;
  // collection/service.ts
  type PreviewGame = { bggId: number; name: string; kind: 'base' | 'expansion'; lists: ListName[] };
  type Preview = { games: PreviewGame[]; removed: { bggId: number; list: ListName }[] };
  function toPreviewGames(base: ParsedCollectionItem[], expansions: ParsedCollectionItem[]): PreviewGame[];
  ```
  `POST /api/collection/import-preview` `{ username }` → 200 `Preview`, or 202 `{ status: 'preparing' }`.

- [x] **Step 1: Write the failing parser and mapping tests:**
  - `keeps names as text`: `1830` → `'1830'`, `007` → `'007'`.
  - `maps statuses to lists`: Cascadia → `['owned', 'want_to_play']`; Root (want to buy) → `['wishlist']`; priority 3 → `['wishlist']`; priority 5 → left out; previously owned only → left out; owned and wishlist → `['owned']`.
  - `combines several copies`: Azul once, `['owned', 'want_to_play']`.
  - `treats a game in both responses as one expansion`.
  - `reads an empty collection` → `[]`.
- [x] **Step 2: Write the failing API tests.** Extend `mockBgg` with `collection?: (params: URLSearchParams) => string | Response`.
  - `returns games and the user's removed entries`: includes Landmarks with `kind: 'expansion'`; `removed` holds this user's deleted entry, and not their live entry or another user's deleted one.
  - `answers 202 while either response is being prepared`, for each of the two; BGG is called exactly twice, with no retry of the 202.
  - `names an unknown user`: 404 `No BoardGameGeek user is named "nobody"`.
  - `answers 503 when BGG stays busy`: 503 from BGG, after the usual one retry.
  - `refuses a blank or 51-character username` → 400; `trims the username`; a username with `&` and a space reaches BGG as one encoded parameter.
  - `requires a login` → 401; `limits requests`: the 31st in a minute → 429 `Too many imports, try again in a minute`.
- [x] **Step 3: Run both files.** Expected: FAIL.
- [x] **Step 4: Implement the parser.** Use a second `XMLParser` with tag values left as text (`parseTagValue: false`).
- [x] **Step 5: Implement `BggClient.collection`.** Send no status filters. Share the token, User-Agent, 429/5xx retry and body check with `get`; only 202 and BGG's error document are handled differently. Neither is cached.
- [x] **Step 6: Implement the service and routes,** mounted at `/api/collection`. Add ratelimit binding `COLLECTION_LIMITER`, namespace `1003`, 30 per 60 s, keyed by user ID, to `wrangler.jsonc` and `Env`.
- [x] **Step 7: Run the whole server suite and type check.** Expected: PASS.
- [x] **Step 8: Describe the endpoint in `server/CLAUDE.md`, then commit** — `Preview a BoardGameGeek collection before importing it`

---

### Task 5: Store entries on the device

**Files:**
- Create: `src/app/collection/collection.types.ts`
- Modify: `src/app/sync/app-db.ts`, `src/app/sync/sync-store.ts`, `src/CLAUDE.md`
- Test: `src/app/sync/app-db.spec.ts` (new), `src/app/sync/sync-store.spec.ts`

**Interfaces:**
- Produces:
  ```ts
  // collection.types.ts
  type ListName = 'owned' | 'wishlist' | 'want_to_play';
  const LISTS: { name: ListName; label: string }[];  // Owned, Wishlist, Want to Play, in this order
  type GameIdentity = { bggId: number; name: string; kind: 'base' | 'expansion' };
  type CollectionEntry = GameIdentity & { id: string; list: ListName; createdAt?: string; updatedAt: string };
  // app-db.ts
  AppDb.collection_entries: Table<CollectionEntry, string>;   // MetaEntry key gains 'bggUsername'
  // sync-store.ts
  type Change =
    | { op: 'upsert'; table: SyncedTableName; record: { id: string } & Record<string, unknown> }
    | { op: 'remove'; table: SyncedTableName; id: string };
  SyncStore.apply(changes: Change[]): Promise<void>;
  ```

- [x] **Step 1: Write the failing tests:**
  - `upgrading keeps data and pulls everything again`: create a version 1 database with Dexie directly, holding a placeholder, an outbox entry, and `cursor` and `lastSyncAt` in `meta`; open `AppDb`; only `cursor` is gone.
  - `apply saves several changes and their outbox entries together, in order`.
  - `apply rolls everything back when one write fails`, and schedules nothing.
  - `apply with no changes` adds nothing and schedules nothing.
  - `apply schedules one sync`, after 2000 ms.
- [x] **Step 2: Run the frontend tests.** Expected: the new ones FAIL.
- [x] **Step 3: Implement.** `version(2)` adds `collection_entries: 'id, bggId, list'` and an `upgrade` that deletes `cursor`. `DEVICE_FIELDS.collection_entries` is `id, bggId, list, name, kind`. `upsert` and `remove` become one-item calls to `apply`. Use `bulkAdd` for the outbox so an import of 1,000 entries stays quick.
- [x] **Step 4: Run all frontend tests.** Expected: PASS, existing sync tests unchanged except where they mock `outbox.add`.
- [x] **Step 5: Mention `apply` in `src/CLAUDE.md`, then commit** — `Store collection entries on the device`

---

### Task 6: Change lists

**Files:**
- Create: `src/app/collection/entry-id.ts`, `src/app/collection/collection.service.ts`
- Test: `src/app/collection/entry-id.spec.ts`, `src/app/collection/collection.service.spec.ts`

**Interfaces:**
- Consumes: `SyncStore.apply`, `CollectionEntry`, `GameIdentity`, `ListName` (Task 5).
- Produces:
  ```ts
  function entryId(userId: string, bggId: number, list: ListName): Promise<string>;
  type ListChange = { added: CollectionEntry[]; removed: CollectionEntry[] };
  class CollectionService {
    readonly entries: Signal<CollectionEntry[] | undefined>;                 // undefined while loading
    readonly listsByGame: Signal<ReadonlyMap<number, ReadonlySet<ListName>>>;
    set(game: GameIdentity, list: ListName, on: boolean): Promise<ListChange>;
    undo(change: ListChange): Promise<void>;
    addAll(items: { game: GameIdentity; list: ListName }[]): Promise<void>;
  }
  ```

- [x] **Step 1: Write the failing tests:**
  - `entryId` gives the same valid version 5 UUID for the same input, and a different one when the user, game or list differs. Check the algorithm with a known vector: namespace `6ba7b810-9dad-11d1-80b4-00c04fd430c8`, name `www.example.com` → `2ed6657d-e927-568b-95e1-2665a8aea6a2`.
  - `adding to Owned takes the game off Wishlist`: one change with both; Want to Play stays.
  - `removing from Owned leaves Wishlist alone`.
  - `a game can be added to Wishlist while owned`.
  - `setting a list to what it already is` writes nothing and returns an empty change.
  - `undo` restores exactly what the change altered, both ways.
  - `addAll` writes one record per game and list when called twice or with a repeated item, applies the Wishlist rule, and drops a wishlist item for a game that is owned or being added to Owned.
- [x] **Step 2: Run them.** Expected: FAIL.
- [x] **Step 3: Implement.** Export the UUID step as `uuidV5(namespace: string, name: string)` for the vector test, using `crypto.subtle` SHA-1. Use one new random constant as the app's namespace, commented as never to change; the name is `<userId>:<bggId>:<list>`. Work out IDs before opening a transaction, because IndexedDB closes one that waits on anything else. As in `Placeholders.change`, give up if the user changed meanwhile.
- [x] **Step 4: Run all frontend tests.** Expected: PASS.
- [x] **Step 5: Commit** — `Add and remove games from lists`

---

### Task 7: Fill in game details

**Files:**
- Create: `src/app/collection/details-loader.ts`
- Modify: `src/app/games/games-api.ts`, `src/app/games/game-repository.ts`, `src/app/app.config.ts`
- Test: `src/app/collection/details-loader.spec.ts`, `src/app/games/game-repository.spec.ts`

**Interfaces:**
- Consumes: `POST /api/games/load` (Task 3), `CollectionService.entries` (Task 6).
- Produces:
  ```ts
  GamesApi.load(ids: number[]): Promise<Game[]>;
  GameRepository.load(ids: number[]): Promise<number[]>;   // saves them, returns the IDs received
  class DetailsLoader {
    readonly progress: Signal<{ loaded: number; total: number } | null>;  // null when nothing is missing
    start(): void;
  }
  ```

- [x] **Step 1: Write the failing tests** with fake timers and a mocked HTTP layer:
  - `loads missing games 20 at a time, one request after another`: 45 listed → requests of 20, 20 and 5, the next only after the last is saved.
  - `asks once for a game on two lists`.
  - `refreshes copies older than 30 days`, after the missing ones; they don't count in `progress`.
  - `doesn't ask again for a game the server left out`, and `progress` becomes null.
  - `waits a minute after a failure`, then continues; the same for a 429.
  - `waits while offline or logged out, and continues after`.
  - `loads games that arrive by sync later`.
  - `stops when the user changes`: an answer for the old user isn't saved in the new user's database.
- [x] **Step 2: Run them.** Expected: FAIL.
- [x] **Step 3: Implement.** Hold Web Lock `bg-tracker-details` for each run and work out what is missing again once it is held. Skip the lock where `navigator.locks` is missing, as `SyncEngine` does. Start it next to `SyncEngine.start()` in `app.config.ts`.
- [x] **Step 4: Run all frontend tests.** Expected: PASS.
- [x] **Step 5: Commit** — `Load details for games on a list`

---

### Task 8: Work out the rows

**Files:**
- Create: `src/app/collection/collection-rows.ts`
- Test: `src/app/collection/collection-rows.spec.ts`

**Interfaces:**
- Consumes: `CollectionEntry`, `CachedGame`.
- Produces:
  ```ts
  type View = 'all' | ListName;
  type CollectionRow = GameIdentity & {
    thumbnailUrl: string | null;
    minPlayers: number | null; maxPlayers: number | null;     // with owned expansions
    minTime: number | null; maxTime: number | null; playingTime: number | null; weight: number | null;
    expansionCount: number;
    lists: ReadonlySet<ListName>;
  };
  type SortKey = 'name' | 'players' | 'minutes' | 'weight';
  function buildRows(entries: CollectionEntry[], games: ReadonlyMap<number, CachedGame>, view: View): CollectionRow[];
  function sortRows(rows: CollectionRow[], key: SortKey, descending: boolean): CollectionRow[];
  function ownedExpansions(base: CachedGame, owned: ReadonlySet<number>, games: ReadonlyMap<number, CachedGame>): number[];
  function playersWithExpansions(base: CachedGame, expansions: CachedGame[]): { min: number | null; max: number | null };
  ```

- [x] **Step 1: Write the failing tests:**
  - `a game on two lists is one row in All`, with both lists.
  - `an owned expansion is counted under its owned base game` and has no row in Owned or All. The link is found from either game's stored copy.
  - `an expansion with two owned base games is counted by both`.
  - `an expansion gets its own row` when its base game isn't owned; when neither copy is stored; always in Wishlist and Want to Play; and in All when it is on either of those as well as Owned.
  - `an expansion moves under its base game once the link is known`: the same entries, before and after adding the stored copy.
  - `players include owned expansions`: base 2–4 with 1–4 and 5–6 → 1–6. Missing limits are ignored. Minutes and weight stay the base game's.
  - `a game without a stored copy` uses the entry's name and kind, with null for the rest.
  - `sorting`: names ignore case; players by lowest, then highest; minutes by ruling 4; games with no value come last in both directions; ties go by name.
- [x] **Step 2: Run them.** Expected: FAIL.
- [x] **Step 3: Implement as pure functions,** with no Angular or Dexie imports beyond types.
- [x] **Step 4: Run them.** Expected: PASS.
- [x] **Step 5: Commit** — `Work out collection rows and expansions`

---

### Task 9: The Collection tab

**Files:**
- Create: `src/app/collection/collection-page/collection-page.ts`, `.html`
- Modify: `src/app/app.routes.ts`, `src/app/shell/shell.ts`, `src/CLAUDE.md`
- Test: `src/app/collection/collection-page/collection-page.spec.ts`, `src/app/shell/shell.spec.ts`

**Interfaces:**
- Consumes: `CollectionService` (6), `DetailsLoader.progress` (7), `buildRows`, `sortRows` (8).
- Produces: route `/collection?list=all|owned|wishlist|want_to_play`; tab `{ path: '/collection', label: 'Collection', icon: 'fa-layer-group' }` after Games.

- [x] **Step 1: Write the failing tests:**
  - `opens All on a computer and Owned on a phone` with no `list`; `list=all` on a phone, or an unknown value, shows the default.
  - `choosing a list changes the address`, replacing the current history entry so Back leaves the tab.
  - `tab counts are row counts`, and the name filter doesn't change them.
  - `filters by name`, ignoring case; nothing matching shows `No games match "xyz".`
  - `a checkbox changes the list`, is named `Root: Owned`, and ticking Owned unticks Wishlist.
  - `offers Undo when a row leaves the list on screen`: `Removed Cascadia from Owned.` with an Undo button that restores it; no message when the row stays; gone after 8 s. Moving a game from Wishlist by ticking Owned says `Moved Root to Owned.`
  - `sorts by a column heading`, reverses on the second click, and sets `aria-sort`.
  - `shows "Loading details · 40 of 120"` from `progress`.
  - `empty lists`: Owned and All offer Import and Search games; Wishlist says `Nothing on your Wishlist yet.`, Want to Play `Nothing on your Want to Play list yet.` Nothing is shown as empty while entries are still loading.
  - `a failed save` shows an error and the checkbox returns to its stored state.
  - `phone rows` link to `/games/<id>` and have no checkboxes.
- [x] **Step 2: Run them.** Expected: FAIL.
- [x] **Step 3: Implement to match the mockups.** Choose table or rows with `matchMedia('(min-width: 760px)')` as a signal, so only one is in the page. Reuse `formatPlayers` (with no best counts), `formatTime` and search's picture-or-dice pattern. Show dashes for missing values and an `Expansion` badge on expansion rows. Undo is a `role="status"` message above the bottom tabs. Include `<app-bgg-credit>`, as BGG data is shown.
- [x] **Step 4: Run all frontend tests.** Expected: PASS.
- [x] **Step 5: Look at it** with `npm run dev:api` and `npm run dev:web`, in light and dark, at 375px, 760px and 1280px wide. Compare with the mockups. Add about 500 entries and check that typing in the filter stays smooth; if it doesn't, add `content-visibility: auto` to the rows and note it.
- [x] **Step 6: Add `collection/` to the structure in `src/CLAUDE.md`, then commit** — `Add the Collection tab`

---

### Task 10: Lists on the game page

**Files:**
- Create: `src/app/collection/list-buttons.ts`
- Modify: `src/app/games/game-page/game-page.ts`, `.html`
- Test: `src/app/collection/list-buttons.spec.ts`, `src/app/games/game-page/game-page.spec.ts`

**Interfaces:**
- Consumes: `CollectionService` (6), `ownedExpansions`, `playersWithExpansions` (8).
- Produces: `<app-list-buttons [game]="GameIdentity" [lists]="ListName[]" />`; `lists` defaults to all three.

- [x] **Step 1: Write the failing tests:**
  - `shows and switches each list`, with `aria-pressed` and the name `Root: Wishlist`.
  - `shows an error when saving fails`.
  - Game page: `expansions have an Owned button`, which saves `kind: 'expansion'` with the expansion's name even with no stored copy.
  - Game page: `owned expansions come first`, otherwise in the existing order. The order is fixed when the page opens, so a row doesn't jump when tapped.
  - Game page: `shows "1–6 with yours"` only when owned expansions change the range.
  - Game page: an expansion's page has all three buttons, and its **Expands** list has none.
- [x] **Step 2: Run them.** Expected: FAIL.
- [x] **Step 3: Implement.** The expansion's link and button sit side by side, not one inside the other.
- [x] **Step 4: Run all frontend tests, then check the page** at 375px, where the three buttons may wrap but not overflow, with a base game that has many expansions.
- [x] **Step 5: Commit** — `Change a game's lists from its page`

---

### Task 11: The import screen

**Files:**
- Create: `src/app/collection/import/import-plan.ts`, `import-api.ts`, `import-page.ts`, `import-page.html`
- Modify: `src/app/app.routes.ts`
- Test: `src/app/collection/import/import-plan.spec.ts`, `import-page.spec.ts`

**Interfaces:**
- Consumes: `POST /api/collection/import-preview` (4), `CollectionService.entries`, `addAll` (6), `SyncEngine.runNow()`.
- Produces:
  ```ts
  type Preview = { games: (GameIdentity & { lists: ListName[] })[]; removed: { bggId: number; list: ListName }[] };
  type ImportRow = { game: GameIdentity; lists: ListName[] };
  type ImportPlan = { fresh: ImportRow[]; removedBefore: ImportRow[]; already: number };
  function planImport(preview: Preview, entries: CollectionEntry[], pendingRemovals: { bggId: number; list: ListName }[]): ImportPlan;
  ImportApi.preview(username: string): Promise<Preview | 'preparing'>;
  ```
  Route `/collection/import`, title `Import`, `data: { back: '/collection' }`.

- [x] **Step 1: Write the failing `planImport` tests:**
  - `sorts games into new, removed before and already there`; `already` counts games with nothing left to add.
  - `splits a game` whose Want to Play was removed but Owned is new: one row in each section, each with its own list.
  - `counts removals still waiting to sync` as removed before.
  - `an entry that is on the list now` is never removed before, even if the server says so.
  - `doesn't offer Wishlist for a game that is owned`.
  - `sorts each section by name`.
- [x] **Step 2: Write the failing screen tests,** with fake timers:
  - `syncs, then asks every 5 seconds while BGG prepares`, showing `BoardGameGeek is preparing your collection…`.
  - `gives up after 2 minutes`: `BoardGameGeek is taking longer than usual. Try again in a few minutes.`
  - `Cancel and leaving the page stop asking`, and a late answer is ignored.
  - `shows the review`: `42 games to add · 120 already in your lists`; New ticked, Removed before unticked; the button reads `Add 41 games`, `Add 1 game`, and is disabled at 0.
  - `select all and none work per section`, and don't touch the other.
  - `adds exactly what is ticked`, once when pressed twice, then opens `/collection`.
  - `stays on the review with an error when saving fails`.
  - Messages: nothing to add `Your lists already have everything from BoardGameGeek.`; empty collection `This BoardGameGeek collection has no games to import.`; unknown user and busy show the server's text.
  - `asks to log in when the login expires while waiting`, linking to `/login`, with nothing added.
  - `offline` shows `Importing needs a connection`; going offline on the review still allows Add.
  - `remembers the last username` from `meta`.
- [x] **Step 3: Run them.** Expected: FAIL.
- [x] **Step 4: Implement.** Work out pending removals from the outbox: `collection_entries` deletes carry only an ID, so compare each with `entryId` for the preview's games and lists. `runNow()` resolves even when a sync fails; carry on, as pending removals cover that. Rows are labels with checkboxes showing the name and its lists. Progress and results are announced with `role="status"`.
- [x] **Step 5: Run all frontend tests.** Expected: PASS.
- [x] **Step 6: Commit** — `Import a BoardGameGeek collection`

---

### Task 12: Check the whole thing

- [x] **Step 1: Run everything:** server tests and types, frontend tests, `npm run test:scripts`, `npm run build`. Expected: all pass, with the build under its limit.
- [x] **Step 2: Try it locally** on a build served by `npm run dev:api`, after `npm --prefix server run db:migrate:local`, with a test account: import a real collection; remove a game and import again (it is unticked under Removed before); go offline in the browser, change a list, reconnect.
- [x] **Step 3: Check an upgrade:** open the app with a database made by `main`, then load this branch. Placeholders are still there and entries from another browser arrive.
- [x] **Step 4: Check two devices:** in two browser profiles, take both offline, add one game to Owned in one and Want to Play in the other, reconnect both. Both lists have it on both.
- [x] **Step 5: Ask the owner before deploying.** Deploying needs `npm --prefix server run db:migrate:remote` first, then `npm run deploy`. Afterwards, import the largest collection on the live app and look in the Worker's logs for CPU limit errors. If there are any, use the fallback in the spec's "Check first", point 4.
- [x] **Step 6: Go through the spec's "Done when" list** on the deployed app, with the owner doing the phone check.
