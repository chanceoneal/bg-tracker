# Piece 1: Games and Offline Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** BoardGameGeek search, game pages and placeholder games that work offline, on top of a general sync layer (Dexie on the device, D1 on the server), inside the new app frame (bottom tabs on phones, side menu on computers).

**Architecture:** The Worker gains a BGG client, a `games` cache in D1, an image proxy, a daily cron, and a sync API (`push`/`pull`) driven by a table registry. The Angular app gains a per-user Dexie database, a `SyncStore` that features write through, a `SyncEngine` that pushes and pulls under a Web Lock, and the frame, search, game and placeholder screens. Features read from Dexie with live queries, so screens update when sync brings in changes.

**Tech Stack:** Hono 5 + D1 + Workers Rate Limiting + Cron Triggers + Cache API, `fast-xml-parser` 5, Valibot; Angular 21 (zoneless, signals, standalone), Dexie 4, `fake-indexeddb` 6 for tests, Tailwind 4, FontAwesome 7, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-17-piece-1-games-and-offline-design.md` (approved). Frame: `docs/superpowers/specs/2026-12-18-ui-mockups-design.md` and the mockup page `docs/mockups/index.html` (screens `frame-play`, `games-search`, `games-search-offline`, `game-page`, `game-offline-missing`, `placeholder`). Open the mockup page in a browser and match its layout.

## Global Constraints

- Every API error is JSON `{ "error": string }`; expected failures throw `ApiError(message, status)` (`server/src/errors.ts`).
- D1 columns are snake_case; API fields are camelCase.
- `BGG_TOKEN` is a Worker secret, sent to BGG as `Authorization: Bearer <token>` with a `User-Agent` starting `BgTracker`. It never reaches the browser.
- BGG credit: "Powered by BGG" logo linked to `https://boardgamegeek.com` on the search page and every game page; each game page links to `https://boardgamegeek.com/boardgame/<bggId>`. Use the official logo from BGG's branding page, saved as `public/powered-by-bgg.svg` (or `.png`); if it can't be fetched, use the text "Powered by BGG" as the link and ledger it.
- BGG retry: one retry after 2 s on 429 or 5xx, then 503 `BoardGameGeek is busy, try again shortly`.
- Freshness: server game data refreshes after 30 days; device game copies refresh after 1 day (when online).
- Search: `q` at least 2 characters (400 `Search needs at least 2 characters`), at most 20 IDs per search, cached 24 h keyed by the lowercased, trimmed query, rate limited 30 per minute per user (429 `Too many searches, try again in a minute`).
- `GET /api/games?ids=` accepts 1 to 50 IDs (400 otherwise), D1 only.
- Sync push: at most 100 mutations per request (400 otherwise). Pull: at most 500 records per page.
- Backoff after a failed sync run: 5 s, 15 s, 60 s, then every 300 s. Periodic sync every 300 s while open and online. Local write schedules a sync 2 s later.
- Device database name: `bg-tracker-<userId>`. Web Lock name: `bg-tracker-sync`.
- Exact copy: `Log in to sync · N changes waiting`, `N changes haven't synced and will be lost.`, `Searching BoardGameGeek needs a connection`, `Add "⟨query⟩" as a placeholder game`, `This game isn't available offline yet.`, sync labels `Synced`, `Syncing…`, `N waiting`, `Offline`, `Log in to sync`, `Sync problem`.
- Frame breakpoint: 760px (side menu at 760px and wider, bottom tabs below).
- Every component supports light and dark (`dark:` variants). Tailwind only, no custom CSS unless unavoidable.
- The production build stays within the existing budget (initial 1 MB error).
- Server tests: `cd server && npx vitest run`. Frontend tests: `npx ng test --watch=false` from the repo root. Server type check: `cd server && npx tsc --noEmit`.

## Rulings made while planning

These change or settle points the spec left open. Executors follow them; the final message lists them for the owner.

1. **Search returns full `Game` objects**, not summaries, in `{ base: Game[], expansions: Game[] }`. The spec wants any game seen in search to open offline, and the device can only do that if it has the details. Cost if wrong: larger search responses (~20 descriptions).
2. **No `gameLinks` store on the device.** Each cached `Game` carries its `expansions` and `baseGames` arrays. Cost if wrong: none; a store can be added with a schema bump.
3. **Keep the image proxy** (`/img/bgg/*`). The API rewrites `cf.geekdo-images.com` URLs to `/img/bgg/<path>`, so the service worker caches them same-origin. Checking whether ngsw caches opaque cross-origin images reliably on iPhone Safari costs more than the proxy.
4. **Entities are decoded at parse time** (`fast-xml-parser` with `htmlEntities: true`), and the description is shown with `whitespace-pre-line`. Decoding doesn't change BGG's content; storing raw text would need a separate decoder in the browser.
5. **Best player count rule:** a player count is "best" when its Best votes exceed both its Recommended and its Not Recommended votes. Counts like `4+` are ignored. `best_players` is stored as `3,4`; the API returns `bestPlayers: number[]`.
6. **Landing page is `/games`.** The empty Home page is deleted; `/home` and `''` redirect to `/games`. The frame shows only the Games tab until later pieces add theirs.
7. **The app sends the login token with API calls** through a new HTTP interceptor (today nothing sends it). A 401 from any non-auth API call marks the session expired.
8. **`User` gains `username`**, which the server already returns.
9. **Logout confirmation uses `window.confirm`**, with the exact copy above.
10. **"Seen before"** merges unmatched placeholders and recently viewed games, newest first (placeholder `updatedAt`, game `viewedAt`), at most 10. Below 2 characters it shows the 10 most recent with no BGG sections.
11. **Device status `error` ("Sync problem")** is shown when the last run failed with a non-network error (5xx, unexpected response) or rejected a mutation; it clears after the next fully successful run. The rejection reason stays visible in the sync details until then.

## Review Focus

1. **A BGG `thing` response that omits an ID** (deleted game, bad ID): the API returns 404 `Game not found` for `/api/games/:bggId`, and search simply leaves it out. Test in Task 3 and Task 4.
2. **Two tabs open at once:** only one sync run at a time (Web Lock), and a write in one tab appears in the other through the shared IndexedDB. The lock test is in Task 12.
3. **Logging in as a different user on the same device:** the first user's placeholders never appear for the second. Test in Task 10.
4. **A pull that arrives while a local edit is still in the outbox** must not overwrite it, and a tombstone from the server removes the local record. Test in Task 12.
5. **An upsert for an ID owned by another user** is rejected even though the device chose the ID, and doesn't change that user's row. Test in Task 6.

---

## File Structure

**Server (`server/`)**

| File | Responsibility |
|---|---|
| `migrations/0002_games.sql` | `games`, `game_links` |
| `migrations/0003_sync.sql` | `sync_seq` (seeded with one row, `seq = 0`), `sync_mutations`, `placeholder_games` |
| `src/bgg/parse.ts` | XML → `ParsedSearchItem[]` / `ParsedGame[]` |
| `src/bgg/client.ts` | `BggClient`: fetch, token, User-Agent, retry, batching |
| `src/games/types.ts` | `Game`, `GameRef` API types |
| `src/games/store.ts` | D1 reads and writes for games and links, row → `Game` |
| `src/games/service.ts` | `GamesService`: get-or-fetch, search ranking, cache |
| `src/games/routes.ts` | `/api/games/*` |
| `src/images/routes.ts` | `/img/bgg/*` proxy (mounted outside `/api`) |
| `src/sync/tables.ts` | Registry of synced tables |
| `src/sync/service.ts` | `push`, `pull` |
| `src/sync/routes.ts` | `/api/sync/*` |
| `src/cron.ts` | `scheduled` handler: refresh stale games, delete old `sync_mutations` |
| `src/validation.ts` | `rejectInvalid` moved out of `auth/routes.ts` for reuse |
| `test/fixtures/bgg.ts` | XML fixture strings |
| `test/bgg-mock.ts` | `mockBgg()` fetch spy helper |

**Frontend (`src/app/`)**

| File | Responsibility |
|---|---|
| `services/auth.service.ts` | + `user`, `sessionExpired`, `markSessionExpired()`, expiry from `exp` |
| `services/auth.interceptor.ts` | Bearer token on `/api/` calls, 401 → session expired |
| `sync/app-db.ts` | Dexie `AppDb` class and record types |
| `sync/db.service.ts` | Opens/deletes the current user's `AppDb` |
| `sync/live-signal.ts` | `liveSignal()` wraps Dexie `liveQuery` as a signal |
| `sync/network.service.ts` | `online` signal |
| `sync/sync-store.ts` | `upsert`, `remove`, `pending` |
| `sync/sync-engine.ts` | Sync runs, status, triggers, backoff |
| `sync/logout.service.ts` | Pending-changes warning, delete database, log out |
| `games/game.types.ts` | `Game`, `GameRef`, `PlaceholderGame`, `SeenItem` |
| `games/games-api.ts` | HTTP calls to `/api/games/*` |
| `games/game-repository.ts` | Device copies, refresh, recent views, Seen before |
| `games/placeholders.ts` | Create, rename, delete, match placeholders |
| `games/search/search.ts`, `.html` | `/games` |
| `games/game-page/game-page.ts`, `.html` | `/games/:bggId` |
| `games/placeholder-page/placeholder-page.ts`, `.html` | `/games/p/:id` |
| `games/bgg-credit.ts` | "Powered by BGG" link component |
| `shell/shell.ts`, `.html` | The frame: header, tabs, side menu, banner, `<router-outlet>` |
| `shell/sync-status.ts` | Sync pill and details popover |
| `shell/account-menu.ts` | Avatar menu: who, theme toggle, logout |

Deleted: `sidebar/`, `home/`. `theme-toggle/` stays and moves into the account menu.

---

### Task 1: Parse BGG XML

**Files:**
- Modify: `server/package.json` (add `fast-xml-parser@^5.12.1`)
- Create: `server/src/bgg/parse.ts`, `server/test/fixtures/bgg.ts`
- Test: `server/test/bgg-parse.test.ts`

**Interfaces:**
- Produces:
  ```ts
  type ParsedSearchItem = { bggId: number; name: string; year: number | null };
  type ParsedGame = {
    bggId: number; kind: 'base' | 'expansion'; name: string; year: number | null;
    minPlayers: number | null; maxPlayers: number | null; bestPlayers: number[];
    minTime: number | null; maxTime: number | null; playingTime: number | null;
    weight: number | null; bggRating: number | null; bggRatingsCount: number | null;
    description: string; imageUrl: string | null; thumbnailUrl: string | null;
    expansions: { bggId: number; name: string }[];   // links without inbound
    baseGames: { bggId: number; name: string }[];    // boardgameexpansion links with inbound="true"
  };
  function parseSearch(xml: string): ParsedSearchItem[];  // deduped by bggId, BGG order kept
  function parseThings(xml: string): ParsedGame[];
  ```

- [ ] **Step 1: Write fixtures** in `test/fixtures/bgg.ts` as exported template strings, in BGG XML API2's shape (`<items><item type="boardgame" id="…">`, `<name type="primary" value="…"/>`, `<yearpublished value="…"/>`, `<poll name="suggested_numplayers"><results numplayers="3"><result value="Best" numvotes="…"/>…`, `<statistics><ratings><usersrated/><average/><averageweight/>`, `<link type="boardgameexpansion" id name [inbound="true"]/>`):
  - `CASCADIA_THING`: base game 295947 "Cascadia", 2021, 1–4 players, poll making 2 and 3 best (and 4 not), times 30/45/45, weight 1.85, average 7.9, usersrated 60000, a description containing `&amp;` and `&#10;`, image and thumbnail on `cf.geekdo-images.com`, two expansion links (one is 314343 "Cascadia: Landmarks"), plus an alternate `<name type="alternate">`.
  - `LANDMARKS_THING`: `type="boardgameexpansion"` 314343 with two inbound base links (295947 "Cascadia", 999001 "Cascadia Junior").
  - `SPARSE_THING`: base game 123 with no `yearpublished`, no poll results, no image, weight `0`.
  - `SEARCH`: four items for query "cascadia", in this order: 295947 (`type="boardgame"`), 314343, 295947 again (`type="boardgameexpansion"`), 400001 with no `yearpublished`.
  - `EMPTY_ITEMS`: `<items total="0"></items>`.

- [ ] **Step 2: Write the failing tests**

  ```ts
  it('parses a base game with stats, best counts, links and decoded text', () => {
    const [g] = parseThings(CASCADIA_THING);
    expect(g).toMatchObject({ bggId: 295947, kind: 'base', name: 'Cascadia', year: 2021, minPlayers: 1, maxPlayers: 4,
      bestPlayers: [2, 3], minTime: 30, maxTime: 45, playingTime: 45, weight: 1.85, bggRating: 7.9, bggRatingsCount: 60000 });
    expect(g.description).toContain('&');      // decoded, no '&amp;'
    expect(g.description).toContain('\n');
    expect(g.expansions).toContainEqual({ bggId: 314343, name: 'Cascadia: Landmarks' });
    expect(g.baseGames).toEqual([]);
  });
  it('parses an expansion with two base games', () => {
    const [g] = parseThings(LANDMARKS_THING);
    expect(g.kind).toBe('expansion');
    expect(g.baseGames).toEqual([{ bggId: 295947, name: 'Cascadia' }, { bggId: 999001, name: 'Cascadia Junior' }]);
  });
  it('turns missing fields into null or empty', () => {
    const [g] = parseThings(SPARSE_THING);
    expect(g).toMatchObject({ year: null, bestPlayers: [], imageUrl: null, thumbnailUrl: null, weight: null });
  });
  it('dedupes search items and keeps BGG order', () => {
    const items = parseSearch(SEARCH);
    expect(items.map(i => i.bggId)).toEqual([295947, 314343, 400001]);
    expect(items.find(i => i.year === null)).toBeDefined();
  });
  it('returns [] for empty results', () => {
    expect(parseSearch(EMPTY_ITEMS)).toEqual([]);
    expect(parseThings(EMPTY_ITEMS)).toEqual([]);
  });
  ```

- [ ] **Step 3: Run them to verify they fail**

  Run: `cd server && npx vitest run test/bgg-parse.test.ts`
  Expected: FAIL, cannot resolve `../src/bgg/parse.js`.

- [ ] **Step 4: Implement `parse.ts`**

  `XMLParser` with `ignoreAttributes: false`, `attributeNamePrefix: ''`, `htmlEntities: true`, and `isArray` for `item`, `name`, `link`, `results`, `result`, `poll`. Weight `0` and rating `0` mean "no data" → `null`. Best rule: Ruling 5.

- [ ] **Step 5: Run them to verify they pass**

  Run: `cd server && npx vitest run test/bgg-parse.test.ts`
  Expected: PASS (5 tests).

- [ ] **Step 6: Commit**

  ```bash
  git add server/package.json server/package-lock.json server/src/bgg/parse.ts server/test/fixtures/bgg.ts server/test/bgg-parse.test.ts
  git commit -m "Parse BoardGameGeek search and thing XML"
  ```

### Task 2: BGG client

**Files:**
- Create: `server/src/bgg/client.ts`, `server/test/bgg-mock.ts`
- Modify: `server/src/env.ts` (add `BGG_TOKEN?: string` and `BGG_RETRY_DELAY_MS?: string`), `server/vitest.config.ts` (bindings `BGG_TOKEN: 'test-bgg-token'`, `BGG_RETRY_DELAY_MS: '0'`), `server/.dev.vars.example` (add `BGG_TOKEN=`)
- Test: `server/test/bgg-client.test.ts`

**Interfaces:**
- Consumes: `parseSearch`, `parseThings` (Task 1).
- Produces:
  ```ts
  class BggClient {
    constructor(token: string | undefined, retryDelayMs?: number /* 2000 */, sleep?: (ms: number) => Promise<void>);
    search(query: string): Promise<ParsedSearchItem[]>;
    things(ids: number[]): Promise<ParsedGame[]>;   // batches of 20, sequential
  }
  // test/bgg-mock.ts
  function mockBgg(routes: { search?: string | Response | (() => Response); thing?: (ids: number[]) => string | Response }): MockInstance;
  ```
  `mockBgg` spies on `globalThis.fetch`, answers `boardgamegeek.com/xmlapi2/search` and `/thing` (parsing the `id` query param), passes any other URL to the real fetch, and is restored in `afterEach` (`vi.restoreAllMocks()`). Spying on `globalThis.fetch` reaches Worker code in this test runtime (checked while planning).

  Routes build the client as `new BggClient(env.BGG_TOKEN, Number(env.BGG_RETRY_DELAY_MS ?? 2000))`, so API tests retry without waiting. A missing `BGG_TOKEN` throws `ApiError('BoardGameGeek is not configured', 500)` and logs it.

- [ ] **Step 1: Write the failing tests**

  ```ts
  it('sends the token and a BgTracker User-Agent to the search URL', async () => {
    const spy = mockBgg({ search: SEARCH });
    await new BggClient('tok').search('cascadia');
    const req = new Request(spy.mock.calls[0][0] as RequestInfo, spy.mock.calls[0][1]);
    expect(req.url).toBe('https://boardgamegeek.com/xmlapi2/search?query=cascadia&type=boardgame%2Cboardgameexpansion');
    expect(req.headers.get('authorization')).toBe('Bearer tok');
    expect(req.headers.get('user-agent')).toMatch(/^BgTracker/);
  });
  it('requests things in batches of 20 with stats', async () => {
    const seen: number[][] = [];
    mockBgg({ thing: ids => { seen.push(ids); return EMPTY_ITEMS; } });
    await new BggClient('tok').things(Array.from({ length: 45 }, (_, i) => i + 1));
    expect(seen.map(b => b.length)).toEqual([20, 20, 5]);
  });
  it('retries a 429 once after 2 seconds', async () => {
    const sleeps: number[] = [];
    let calls = 0;
    mockBgg({ search: () => (++calls === 1 ? new Response('', { status: 429 }) : new Response(SEARCH)) });
    const items = await new BggClient('tok', 2000, async ms => { sleeps.push(ms); }).search('cascadia');
    expect(sleeps).toEqual([2000]);
    expect(items.length).toBeGreaterThan(0);
  });
  it('gives a 503 ApiError when the retry also fails', async () => {
    mockBgg({ search: () => new Response('', { status: 502 }) });
    await expect(new BggClient('tok', 0).search('x')).rejects.toMatchObject({ status: 503, message: 'BoardGameGeek is busy, try again shortly' });
  });
  ```

- [ ] **Step 2: Run them to verify they fail**

  Run: `cd server && npx vitest run test/bgg-client.test.ts`
  Expected: FAIL, cannot resolve `../src/bgg/client.js`.

- [ ] **Step 3: Implement `BggClient`** and `mockBgg`. Default `sleep` is `setTimeout`-based.

- [ ] **Step 4: Run them to verify they pass**

  Run: `cd server && npx vitest run test/bgg-client.test.ts`
  Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

  ```bash
  git add server/src/bgg/client.ts server/src/env.ts server/vitest.config.ts server/.dev.vars.example server/test/bgg-mock.ts server/test/bgg-client.test.ts
  git commit -m "Add a BoardGameGeek client with token, batching and one retry"
  ```

### Task 3: Store games in D1 and serve game pages

**Files:**
- Create: `server/migrations/0002_games.sql`, `server/src/games/types.ts`, `server/src/games/store.ts`, `server/src/games/service.ts`, `server/src/games/routes.ts`, `server/src/validation.ts`
- Modify: `server/src/index.ts` (mount `/games`), `server/src/auth/routes.ts` (import `rejectInvalid` from `validation.ts`)
- Test: `server/test/games.test.ts`

**Interfaces:**
- Consumes: `BggClient`, `ParsedGame` (Tasks 1–2), `mockBgg`.
- Produces:
  ```ts
  // games/types.ts (the frontend mirrors these in Task 14)
  type GameRef = { bggId: number; name: string };
  type Game = Omit<ParsedGame, 'expansions' | 'baseGames'> & { fetchedAt: string; expansions: GameRef[]; baseGames: GameRef[] };
  // games/store.ts
  function upsertGames(db: D1Database, games: ParsedGame[], fetchedAt: string): Promise<void>;  // one batch; replaces each game's links from its side
  function getGames(db: D1Database, ids: number[]): Promise<Game[]>;   // with links, image URLs rewritten
  function staleGameIds(db: D1Database, olderThan: string, limit: number): Promise<number[]>;  // oldest first
  function proxiedImageUrl(url: string | null): string | null;  // https://cf.geekdo-images.com/<p> → /img/bgg/<p>; other hosts unchanged
  // games/service.ts
  class GamesService {
    constructor(db: D1Database, bgg: BggClient, now?: () => Date);
    getGame(bggId: number): Promise<Game>;          // D1, fetching first when missing or older than 30 days; 404 'Game not found'
    getCached(ids: number[]): Promise<Game[]>;
  }
  ```
  Routes (all behind `authenticate`): `GET /api/games/:bggId` → `{ game }` (400 `Invalid game id` unless a positive integer); `GET /api/games?ids=1,2` → `{ games }` (Global Constraints). Register `/games/search` in Task 4 *before* `/:bggId`.

  `game_links` keeps `(base_bgg_id, expansion_bgg_id)` as primary key with `base_name` and `expansion_name`. When a base game is stored, its outgoing links are replaced (`DELETE … WHERE base_bgg_id = ?`, then insert); when an expansion is stored, its inbound links are replaced (`DELETE … WHERE expansion_bgg_id = ?`). Index `game_links(expansion_bgg_id)` and `games(fetched_at)`.

- [ ] **Step 1: Write the failing tests**

  ```ts
  it('fetches a game from BGG on first view and stores it', async () => {
    const { token } = await registerUser();
    const spy = mockBgg({ thing: () => CASCADIA_THING });
    const res = await api('/api/games/295947', auth(token));
    expect(res.status).toBe(200);
    const { game } = await res.json<{ game: Game }>();
    expect(game).toMatchObject({ bggId: 295947, name: 'Cascadia', bestPlayers: [2, 3] });
    expect(game.imageUrl).toMatch(/^\/img\/bgg\//);
    expect(spy).toHaveBeenCalledTimes(1);
  });
  it('serves from D1 within 30 days without calling BGG', async () => { /* seed via upsertGames with fetchedAt = 29 days ago; spy not called */ });
  it('refetches after 30 days', async () => { /* fetchedAt = 31 days ago; spy called once; fetchedAt updated */ });
  it('reads links from either side', async () => {
    /* upsertGames([LANDMARKS]) only → getGames([314343])[0].baseGames has both base games, and getGames on a seeded 295947 row lists 314343 in expansions */
  });
  it('returns 404 when BGG has no such game', async () => { mockBgg({ thing: () => EMPTY_ITEMS }); /* status 404, { error: 'Game not found' } */ });
  it('returns 400 for a non-numeric id', async () => { /* GET /api/games/abc → 400 */ });
  it('requires login', async () => { /* no header → 401 */ });
  it('returns cached games by ids from D1 only and rejects 51 ids', async () => { /* spy not called; ids=1..51 → 400 */ });
  ```
  Add `auth(token)` (headers with `Authorization: Bearer`) to `test/helpers.ts`.

- [ ] **Step 2: Run them to verify they fail**

  Run: `cd server && npx vitest run test/games.test.ts`
  Expected: FAIL (404 Not found from Hono, or missing modules).

- [ ] **Step 3: Write the migration, store, service and routes** as the Interfaces block says. Store `best_players` as a comma string (Ruling 5). `getGames` reads links with one query per direction using `IN (…)`.

- [ ] **Step 4: Run them to verify they pass, and the whole suite**

  Run: `cd server && npx vitest run && npx tsc --noEmit`
  Expected: all pass, no type errors.

- [ ] **Step 5: Commit**

  ```bash
  git add server/migrations/0002_games.sql server/src server/test
  git commit -m "Store BoardGameGeek games in D1 and serve game pages"
  ```

### Task 4: Search

**Files:**
- Modify: `server/src/games/service.ts`, `server/src/games/routes.ts`, `server/src/env.ts` (`GAMES_LIMITER: RateLimit`), `server/wrangler.jsonc` (ratelimit `GAMES_LIMITER`, `namespace_id` `"1002"`, limit 30, period 60)
- Test: `server/test/games-search.test.ts`

**Interfaces:**
- Consumes: `GamesService`, `getGames`, `upsertGames` (Task 3).
- Produces: `GamesService.search(query: string): Promise<{ base: Game[]; expansions: Game[] }>`; route `GET /api/games/search?q=` (rate limited by `c.get('user').userId`, then validated).

  Algorithm: normalize `q` (trim, lowercase) → check `caches.default` under `https://cache.bg-tracker/games-search?q=<encoded normalized>` → BGG search → pick up to 20 IDs: exact name matches (case-insensitive), then names starting with the query, then the rest, each in BGG's order → `things()` only for IDs missing from D1 or older than 30 days → `getGames` → split by `kind` → within each section, exact matches first, then by `bggRatingsCount` descending (nulls last); IDs BGG didn't return are dropped → store the JSON in the cache with `Cache-Control: max-age=86400`.

- [ ] **Step 1: Write the failing tests**

  ```ts
  it('splits results into base games and expansions, exact match first then by ratings count', async () => { /* SEARCH + things fixture giving a popular partial match and an exact match; assert order */ });
  it('only fetches things for games that are not fresh in D1', async () => { /* seed one fresh; thing ids requested exclude it */ });
  it('caches by normalized query for 24 hours', async () => { /* '  Cascadia ' then 'cascadia' → BGG search called once */ });
  it('rejects a 1-character query', async () => { /* 400 { error: 'Search needs at least 2 characters' } */ });
  it('returns 503 when BGG stays busy', async () => { /* search 429 twice → 503 with the busy message */ });
  it('limits each user to 30 searches a minute', async () => { /* 31 requests with distinct queries for one user → last is 429; another user still 200 */ });
  ```
  The test config sets `BGG_RETRY_DELAY_MS` to `0` (Task 2), so the 503 test doesn't wait.

- [ ] **Step 2: Run them to verify they fail**

  Run: `cd server && npx vitest run test/games-search.test.ts`
  Expected: FAIL (route answers 400 `Invalid game id` for `search`, or 404).

- [ ] **Step 3: Implement search and the route.**

- [ ] **Step 4: Run them to verify they pass, and the whole suite**

  Run: `cd server && npx vitest run && npx tsc --noEmit`
  Expected: all pass.

- [ ] **Step 5: Commit**

  ```bash
  git add server/src server/test server/wrangler.jsonc
  git commit -m "Search BoardGameGeek with ranking, caching and a per-user limit"
  ```

### Task 5: Image proxy

**Files:**
- Create: `server/src/images/routes.ts`
- Modify: `server/src/index.ts`, `server/wrangler.jsonc` (`run_worker_first: ["/api/*", "/img/*"]`)
- Test: `server/test/images.test.ts`

**Interfaces:**
- Produces: `GET /img/bgg/*` (no login, since `<img>` can't send the token) → fetches `https://cf.geekdo-images.com/<rest>`, keeps only status, `content-type` and body, adds `Cache-Control: public, max-age=2592000`, and stores successful responses in `caches.default` keyed by the request URL. The rest of the path must not contain `..`, `//` or a scheme; otherwise 400 `Invalid image path`. Non-2xx upstream → that status with `{ error: 'Image not found' }`.

  `index.ts` becomes a root `Hono` app that mounts the images routes at `/img` and the existing API app at `/api`; `assertJwtSecret` stays on `/api/*` only.

- [ ] **Step 1: Write the failing tests**

  ```ts
  it('proxies a geekdo image with a 30-day cache header', async () => { /* spy returns image/png; GET /img/bgg/abc/pic1.png → 200, content-type image/png, cache-control max-age=2592000, fetched URL https://cf.geekdo-images.com/abc/pic1.png */ });
  it('never fetches another host', async () => { /* GET /img/bgg/..%2F..%2Fevil.com/x and /img/bgg//evil.com/x → 400; spy not called */ });
  it('serves the second request from the cache', async () => { /* two GETs → upstream called once */ });
  ```

- [ ] **Step 2: Run them to verify they fail**

  Run: `cd server && npx vitest run test/images.test.ts`
  Expected: FAIL (404).

- [ ] **Step 3: Implement the proxy and the root app.**

- [ ] **Step 4: Run them to verify they pass, and the whole suite**

  Run: `cd server && npx vitest run && npx tsc --noEmit`
  Expected: all pass (the secret-check and health tests still pass with the new root app).

- [ ] **Step 5: Commit**

  ```bash
  git add server/src server/test server/wrangler.jsonc
  git commit -m "Serve BoardGameGeek images through a same-origin proxy"
  ```

### Task 6: Sync push

**Files:**
- Create: `server/migrations/0003_sync.sql`, `server/src/sync/tables.ts`, `server/src/sync/service.ts`, `server/src/sync/routes.ts`
- Modify: `server/src/index.ts`
- Test: `server/test/sync-push.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // sync/tables.ts
  type SyncedTable = {
    name: string;                          // 'placeholder_games'
    fields: Record<string, string>;        // API field → column, e.g. { name: 'name', matchedBggId: 'matched_bgg_id' }
    schema: v.GenericSchema;               // what a device may write: { id: uuid, name: 1–100 chars trimmed, matchedBggId: positive int | null }
    canWrite(userId: string, existing: { user_id: string } | null): boolean;   // piece 1: !existing || existing.user_id === userId
    visibility: { sql: string; params(userId: string): unknown[] };            // piece 1: 'user_id = ?', [userId]
  };
  const SYNCED_TABLES: Record<string, SyncedTable>;
  // sync/service.ts
  type Mutation = { mutationId: string; table: string; op: 'upsert' | 'delete'; record: { id: string } & Record<string, unknown> };
  type MutationResult = { mutationId: string; status: 'ok' } | { mutationId: string; status: 'rejected'; reason: string };
  function push(db: D1Database, userId: string, mutations: Mutation[]): Promise<MutationResult[]>;
  ```
  Route: `POST /api/sync/push` (authenticated), body validated as `{ mutations: Mutation[] }` with 1–100 items → `{ results: MutationResult[] }`.

  Every synced table has `id TEXT PK, user_id TEXT NOT NULL, updated_seq INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL`, plus its fields, and an index on `(user_id, updated_seq)`. `sync_mutations` has primary key `(user_id, mutation_id)` and `applied_at`.

  Per mutation, in order: already in `sync_mutations` → `ok`, no write. Unknown table, invalid record → `rejected` (`reason` is the first validation message, or `Unknown table`). `canWrite` false → `rejected`, `Not yours`. Otherwise one `db.batch`:
  ```sql
  UPDATE sync_seq SET seq = seq + 1;
  INSERT INTO <table> (id, user_id, <cols>, updated_seq, deleted, created_at, updated_at)
    VALUES (?, ?, …, (SELECT seq FROM sync_seq), 0, ?, ?)
    ON CONFLICT(id) DO UPDATE SET <cols> = excluded.<cols>, updated_seq = excluded.updated_seq, deleted = 0, updated_at = excluded.updated_at;
  INSERT INTO sync_mutations (user_id, mutation_id, applied_at) VALUES (?, ?, ?);
  ```
  A delete runs `UPDATE <table> SET deleted = 1, updated_seq = (SELECT seq FROM sync_seq), updated_at = ? WHERE id = ? AND user_id = ?` in place of the insert. A delete of a missing row is `ok` and only records the mutation. The device never sets `user_id`, `updated_seq`, `created_at` or `updated_at`.

- [ ] **Step 1: Write the failing tests**

  ```ts
  it('upserts a placeholder and assigns increasing sequence numbers', async () => { /* two upserts → both ok; rows have updated_seq n and n+1; user_id is the caller */ });
  it('applies a resent mutationId once', async () => { /* same mutation twice → both ok; updated_seq unchanged after the second */ });
  it('deletes by keeping a tombstone', async () => { /* upsert then delete → row deleted = 1 */ });
  it("rejects writes to another user's record and leaves it unchanged", async () => { /* B upserts A's id → rejected 'Not yours'; A's name unchanged */ });
  it('rejects an invalid record with the validation message', async () => { /* name '' → rejected */ });
  it('ignores device-sent userId and updatedSeq', async () => { /* record with userId of another user and updatedSeq 999 → ok; row has the caller's user_id and the server's seq */ });
  it('rejects more than 100 mutations', async () => { /* 101 → 400 */ });
  ```
  For "ignores device-sent fields": the schema is a `v.object` (not strict), so extra keys are dropped and the mutation is `ok` with the server's values. Assert that.

- [ ] **Step 2: Run them to verify they fail**

  Run: `cd server && npx vitest run test/sync-push.test.ts`
  Expected: FAIL (404).

- [ ] **Step 3: Implement migration, registry, push and route.** Seed `sync_seq` in the migration: `INSERT INTO sync_seq (id, seq) VALUES (1, 0);`

- [ ] **Step 4: Run them to verify they pass, and the whole suite**

  Run: `cd server && npx vitest run && npx tsc --noEmit`
  Expected: all pass.

- [ ] **Step 5: Commit**

  ```bash
  git add server/migrations/0003_sync.sql server/src server/test
  git commit -m "Accept synced changes with exactly-once mutations"
  ```

### Task 7: Sync pull

**Files:**
- Modify: `server/src/sync/service.ts`, `server/src/sync/routes.ts`
- Test: `server/test/sync-pull.test.ts`

**Interfaces:**
- Produces:
  ```ts
  type SyncRecord = { id: string; userId: string; updatedSeq: number; deleted: boolean; createdAt: string; updatedAt: string } & Record<string, unknown>;
  function pull(db: D1Database, userId: string, since: number, pageSize?: number /* 500 */): Promise<{ changes: Record<string, SyncRecord[]>; cursor: number; hasMore: boolean }>;
  ```
  Route: `GET /api/sync/pull?since=<int ≥ 0>` (400 `Invalid cursor` otherwise). For each registered table, select visible rows with `updated_seq > since` ordered by `updated_seq`, limit `pageSize + 1`; merge across tables by `updated_seq`, keep the first `pageSize`; `hasMore` is whether anything was cut; `cursor` is the last kept `updated_seq`, or `SELECT seq FROM sync_seq` when nothing changed. Every table key appears in `changes`, even when empty.

- [ ] **Step 1: Write the failing tests**

  ```ts
  it('returns everything visible with since=0, tombstones included', async () => {});
  it("never returns another user's records", async () => {});
  it('pages with hasMore and a cursor', async () => { /* call pull() directly with pageSize 2 over 5 records → 2,2,1; cursors increase; last hasMore false */ });
  it('returns the current sequence as cursor when nothing changed', async () => {});
  it('rejects a negative or non-numeric since', async () => {});
  ```

- [ ] **Step 2: Run them to verify they fail**

  Run: `cd server && npx vitest run test/sync-pull.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement pull and the route.**

- [ ] **Step 4: Run them to verify they pass, and the whole suite**

  Run: `cd server && npx vitest run && npx tsc --noEmit`
  Expected: all pass.

- [ ] **Step 5: Commit**

  ```bash
  git add server/src server/test
  git commit -m "Serve synced changes in pages after a cursor"
  ```

### Task 8: Daily cron

**Files:**
- Create: `server/src/cron.ts`
- Modify: `server/src/index.ts` (default export becomes `{ fetch: app.fetch, scheduled }`), `server/wrangler.jsonc` (`"triggers": { "crons": ["17 4 * * *"] }`)
- Test: `server/test/cron.test.ts`

**Interfaces:**
- Consumes: `staleGameIds`, `upsertGames` (Task 3), `BggClient` (Task 2).
- Produces: `scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void>` which (1) refreshes up to 100 games with `fetched_at` older than 30 days, oldest first, via `things()` (5 calls of 20, sequential) and `upsertGames`, and (2) deletes `sync_mutations` rows with `applied_at` older than 30 days. A BGG failure is logged and doesn't stop step 2.

- [ ] **Step 1: Write the failing tests** (use `createScheduledController`, `createExecutionContext`, `waitOnExecutionContext` from `cloudflare:test`, and `exports.default.scheduled` or the imported handler)

  ```ts
  it('refreshes the oldest stale games, at most 100', async () => { /* seed 105 stale + 3 fresh; thing ids requested = 100 oldest */ });
  it('deletes applied mutations older than 30 days', async () => {});
  it('still cleans mutations when BGG is busy', async () => {});
  ```

- [ ] **Step 2: Run them to verify they fail**

  Run: `cd server && npx vitest run test/cron.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement `scheduled`.**

- [ ] **Step 4: Run them to verify they pass, and the whole suite**

  Run: `cd server && npx vitest run && npx tsc --noEmit`
  Expected: all pass.

- [ ] **Step 5: Update `server/CLAUDE.md`** with the new parts in its existing style: BGG client and `BGG_TOKEN`, games cache and refresh, image proxy route and `run_worker_first`, sync registry (how a later piece registers a table), the cron, and `mockBgg` in tests. Keep it short.

- [ ] **Step 6: Commit**

  ```bash
  git add server/src server/test server/wrangler.jsonc server/CLAUDE.md
  git commit -m "Refresh stale games and prune old mutations daily"
  ```

### Task 9: Logins that survive offline

**Files:**
- Create: `src/app/services/auth.interceptor.ts`, `src/app/services/auth.interceptor.spec.ts`
- Modify: `src/app/services/auth.service.ts`, `src/app/services/auth.service.spec.ts`, `src/app/services/auth.guard.ts`, `src/app/app.config.ts` (`provideHttpClient(withInterceptors([authInterceptor]))`), `src/app/app.routes.ts` (landing `/games`, Ruling 6; temporary `games` route to a placeholder component is fine until Task 15)

**Interfaces:**
- Produces:
  ```ts
  interface User { id: string; email: string; username: string }
  class AuthService {
    readonly user: Signal<User | null>;
    readonly authenticated: Signal<boolean>;     // a token is stored, even expired
    readonly sessionExpired: Signal<boolean>;    // exp has passed, or the API said 401
    refreshExpiry(): void;                       // re-reads exp against Date.now()
    markSessionExpired(): void;
    login(…), register(…) // unchanged signatures; on success clear sessionExpired, set user, navigate to /games
    logout(): void;       // clears token and user, navigates to /login (database deletion lives in LogoutService, Task 13)
    getToken(): string | null;
  }
  const authInterceptor: HttpInterceptorFn;
  ```
  `exp` is read by base64url-decoding the token's middle part; an unreadable token counts as expired. The interceptor adds `Authorization: Bearer <token>` to requests whose URL starts with `/api/` except `/api/auth/login` and `/api/auth/register`, and on a 401 from those calls `markSessionExpired()` before rethrowing.

- [ ] **Step 1: Write the failing tests**

  ```ts
  // auth.service.spec.ts
  it('treats an expired stored token as authenticated but expired', () => { /* store token with exp in the past before inject → authenticated() true, sessionExpired() true */ });
  it('logging in clears sessionExpired, stores username and goes to /games', () => {});
  // auth.interceptor.spec.ts
  it('adds the bearer token to API calls', () => {});
  it('does not add it to login or register', () => {});
  it('marks the session expired on a 401', () => {});
  ```
  Add a `fakeToken(exp: number)` helper in a shared `src/testing/tokens.ts`. Update existing specs that expect `/home` to expect `/games`.

- [ ] **Step 2: Run them to verify they fail**

  Run: `npx ng test --watch=false`
  Expected: FAIL in the new tests.

- [ ] **Step 3: Implement** the service changes, interceptor, guard (uses `authenticated()`), config and routes.

- [ ] **Step 4: Run all frontend tests**

  Run: `npx ng test --watch=false`
  Expected: all pass.

- [ ] **Step 5: Commit**

  ```bash
  git add src
  git commit -m "Keep expired logins usable offline and send the token to the API"
  ```

### Task 10: Per-user device database

**Files:**
- Modify: `package.json` (add `dexie@^4.4.7`; dev `fake-indexeddb@^6.2.9`), `src/test-setup.ts` (`import 'fake-indexeddb/auto';`)
- Create: `src/app/sync/app-db.ts`, `src/app/sync/db.service.ts`, `src/app/sync/live-signal.ts`, `src/app/sync/network.service.ts`, `src/app/games/game.types.ts`
- Test: `src/app/sync/db.service.spec.ts`, `src/app/sync/live-signal.spec.ts`

**Interfaces:**
- Produces:
  ```ts
  // games/game.types.ts — mirrors server types
  type GameRef = { bggId: number; name: string };
  type Game = { bggId: number; kind: 'base' | 'expansion'; name: string; year: number | null; minPlayers: number | null; maxPlayers: number | null;
    bestPlayers: number[]; minTime: number | null; maxTime: number | null; playingTime: number | null; weight: number | null;
    bggRating: number | null; bggRatingsCount: number | null; description: string; imageUrl: string | null; thumbnailUrl: string | null;
    fetchedAt: string; expansions: GameRef[]; baseGames: GameRef[] };
  type PlaceholderGame = { id: string; name: string; matchedBggId: number | null; createdAt?: string; updatedAt: string };
  // sync/app-db.ts
  type CachedGame = Game & { cachedAt: number };
  type RecentGame = { bggId: number; viewedAt: number };
  type OutboxEntry = { localSeq?: number; mutationId: string; table: SyncedTableName; op: 'upsert' | 'delete'; recordId: string; record: { id: string } & Record<string, unknown>; attempts: number };
  type MetaEntry = { key: 'cursor' | 'lastSyncAt' | 'lastError'; value: unknown };
  type SyncedTableName = 'placeholder_games';
  class AppDb extends Dexie {
    games!: Table<CachedGame, number>;               // 'bggId, name'
    recentGames!: Table<RecentGame, number>;         // 'bggId, viewedAt'
    placeholder_games!: Table<PlaceholderGame, string>;  // 'id, updatedAt'
    outbox!: Table<OutboxEntry, number>;             // '++localSeq, [table+recordId]'
    meta!: Table<MetaEntry, string>;                 // 'key'
    constructor(userId: string);                     // name `bg-tracker-${userId}`, version(1)
  }
  // sync/db.service.ts
  class DbService {
    readonly db: Signal<AppDb | null>;   // follows AuthService.user(): opens the user's database, closes the previous one
    current(): AppDb;                    // throws 'No user database' when logged out
    deleteCurrent(): Promise<void>;      // deletes the open database and sets db to null
  }
  // sync/live-signal.ts
  function liveSignal<T>(query: (db: AppDb) => T | Promise<T>, initial: T): Signal<T>;  // re-subscribes when DbService.db changes; unsubscribes on DestroyRef; must be called in an injection context
  // sync/network.service.ts
  class NetworkService { readonly online: Signal<boolean> }  // navigator.onLine + window online/offline events
  ```

- [ ] **Step 1: Write the failing tests**

  ```ts
  it('opens a separate database per user', async () => { /* log in as A (localStorage token+user), write a placeholder; switch user to B → db name bg-tracker-B, placeholder table empty; back to A → placeholder present */ });
  it('deleteCurrent removes the database', async () => { /* Dexie.exists('bg-tracker-A') false afterwards */ });
  it('liveSignal updates when the table changes', async () => { /* liveSignal(db => db.placeholder_games.count(), 0); add a row; await until signal is 1 */ });
  ```
  Switching users in tests: AuthService's `user` signal must be settable; expose a test seam only through real flows (`login` with `HttpTestingController`) or by writing localStorage before `TestBed.inject`. Prefer the real flow.

- [ ] **Step 2: Run them to verify they fail**

  Run: `npx ng test --watch=false`
  Expected: FAIL (missing modules).

- [ ] **Step 3: Implement** the files above.

- [ ] **Step 4: Run all frontend tests**

  Run: `npx ng test --watch=false`
  Expected: all pass.

- [ ] **Step 5: Commit**

  ```bash
  git add package.json package-lock.json src
  git commit -m "Add a per-user Dexie database with live signals"
  ```

### Task 11: Write through the sync store

**Files:**
- Create: `src/app/sync/sync-store.ts`
- Test: `src/app/sync/sync-store.spec.ts`

**Interfaces:**
- Consumes: `DbService`, `AppDb`, `liveSignal` (Task 10).
- Also produces `SYNC_SCHEDULER = new InjectionToken<{ schedule(delayMs: number): void }>('SYNC_SCHEDULER', { factory: () => ({ schedule: () => {} }) })`, which `SyncStore` injects. Task 12 provides it with `useExisting: SyncEngine` in `app.config.ts`. This avoids a dependency loop, since `SyncEngine` injects `SyncStore`.
- Produces:
  ```ts
  class SyncStore {
    upsert<T extends { id: string }>(table: SyncedTableName, record: T): Promise<void>;  // record + outbox entry in one rw transaction; then schedule(2000)
    remove(table: SyncedTableName, id: string): Promise<void>;                           // delete local record + outbox 'delete' entry; then schedule(2000)
    pendingCount(): Promise<number>;
    readonly pending: Signal<number>;    // live outbox count
  }
  ```
  `upsert` sets `updatedAt` to now (ISO) on the local copy. The outbox record carries only the fields the server accepts for that table (`id`, `name`, `matchedBggId` for placeholders); keep a `DEVICE_FIELDS: Record<SyncedTableName, string[]>` beside `SyncedTableName`.

- [ ] **Step 1: Write the failing tests**

  ```ts
  it('saves the record and its outbox entry together', async () => {});
  it('rolls back both when the transaction fails', async () => { /* make outbox.add throw inside the transaction via vi.spyOn → record absent */ });
  it('schedules a sync two seconds after a write', async () => {});
  it('removes the local record and queues a delete', async () => {});
  ```

- [ ] **Step 2: Run them to verify they fail**

  Run: `npx ng test --watch=false`
  Expected: FAIL.

- [ ] **Step 3: Implement `SyncStore`.**

- [ ] **Step 4: Run all frontend tests**

  Run: `npx ng test --watch=false`
  Expected: all pass.

- [ ] **Step 5: Commit**

  ```bash
  git add src
  git commit -m "Write local changes and their outbox entries together"
  ```

### Task 12: The sync run

**Files:**
- Create: `src/app/sync/sync-engine.ts`
- Modify: `src/app/app.config.ts` (`{ provide: SYNC_SCHEDULER, useExisting: SyncEngine }`)
- Test: `src/app/sync/sync-engine.spec.ts`

**Interfaces:**
- Consumes: `DbService`, `SyncStore`, `NetworkService`, `AuthService` (`sessionExpired`, `refreshExpiry`).
- Produces:
  ```ts
  type SyncState = 'synced' | 'syncing' | 'pending' | 'offline' | 'needs-login' | 'error';
  class SyncEngine {
    readonly state: Signal<SyncState>;       // computed, priority: needs-login, offline, syncing, error, pending, synced
    readonly pending: Signal<number>;        // from SyncStore
    readonly lastSyncAt: Signal<string | null>;
    readonly lastError: Signal<string | null>;
    runNow(): Promise<void>;
    schedule(delayMs: number): void;         // replaces any earlier scheduled run
  }
  ```
  `runNow`: if `sessionExpired()` (after `refreshExpiry()`) or offline, return. Under `navigator.locks.request('bg-tracker-sync', …)` when `navigator.locks` exists, otherwise run directly; a second call while one is running waits for it and then runs once more. Push the outbox in `localSeq` order, 100 per request, and delete entries whose result is `ok` or `rejected`; a rejection writes `lastError` (`"<table> change rejected: <reason>"`) to `meta`. Then pull from `meta.cursor` (default 0) until `hasMore` is false: for each table, tombstones delete the local record, others `put` it (camelCase fields), but skip any record with an outbox entry for the same `[table+recordId]`; save `cursor` after each page; finally write `lastSyncAt`. Failures: status 0 → offline-style failure; 401 → `markSessionExpired()` and stop; anything else → `error`. Both 0 and other failures schedule a retry at 5 s, 15 s, 60 s, then 300 s; a successful run resets the backoff.

- [ ] **Step 1: Write the failing tests** (HttpTestingController for `/api/sync/push` and `/api/sync/pull`, fake timers for backoff)

  ```ts
  it('pushes the outbox in order and clears acknowledged entries', async () => {});
  it('drops a rejected entry and records the reason', async () => {});
  it('keeps the outbox and backs off 5s, 15s, 60s, 300s on network failure', async () => {});
  it('does not overwrite a record that still has a pending change', async () => {});
  it('removes a local record when a tombstone arrives', async () => {});
  it('pages until hasMore is false and saves the cursor', async () => {});
  it('goes to needs-login on a 401 and keeps local data and the outbox', async () => {});
  it('runs one sync at a time across callers', async () => { /* two runNow() calls in parallel → one push request at a time */ });
  ```

- [ ] **Step 2: Run them to verify they fail**

  Run: `npx ng test --watch=false`
  Expected: FAIL.

- [ ] **Step 3: Implement `SyncEngine`.**

- [ ] **Step 4: Run all frontend tests**

  Run: `npx ng test --watch=false`
  Expected: all pass.

- [ ] **Step 5: Commit**

  ```bash
  git add src
  git commit -m "Push and pull changes one run at a time with backoff"
  ```

### Task 13: When sync runs, and logging out

**Files:**
- Modify: `src/app/sync/sync-engine.ts`, `src/app/app.config.ts` (`provideAppInitializer(() => inject(SyncEngine).start())`)
- Create: `src/app/sync/logout.service.ts`
- Test: `src/app/sync/sync-triggers.spec.ts`, `src/app/sync/logout.service.spec.ts`

**Interfaces:**
- Produces:
  ```ts
  // SyncEngine additions
  start(): void;   // effect on DbService.db: when a database opens and the session isn't expired → navigator.storage?.persist?.(), runNow();
                   // window 'online' → runNow(); document visibilitychange to 'visible' → runNow(); every 300 s while online → runNow()
  stop(): void;    // clears timers and listeners
  // logout.service.ts
  class LogoutService { logout(): Promise<boolean> }  // pending > 0 and !confirm('N changes haven't synced and will be lost.') → false;
                                                     // otherwise engine.stop(), db.deleteCurrent(), auth.logout(), true
  ```
  Logging back in as the same user keeps the database (nothing deletes it) and `start()`'s effect resumes sync.

- [ ] **Step 1: Write the failing tests**

  ```ts
  it('syncs on start after login, on online, on becoming visible, and every 5 minutes', async () => {});
  it('asks for persistent storage after login', async () => {});
  it('warns before logging out with pending changes and keeps everything if cancelled', async () => { /* confirm → false; db still exists; token still stored */ });
  it('deletes the database and logs out when confirmed or nothing is pending', async () => {});
  ```

- [ ] **Step 2: Run them to verify they fail**

  Run: `npx ng test --watch=false`
  Expected: FAIL.

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run all frontend tests**

  Run: `npx ng test --watch=false`
  Expected: all pass.

- [ ] **Step 5: Commit**

  ```bash
  git add src
  git commit -m "Run sync on start, reconnect, focus and a timer; warn before logout"
  ```

### Task 14: Games on the device

**Files:**
- Create: `src/app/games/games-api.ts`, `src/app/games/game-repository.ts`, `src/app/games/placeholders.ts`
- Test: `src/app/games/game-repository.spec.ts`, `src/app/games/placeholders.spec.ts`

**Interfaces:**
- Consumes: `DbService`, `liveSignal`, `SyncStore`, `NetworkService`, `Game`, `PlaceholderGame`.
- Produces:
  ```ts
  class GamesApi {
    search(q: string): Promise<{ base: Game[]; expansions: Game[] }>;
    get(bggId: number): Promise<Game>;
  }
  type SeenItem = { kind: 'game'; game: Game; at: number } | { kind: 'placeholder'; placeholder: PlaceholderGame; at: number };
  class GameRepository {
    search(q: string): Promise<{ base: Game[]; expansions: Game[] }>;   // calls the API and saves every game with cachedAt = now
    game(bggId: number): Signal<CachedGame | null | undefined>;         // undefined while loading; live Dexie copy; if online and missing or cachedAt older than 1 day, fetch and save (errors ignored when a copy exists)
    recordView(bggId: number): Promise<void>;
    seenBefore(query: Signal<string>): Signal<SeenItem[]>;              // Ruling 10
  }
  class Placeholders {
    create(name: string): Promise<string>;           // returns new id (crypto.randomUUID())
    rename(id: string, name: string): Promise<void>;
    remove(id: string): Promise<void>;
    match(id: string, bggId: number): Promise<void>;
    get(id: string): Signal<PlaceholderGame | null | undefined>;
  }
  ```
  `game()` and `get()` must be called in an injection context (they use `liveSignal`).

- [ ] **Step 1: Write the failing tests**

  ```ts
  it('saves search results so they open offline', async () => {});
  it('shows the saved copy at once and refreshes it when older than a day and online', async () => {});
  it('does not fetch when offline and returns null for a game never seen', async () => {});
  it('ranks Seen before by most recent, matching the query, at most 10, unmatched placeholders only', async () => {});
  it('creates, renames, matches and removes placeholders through the sync store', async () => {});
  ```

- [ ] **Step 2: Run them to verify they fail**

  Run: `npx ng test --watch=false`
  Expected: FAIL.

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run all frontend tests**

  Run: `npx ng test --watch=false`
  Expected: all pass.

- [ ] **Step 5: Commit**

  ```bash
  git add src
  git commit -m "Keep game copies, recent views and placeholders on the device"
  ```

### Task 15: The frame

**Files:**
- Create: `src/app/shell/shell.ts`, `src/app/shell/shell.html`, `src/app/shell/sync-status.ts`, `src/app/shell/account-menu.ts`
- Modify: `src/app/app.html` (just `<router-outlet />`), `src/app/app.ts`, `src/app/app.routes.ts` (authenticated routes are children of `ShellComponent`), `src/styles.css` (`@theme { --breakpoint-nav: 47.5rem; }` for the 760px breakpoint, used as `nav:`)
- Delete: `src/app/sidebar/`, `src/app/home/`
- Test: `src/app/shell/shell.spec.ts`, `src/app/shell/sync-status.spec.ts`, update `src/app/app.spec.ts`

**Interfaces:**
- Consumes: `SyncEngine` (`state`, `pending`, `lastSyncAt`, `lastError`), `AuthService` (`user`, `sessionExpired`), `LogoutService`, `ThemeToggleComponent`.
- Produces: `ShellComponent` (selector `app-shell`) with `TABS: { path: string; label: string; icon: string }[]` holding only `{ path: '/games', label: 'Games', icon: 'fa-dice' }` (later pieces append). Layout per mockup `frame-play`: below 760px a top bar (title, sync pill, avatar button) and a bottom tab bar; at 760px and wider a left side menu (app name, tabs, sync status, account at the bottom) and no bottom bar. The login banner sits above the content when `sessionExpired()` is true: `Log in to sync · N changes waiting` (just `Log in to sync` when nothing waits), linking to `/login`. `SyncStatusComponent` shows the label for `state()` (Global Constraints), and tapping it opens a popover with "Last synced <relative time or Never>" and `lastError()` if any. `AccountMenuComponent` shows the username and email, the theme toggle and a Log out button that calls `LogoutService.logout()`.

- [ ] **Step 1: Write the failing tests**

  ```ts
  it('shows a Games tab and the router outlet when logged in', async () => {});
  it('shows the login banner with the waiting count when the session expired', async () => { /* text 'Log in to sync · 3 changes waiting', link href '/login' */ });
  it('shows each sync label', async () => { /* table over states → 'Synced', 'Syncing…', '3 waiting', 'Offline', 'Log in to sync', 'Sync problem' */ });
  it('shows the last sync time and rejected change in the details', async () => {});
  it('logs out from the account menu through LogoutService', async () => {});
  ```
  Use fake `SyncEngine` and `LogoutService` objects with signal stubs, as `register.spec.ts` does for `AuthService`.

- [ ] **Step 2: Run them to verify they fail**

  Run: `npx ng test --watch=false`
  Expected: FAIL.

- [ ] **Step 3: Implement the frame**, delete the sidebar and home page, and check it in a browser at 390px and 1200px wide, light and dark, against the mockup.

- [ ] **Step 4: Run all frontend tests**

  Run: `npx ng test --watch=false`
  Expected: all pass.

- [ ] **Step 5: Commit**

  ```bash
  git add -A src
  git commit -m "Replace the sidebar with bottom tabs, a side menu and sync status"
  ```

### Task 16: Search screen

**Files:**
- Create: `src/app/games/search/search.ts`, `search.html`, `src/app/games/bgg-credit.ts`, `public/powered-by-bgg.svg` (Global Constraints)
- Modify: `src/app/app.routes.ts` (`games` → `SearchComponent`)
- Test: `src/app/games/search/search.spec.ts`

**Interfaces:**
- Consumes: `GameRepository.search`, `seenBefore`; `Placeholders.create`, `match`; `NetworkService.online`.
- Produces: `/games?q=<text>&match=<placeholderId>`. The box keeps `q` in the URL (`replaceUrl`), searches 300 ms after typing stops from 2 characters, and ignores out-of-order responses. Sections in order: **Seen before**, **BoardGameGeek**, **Expansions**; each row: thumbnail (or a dice icon), name, year. Rows link to `/games/:bggId` or `/games/p/:id`. Offline, or when the search request fails with status 0, the two BGG sections are replaced by `Searching BoardGameGeek needs a connection` and the button `Add "<q>" as a placeholder game`, which creates the placeholder and opens `/games/p/:id`. In match mode (`match` present) a banner says "Choose the game for ⟨placeholder name⟩", and choosing a BGG result calls `Placeholders.match(id, bggId)` and navigates to `/games/:bggId`. `<app-bgg-credit>` at the bottom. One column on phones; results in a grid at 760px and wider.

- [ ] **Step 1: Write the failing tests**

  ```ts
  it('searches 300 ms after typing stops, from 2 characters', async () => {});
  it('shows Seen before, BoardGameGeek and Expansions in order', async () => {});
  it('offline, shows the placeholder button and creates one', async () => { /* online false → text and button; click → Placeholders.create('Cascadia?') and navigate /games/p/<id> */ });
  it('in match mode, choosing a result matches the placeholder and opens the game', async () => {});
  it('shows Powered by BGG linked to boardgamegeek.com', async () => {});
  ```

- [ ] **Step 2: Run them to verify they fail**

  Run: `npx ng test --watch=false`
  Expected: FAIL.

- [ ] **Step 3: Implement**, then check it in a browser against mockups `games-search` and `games-search-offline`.

- [ ] **Step 4: Run all frontend tests**

  Run: `npx ng test --watch=false`
  Expected: all pass.

- [ ] **Step 5: Commit**

  ```bash
  git add src public
  git commit -m "Add game search with offline placeholders"
  ```

### Task 17: Game page

**Files:**
- Create: `src/app/games/game-page/game-page.ts`, `game-page.html`
- Modify: `src/app/app.routes.ts` (`games/:bggId`)
- Test: `src/app/games/game-page/game-page.spec.ts`

**Interfaces:**
- Consumes: `GameRepository.game`, `recordView`; `BggCreditComponent`.
- Produces: picture, name and year; facts formatted as `2–5 (best 3–4)` (best shown as a range when consecutive, else comma list; omitted when empty; a single count when min = max), `40–80 min` (`45 min` when equal; omitted when unknown), `2.4 / 5` (one decimal), BGG rating `7.8` (one decimal); description with `whitespace-pre-line`; **Expansions** list for a base game and **Expands** list for an expansion, each name linking to `/games/:bggId`; "View on BoardGameGeek" linking to `https://boardgamegeek.com/boardgame/<bggId>`; `<app-bgg-credit>`. When the copy is `null`: `This game isn't available offline yet.` A spinner while `undefined`. Records a view on open. One column on phones; picture and facts side by side at 760px and wider. Put the formatters in `game-format.ts` as pure functions with their own spec.

- [ ] **Step 1: Write the failing tests**

  ```ts
  it('formats players, time, weight and rating', () => { /* formatPlayers(2,5,[3,4]) === '2–5 (best 3–4)'; formatTime(40,80) === '40–80 min'; formatWeight(2.43) === '2.4 / 5'; formatRating(7.81) === '7.8' */ });
  it('shows a saved copy offline with its expansions', async () => {});
  it("offline without a copy, says it isn't available yet", async () => {});
  it('lists Expands for an expansion', async () => {});
  it('links to the game on BoardGameGeek and records the view', async () => {});
  ```

- [ ] **Step 2: Run them to verify they fail**

  Run: `npx ng test --watch=false`
  Expected: FAIL.

- [ ] **Step 3: Implement**, then check it in a browser against mockups `game-page` and `game-offline-missing`.

- [ ] **Step 4: Run all frontend tests**

  Run: `npx ng test --watch=false`
  Expected: all pass.

- [ ] **Step 5: Commit**

  ```bash
  git add src
  git commit -m "Add the game page with offline copies"
  ```

### Task 18: Placeholder page

**Files:**
- Create: `src/app/games/placeholder-page/placeholder-page.ts`, `placeholder-page.html`
- Modify: `src/app/app.routes.ts` (`games/p/:id` before `games/:bggId`)
- Test: `src/app/games/placeholder-page/placeholder-page.spec.ts`

**Interfaces:**
- Consumes: `Placeholders`.
- Produces: the name with a "Placeholder" badge; **Rename** (inline edit, 1–100 characters), **Delete** (confirm, then back to `/games`), **Find on BoardGameGeek** → `/games?q=<name>&match=<id>`. When `matchedBggId` is set, navigates to `/games/<matchedBggId>` with `replaceUrl`. Missing placeholder (`null`): "This placeholder no longer exists" and a link to `/games`. Matches mockup `placeholder`.

- [ ] **Step 1: Write the failing tests**

  ```ts
  it('shows the name with a Placeholder badge', async () => {});
  it('renames and deletes through Placeholders', async () => {});
  it('Find on BoardGameGeek opens search in match mode', async () => {});
  it('redirects to the real game once matched', async () => {});
  ```

- [ ] **Step 2: Run them to verify they fail**

  Run: `npx ng test --watch=false`
  Expected: FAIL.

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run all frontend tests**

  Run: `npx ng test --watch=false`
  Expected: all pass.

- [ ] **Step 5: Commit**

  ```bash
  git add src
  git commit -m "Add the placeholder page with rename, delete and matching"
  ```

### Task 19: Service worker, dev proxy and docs

**Files:**
- Modify: `ngsw-config.json`, `proxy.conf.json`, `src/CLAUDE.md`

- [ ] **Step 1: Update `ngsw-config.json`**: add `"!/img/**"` to `navigationUrls`; add a `dataGroups` entry `{ "name": "bgg-images", "urls": ["/img/bgg/**"], "cacheConfig": { "strategy": "performance", "maxSize": 1000, "maxAge": "90d" } }`. No `dataGroups` for `/api/**`.

- [ ] **Step 2: Add `/img` to `proxy.conf.json`**, pointing at `http://localhost:8787` like `/api`.

- [ ] **Step 3: Update `src/CLAUDE.md`** project structure and conventions: the shell, `sync/` (write through `SyncStore`, read with `liveSignal`, never call the sync API from features), `games/`, the auth interceptor, the 760px `nav:` breakpoint, and `fake-indexeddb` in tests. Keep it short.

- [ ] **Step 4: Run everything and build**

  Run: `npx ng test --watch=false && (cd server && npx vitest run && npx tsc --noEmit) && npx ng build`
  Expected: all tests pass; build succeeds with no budget error; `dist/bg-tracker/browser/ngsw.json` contains `bgg-images`.

- [ ] **Step 5: Check end to end locally**: `npm run dev:api` (with a real `BGG_TOKEN` in `server/.dev.vars`, after `npm --prefix server run db:migrate:local`) and `npm run dev:web`. Register, search "cascadia", open it, go offline in the browser's devtools, reopen it, add a placeholder offline, go online, and see the outbox drain (status "Synced"). If there is no BGG token yet, check everything except live search and ledger it.

- [ ] **Step 6: Commit**

  ```bash
  git add ngsw-config.json proxy.conf.json src/CLAUDE.md
  git commit -m "Cache BGG images offline and document the sync layer"
  ```

## Deploy (owner's steps, after review)

Not a task for the executor: each step changes the owner's accounts, so the executor stops and asks before each.

1. The owner registers a BoardGameGeek application and gets its token (boardgamegeek.com, account → applications), then runs `cd server && npx wrangler secret put BGG_TOKEN`.
2. `npm --prefix server run db:migrate:remote` (applies 0002 and 0003).
3. `npm run deploy` (creates the `GAMES_LIMITER` binding and the cron with the Worker).
4. The owner checks **Done when** from the spec on their phone.
