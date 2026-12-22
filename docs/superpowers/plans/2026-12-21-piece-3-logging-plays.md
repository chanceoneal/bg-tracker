# Piece 3: Logging Plays Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Log a play at the table, offline, in as few as three taps, with optional timers that can be paused, simple scores, a confirmed result, a rating and board photos, and edit it afterwards.

**Architecture:** Four new synced tables: `plays` (players, scores and pauses inside the record as JSON), `guests`, `ratings` (one per user and game, with a derived ID) and `play_photos`. Times are timestamps; every duration is worked out from them by pure functions. Photos are shrunk on the device, kept in a local-only Dexie store, and uploaded to R2 by a background uploader once their record has synced. The Play tab becomes the home screen.

**Tech Stack:** Hono, D1, R2, Valibot; Angular 21 (signals, standalone), Dexie 4, Tailwind 4, Vitest. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-21-piece-3-logging-plays-design.md` (approved 2026-12-21). Mockups: `play-choose`, `play-setup`, `play-timers`, `play-scores`, `play-finish`, `play-saved` in `docs/mockups/index.html`. Conventions: `server/CLAUDE.md`, `src/CLAUDE.md`.

## Global Constraints

- Scoring is `highest`, `lowest`, `coop`, `teams`, `none` in data; `Highest`, `Lowest`, `Co-op`, `Teams`, `No scores` on screen.
- `won` is always stored on each player and never worked out when reading (decision 2). Suggestions only prefill the Finish screen.
- Times are ISO timestamps. No duration is counted on the device; every clock and duration comes from `play-times.ts`.
- Nothing in the flow is required beyond a game and one player.
- Every API error is JSON `{ "error": string }`; expected failures throw `ApiError(message, status)`.
- Free-plan limits per Worker invocation: 50 outbound requests (R2 calls count), 50 D1 queries (a batch counts as one).
- Features write user data only through `SyncStore` and read with `liveSignal`. Photo blobs and the upload queue are local-only stores, written directly.
- A photo blob is never deleted from the device while the server doesn't have it, except when its play or photo is deleted.
- The server ignores the device for `user_id`, `updated_seq`, `updated_at` and server-set fields.
- `nav:` (760px) is the only layout breakpoint. Every screen supports light and dark. Tailwind only. Touch targets at least 44px.
- Production build stays under the 1 MB initial limit. New screens load lazily.
- Server tests: `cd server && npx vitest run`. Server types: `cd server && npx tsc --noEmit`. Frontend tests: `npx ng test --watch=false`. Build: `npm run build`.
- Commit messages end with the attribution line the session gives.

## Rulings made while planning

1. **JSON fields in sync.** `SyncedTable` gets `json?: string[]`: those fields are stored as TEXT, stringified on push and parsed on pull. `players` and `pauses` use it. The schema validates the parsed value.
2. **Server-set fields.** `SyncedTable` gets `serverFields?: Record<string, string>`: returned on pull, never written by a push, and left alone when a push updates the row. The device lists them in `SERVER_FIELDS`, which `toLocal` keeps and the outbox leaves out. `play_photos.uploaded` is the only one.
3. **`playedOn` is the device's local date when the play was created, with no shift** (owner, 2026-12-21: people do play at 3 a.m.). A play started at 1 a.m. is dated that day. It doesn't change when the play ends after midnight, and it can be edited.
4. **"The last play" for default players is the play with the latest `createdAt`,** finished or not, any game. Its players are copied with new player IDs and no scores.
5. **"Played recently"** is the distinct games of finished plays, newest `playedOn` then `createdAt` first, 8 of them.
6. **Scores accept negative numbers and up to two decimals.** An empty field is `null`, not 0.
7. **Ranks for `highest` and `lowest` use standard competition ranking** (1, 1, 3). Players with no score are unranked and listed last.
8. **The uploader waits until the outbox holds no entry for the photo's record,** then uploads. A 404 (record not on the server yet) waits like a failure; a 410 (record deleted) drops the blob and queue entry.
9. **R2 key** `photos/<userId>/<photoId>.jpg`. The cron deletes images of photos deleted over 30 days ago with `uploaded = 1`, 20 a day, in one R2 `delete` call, then sets `uploaded = 0` without a new sequence number.
10. **Placeholder plays are moved by one effect,** on a `liveSignal` of plays whose placeholder has `matchedBggId`. It covers both matching on this device and plays that arrive later. Matching itself also moves them in the same transaction.
11. **One `Clock` service ticks once a second** only while at least one component shows a running clock, so a stopped clock costs nothing.
12. **Logout counts unsent photos as unsent changes** in its warning.
13. **Clearing a rating deletes its record.** Saving a play with an unchanged rating writes nothing to `ratings`.

## Review Focus

1. **A pause that spans Start game, and Start game or Finish while paused.** Tests in Task 5.
2. **Two devices pausing, resuming or finishing offline:** the later sync wins and nothing is lost or doubled. Test in Task 6 and the two-browser check in Task 14.
3. **A photo whose record hasn't synced, or whose play is deleted before upload.** Tests in Task 7.
4. **Midnight:** a play started at 23:50 and saved at 00:30 keeps its `playedOn`. Test in Task 5.
5. **A guest renamed after a play:** old plays keep the old name until edited. Test in Task 6.
6. **A placeholder matched on another device:** plays that arrive later still move. Test in Task 6.

## File Structure

| File | Responsibility |
|---|---|
| `server/migrations/0005_plays.sql` | `plays`, `guests`, `ratings`, `play_photos` |
| `server/src/sync/tables.ts`, `service.ts` | `json` and `serverFields`; four registrations |
| `server/src/plays/schemas.ts` | Valibot schemas and cross-field rules for plays |
| `server/src/photos/routes.ts` | `PUT`/`GET /api/photos/:id` |
| `server/src/cron.ts` | + photo cleanup |
| `src/app/sync/app-db.ts`, `sync-engine.ts`, `logout.service.ts` | Version 3, `SERVER_FIELDS`, unsent photos |
| `src/app/plays/play.types.ts` | `Play`, `PlayPlayer`, `Pause`, `Guest`, `Rating`, `PlayPhoto`, `Scoring` |
| `src/app/plays/rating-id.ts` | Version 5 UUID per user and game |
| `src/app/plays/play-times.ts` | Durations, pauses, editing durations, `playedOn` (pure) |
| `src/app/plays/play-result.ts` | Ranks, team totals, suggested winners (pure) |
| `src/app/plays/plays.service.ts` | Create, players, timers, pause, scores, save, delete, discard |
| `src/app/plays/guests.service.ts`, `ratings.service.ts` | Guests and ratings |
| `src/app/plays/placeholder-plays.ts` | Moves plays of matched placeholders |
| `src/app/plays/clock.ts` | Shared one-second tick |
| `src/app/photos/shrink.ts`, `photos.service.ts`, `photo-uploader.ts`, `photo-thumb.ts` | Photos on the device |
| `src/app/plays/play-tab/` | `/play` |
| `src/app/plays/choose-game/` | `/play/new` |
| `src/app/plays/play-flow/` | `/play/:id`: players, timers, scores, finish, saved |
| `src/app/plays/play-page/` | `/plays/:id`: view and edit a finished play |
| `src/app/plays/guests-page/` | `/guests` |
| `src/app/shell/play-bar.ts` | The play-in-progress bar |

---

### Task 1: JSON and server-set fields in sync

**Files:**
- Modify: `server/src/sync/tables.ts`, `server/src/sync/service.ts`, `server/CLAUDE.md`
- Test: `server/test/sync-fields.test.ts`

**Interfaces:**
- Produces: `SyncedTable.json?: string[]`, `SyncedTable.serverFields?: Record<string, string>`.

- [ ] **Step 1: Write the failing tests** against a test-only table registered in the test (add `SYNCED_TABLES[name] = …` in `beforeAll`, removed in `afterAll`), backed by a table created in the test:
  - `stores a JSON field and returns it parsed`: push `{ id, items: [{ a: 1 }] }`; D1 holds the string; pull returns the array.
  - `validates the JSON field's shape` → rejected with the schema's message.
  - `returns server fields on pull`.
  - `never writes a server field from a push`: a push carrying the server field leaves the column as it was, for a new row and an update.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** in `upsertStatement` (stringify `json` fields) and `pull` (select and parse `json` fields; select `serverFields` columns). Server fields stay out of the INSERT column list so a new row gets the column default.
- [ ] **Step 4: Run the whole server suite and type check.** Expected: PASS, existing sync tests unchanged.
- [ ] **Step 5: Document both in the Sync section of `server/CLAUDE.md`, then commit** — `Sync JSON fields and fields only the server sets`

---

### Task 2: Sync plays, guests, ratings and photo records on the server

**Files:**
- Create: `server/migrations/0005_plays.sql`, `server/src/plays/schemas.ts`
- Modify: `server/src/sync/tables.ts`
- Test: `server/test/sync-plays.test.ts`

**Interfaces:**
- Produces: synced tables with these writable fields:
  - `plays`: `status`, `bggId`, `placeholderId`, `gameName`, `playedOn`, `setupStartedAt`, `gameStartedAt`, `endedAt`, `pauses` (json), `scoring`, `coopResult`, `players` (json), `notes`.
  - `guests`: `name`, `linkedUserId`. `ratings`: `bggId`, `rating`, `ratedAt`. `play_photos`: `playId`, `width`, `height`, `bytes`, `takenAt`; server field `uploaded`.

- [ ] **Step 1: Write the failing tests,** through the API as `sync-collection.test.ts` does. A valid play with three players, scores, a closed pause and a finished result round-trips. One case each, rejected with a readable message:
  - plays: both or neither of `bggId` and `placeholderId`; `status: 'paused'`; `playedOn: '2026-13-01'`; a timestamp that isn't ISO; `coopResult` without `coop`; `coop` with a player whose `won` differs from `coopResult`; 0 players; 21 players; two players with one ID; two `isMe`; a 51-character player name; a score with three decimals; `team` set when scoring isn't `teams`; notes over 2000 characters; game timestamps out of order (`gameStartedAt` before `setupStartedAt`, `endedAt` before `gameStartedAt`); pauses overlapping, out of order, outside the play's times, more than 50, or an open pause on a finished play.
  - guests: blank name, 51 characters, `linkedUserId` not null.
  - ratings: 0, 11, 7.5.
  - play_photos: width 0, bytes over 3 MB.
  - Every table: another user's record → `Not yours`; another user can't pull it.
  - `play_photos`: a pushed `uploaded: 1` is ignored; pull returns `uploaded: false` for a new record.
- [ ] **Step 2: Run.** Expected: FAIL, `Unknown table`.
- [ ] **Step 3: Write the migration.** Columns as `collection_entries` with the fields above (snake_case), `players` and `pauses` as `TEXT NOT NULL`, `play_photos.uploaded INTEGER NOT NULL DEFAULT 0`, and an index `(user_id, updated_seq)` on each. Also `play_photos_play (play_id)` and `play_photos_cleanup (deleted, uploaded, updated_at)`.
- [ ] **Step 4: Write the schemas** in `plays/schemas.ts` with `v.object` plus `v.check` for the cross-field rules, each with its own message. Register the four tables with the owner-only `canWrite` and `visibility`.
- [ ] **Step 5: Run the whole server suite and type check.** Expected: PASS.
- [ ] **Step 6: Commit** — `Sync plays, guests, ratings and photo records`

---

### Task 3: Store photos in R2

**Files:**
- Create: `server/src/photos/routes.ts`
- Modify: `server/src/index.ts`, `server/src/env.ts`, `server/wrangler.jsonc`, `server/test/env.d.ts`, `server/src/cron.ts`, `server/CLAUDE.md`
- Test: `server/test/photos.test.ts`, `server/test/cron.test.ts`

**Interfaces:**
- Produces: `PUT /api/photos/:id` (body `image/jpeg`) → 204; `GET /api/photos/:id` → the JPEG. Binding `PHOTOS` (R2), rate limit `PHOTOS_LIMITER` (namespace `1004`, 60 per 60 s, per user).

- [ ] **Step 1: Write the failing tests:**
  - `stores an upload and marks the record uploaded`: push a `play_photos` record, PUT a small JPEG → 204; R2 has `photos/<userId>/<id>.jpg`; the next pull returns `uploaded: true` with a higher `updatedSeq`.
  - `replaces an earlier upload`.
  - Refusals: no record → 404 `No such photo`; another user's record → 404; a deleted record → 410 `This photo was deleted`; a body not starting with `FF D8 FF` → 400 `Photos must be JPEG`; over 3 MB → 413 `Photos must be at most 3 MB`; a non-UUID ID → 400.
  - `serves a photo to its owner` with `Content-Type: image/jpeg`, `Cache-Control: private, max-age=31536000, immutable`, `X-Content-Type-Options: nosniff`; another user → 404; not uploaded yet → 404.
  - `requires a login` → 401 for both; `limits requests` → 429 `Too many photo requests, try again in a minute` on the 61st.
  - Cron: `deletes images of photos deleted over 30 days ago`, at most 20, and sets `uploaded = 0`; leaves a recent deletion and a live photo; a failing R2 call is logged and the mutation cleanup still runs.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Add `r2_buckets: [{ binding: "PHOTOS", bucket_name: "bg-tracker-photos" }]` to `wrangler.jsonc`. Check `Content-Length` before reading the body, and the size again after. On upload, bump the sequence and set `uploaded = 1` in one batch, as push does.
- [ ] **Step 4: Run the whole server suite and type check.** Expected: PASS.
- [ ] **Step 5: Document the endpoints and the cleanup in `server/CLAUDE.md`, then commit** — `Store play photos in R2`

---

### Task 4: Plays on the device

**Files:**
- Create: `src/app/plays/play.types.ts`, `src/app/plays/rating-id.ts`
- Modify: `src/app/sync/app-db.ts`, `src/app/sync/sync-engine.ts`, `src/app/sync/logout.service.ts`
- Test: `src/app/sync/app-db.spec.ts`, `src/app/sync/sync-engine.spec.ts`, `src/app/plays/rating-id.spec.ts`, `src/app/sync/logout.service.spec.ts`

**Interfaces:**
- Produces:
  ```ts
  type Scoring = 'highest' | 'lowest' | 'coop' | 'teams' | 'none';
  type Pause = { start: string; end: string | null };
  type PlayPlayer = { id: string; guestId: string | null; isMe: boolean; name: string; score: number | null; team: string | null; won: boolean };
  type Play = { id: string; status: 'in_progress' | 'finished'; bggId: number | null; placeholderId: string | null; gameName: string;
    playedOn: string; setupStartedAt: string | null; gameStartedAt: string | null; endedAt: string | null; pauses: Pause[];
    scoring: Scoring; coopResult: 'won' | 'lost' | null; players: PlayPlayer[]; notes: string | null; createdAt?: string; updatedAt: string };
  type Guest = { id: string; name: string; linkedUserId: null; createdAt?: string; updatedAt: string };
  type Rating = { id: string; bggId: number; rating: number; ratedAt: string; updatedAt: string };
  type PlayPhoto = { id: string; playId: string; width: number; height: number; bytes: number; takenAt: string; uploaded?: boolean; updatedAt: string };
  function ratingId(userId: string, bggId: number): Promise<string>;
  const SERVER_FIELDS: Partial<Record<SyncedTableName, string[]>>;
  ```
  `AppDb` version 3: `plays: 'id, status, playedOn, bggId, placeholderId, createdAt'`, `guests: 'id, name'`, `ratings: 'id, bggId'`, `play_photos: 'id, playId'`, and local-only `photoBlobs: 'id'` (`{ id, blob }`) and `photoUploads: 'id'` (`{ id, addedAt, attempts }`).

- [ ] **Step 1: Write the failing tests:**
  - `ratingId` is the same for the same user and game, different otherwise, and different from `entryId` for the same inputs.
  - Upgrading a version 2 database keeps placeholders and entries and deletes the cursor.
  - `toLocal` keeps `uploaded` for `play_photos`, and the outbox entry for a photo record leaves it out.
  - Logout warns `3 changes haven't been sent` with 1 outbox entry and 2 queued uploads.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** `ratingId` uses `uuidV5` with a new fixed namespace and a comment that it must never change. A local put of a `play_photos` record keeps `uploaded` from the stored copy.
- [ ] **Step 4: Run all frontend tests.** Expected: PASS.
- [ ] **Step 5: Commit** — `Store plays, guests, ratings and photo records on the device`

---

### Task 5: Times and results

**Files:**
- Create: `src/app/plays/play-times.ts`, `src/app/plays/play-result.ts`
- Test: `src/app/plays/play-times.spec.ts`, `src/app/plays/play-result.spec.ts`

**Interfaces:**
- Produces (all pure, `now` passed in):
  ```ts
  type Phase = 'not_started' | 'setup' | 'game' | 'ended';
  function phase(play: Play): Phase;
  function isPaused(play: Play): boolean;
  function setupSeconds(play: Play, now: Date): number | null;
  function gameSeconds(play: Play, now: Date): number | null;
  function startSetup(play: Play, now: Date): Play;     // also startGame, finish, pause, resume
  function setSetupMinutes(play: Play, minutes: number, savedAt: Date): Play;   // also setGameMinutes
  function playedOnFor(created: Date): string;
  function isStale(play: Play, now: Date): boolean;     // in progress for over 24 hours
  function ranks(players: PlayPlayer[], scoring: Scoring): Map<string, number>;
  function teamTotals(players: PlayPlayer[]): { team: string; total: number | null }[];
  function suggestWinners(players: PlayPlayer[], scoring: Scoring): Set<string>;
  function applyResult(play: Play, winners: Set<string>, coopResult: 'won' | 'lost' | null): Play;
  ```

- [ ] **Step 1: Write the failing tests:**
  - Durations from timestamps; null before the phase starts; a running phase counts to `now`.
  - Pauses: one closed pause is subtracted; an open pause stops the clock at its start; a pause spanning `gameStartedAt` is split and both halves subtracted; `startGame` and `finish` while paused close the pause at `now`; `pause` while paused and `resume` while running change nothing.
  - Clocks stop at 24 hours for a stale play.
  - `setSetupMinutes(6)` moves `setupStartedAt` to 6 minutes before `gameStartedAt` and removes setup's pauses; `setGameMinutes(48)` moves `endedAt` and removes the game's pauses; on an untimed play both count back from `savedAt`.
  - `playedOnFor`: the device's local date, unshifted: 23:50 → that day; 00:00 and 03:00 → that day too.
  - Ranks: highest, lowest, ties share a rank (1, 1, 3), unscored players unranked; `coop` and `none` give no ranks.
  - Suggestions: best score wins, ties give several winners, teams pick the best team total, `coop` and `none` suggest nobody, nobody scored suggests nobody.
  - `applyResult` for coop sets every player's `won` to match; for teams marks the whole team.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** — `Work out play times, pauses and suggested results`

---

### Task 6: The plays service

**Files:**
- Create: `src/app/plays/plays.service.ts`, `guests.service.ts`, `ratings.service.ts`, `placeholder-plays.ts`
- Modify: `src/app/games/placeholders.ts`, `src/app/app.config.ts` (start `PlaceholderPlays`)
- Test: one spec per file, and `src/app/games/placeholders.spec.ts`

**Interfaces:**
- Produces:
  ```ts
  PlaysService.start(game: { bggId: number } | { placeholderId: string }, gameName: string): Promise<string>;  // new play's id
  PlaysService.play(id: string): Signal<Play | null | undefined>;
  PlaysService.inProgress: Signal<Play[]>;          // newest first
  PlaysService.recent: Signal<Play[]>;              // last 20 finished
  PlaysService.recentGames: Signal<{ bggId: number | null; placeholderId: string | null; gameName: string }[]>;
  PlaysService.update(id: string, change: (play: Play) => Play): Promise<void>;
  PlaysService.save(id: string, rating: { bggId: number; value: number | null } | null): Promise<void>;
  PlaysService.saveQuick(id: string): Promise<void>;
  PlaysService.discard(id: string): Promise<void>;  // also delete: removes its photo records and blobs
  GuestsService.all: Signal<Guest[]>;               // most recently played with first
  GuestsService.add(name: string): Promise<Guest>;  GuestsService.rename / remove (refuses when in use)
  RatingsService.rating(bggId: number): Signal<number | null>;
  ```

- [ ] **Step 1: Write the failing tests:**
  - `start` creates an `in_progress` play with `playedOn` from Task 5, `scoring` from the last finished play of the same game (else `highest`), and players copied from the last play with new IDs and no scores, or just the user (`isMe`, the account's username).
  - `update` reads the stored play inside the write, so two quick taps don't lose one.
  - `save` writes the play and the rating in one `apply`: unchanged rating writes nothing; a new value upserts with `ratingId`; `null` deletes it. If the play write fails, the rating isn't saved.
  - `saveQuick` saves `finished`, `scoring: 'none'`, no times.
  - `discard` and delete remove the play, its `play_photos` records, its blobs and its queued uploads; guests and the rating stay.
  - A play written by another device (put straight in the store) shows up in `inProgress`; finishing it here wins over the older copy.
  - Guests: adding trims and refuses blanks; `remove` refuses a guest used by a play; renaming leaves old plays' names alone.
  - Placeholders: `match` moves the placeholder's plays in the same transaction; a play that arrives later pointing at a matched placeholder is moved by `PlaceholderPlays`; an unmatched placeholder's plays stay.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** `Placeholders.change` uses `SyncStore.apply` with the play moves when `matchedBggId` changes.
- [ ] **Step 4: Run all frontend tests.** Expected: PASS.
- [ ] **Step 5: Commit** — `Start, change, save and delete plays`

---

### Task 7: Photos on the device

**Files:**
- Create: `src/app/photos/shrink.ts`, `photos.service.ts`, `photo-uploader.ts`, `photos-api.ts`, `photo-thumb.ts`
- Modify: `src/app/app.config.ts` (start the uploader)
- Test: one spec per file

**Interfaces:**
- Produces:
  ```ts
  function shrink(file: Blob, longEdge?: number): Promise<{ blob: Blob; width: number; height: number }>;  // 2000, JPEG 0.8
  PhotosService.add(playId: string, file: File): Promise<void>;
  PhotosService.photos(playId: string): Signal<PlayPhoto[]>;
  PhotosService.remove(id: string): Promise<void>;
  PhotosService.image(id: string): Signal<{ state: 'ready'; url: string } | { state: 'waiting' } | { state: 'failed' }>;
  PhotoUploader.start(): void;  PhotoUploader.pending: Signal<number>;
  ```
  `<app-photo-thumb [photo]>` shows the image, or "Uploading from another device".

- [ ] **Step 1: Write the failing tests:**
  - `shrink` (with a canvas stub where jsdom lacks one): a 4000×3000 image → 2000×1500; an 800×600 one is not enlarged; it asks `createImageBitmap` for `imageOrientation: 'from-image'`; the output is JPEG.
  - `add` stores the blob, the `play_photos` record and a queue entry in one Dexie transaction plus the sync write; it calls `navigator.storage.persist()` the first time.
  - The uploader, with fake timers: waits while the record is in the outbox; uploads once it isn't; one photo at a time; holds a Web Lock so one tab uploads; waits a minute after a failure or a 404; drops the queue entry after 204 but keeps the blob; drops blob and entry after 410; stops when offline or the login has expired.
  - `image`: the stored blob first; otherwise, for an `uploaded` record, fetches with the token, stores and shows it; `waiting` when not uploaded; object URLs are revoked when no longer shown.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement,** following `DetailsLoader` for the effect, lock and pause. `photos-api.ts` uses `HttpClient` with `responseType: 'blob'`.
- [ ] **Step 4: Run all frontend tests.** Expected: PASS.
- [ ] **Step 5: Commit** — `Shrink, keep and upload play photos`

---

### Task 8: The Play tab and choosing a game

**Files:**
- Create: `src/app/plays/play-tab/`, `src/app/plays/choose-game/`, `src/app/plays/clock.ts`
- Modify: `src/app/app.routes.ts`, `src/app/shell/shell.ts`, `src/app/games/game-page/`, `src/app/games/placeholder-page/`, `src/app/collection/collection-page/`
- Test: specs beside each, and `src/app/shell/shell.spec.ts`

**Interfaces:**
- Produces: routes `/play` (title `Play`), `/play/new` (title `Log a play`, back `/play`). `''` and `/home` redirect to `/play`. `TABS` gains `{ path: '/play', label: 'Play', icon: 'fa-play' }` after Collection. `Clock.now: Signal<Date>` ticking while subscribed.

- [ ] **Step 1: Write the failing tests:**
  - The Play tab lists in-progress plays with game, players and clock ("Paused" when paused; "Started yesterday · Finish or discard" when stale), the search box, Played recently (tapping starts a play and opens `/play/:id`) and Recent plays (a table from `nav:` up). Empty states for each.
  - Choosing: results in the order of the spec (played, Owned, stored, placeholders, BGG); offline shows `Add "Cascadia" as a placeholder game` and that starts a play of the new placeholder.
  - **Log a play** on the game page, the placeholder page and each Collection row starts a play of that game.
  - The app opens on `/play`, and the tab is third.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement,** reusing the search pieces from `games/search` where they fit.
- [ ] **Step 4: Run all frontend tests.** Expected: PASS.
- [ ] **Step 5: Commit** — `Add the Play tab and choosing a game`

---

### Task 9: Players and timers

**Files:**
- Create: `src/app/plays/play-flow/play-flow.ts`, `.html`, `players-step.ts`, `timer-step.ts`, `add-player.ts`
- Modify: `src/app/app.routes.ts`
- Test: specs beside each

**Interfaces:**
- Produces: route `/play/:id` (title follows the game name, back `/play`). The step shown comes from the play: no timestamps → players; a running phase → timer; ended → scores (Task 10). A finished play redirects to `/plays/:id`.

- [ ] **Step 1: Write the failing tests:**
  - Players: starts with the defaults from Task 6; removing a player; adding a guest from the list or a new name; **Discard** asks, then deletes and returns to `/play`.
  - **The quickest log**: from Played recently, tapping the game then **Save play** saves a finished play: three taps or fewer. Then the saved screen.
  - **Start setup** shows the setup clock and **Start game**; **Start game** from players skips setup; **Finish** opens scores.
  - **Pause** and **Resume** on both clocks; the clock shows "Paused"; after a reload the clock is still paused and the time right (fake timers, a new component instance).
  - **Add photo** and **Scores so far** are on the timer step.
  - A play finished on another device while open here switches to its page.
  - Clocks have an accessible label and aren't a live region.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Every button goes through `PlaysService.update` with a Task 5 function.
- [ ] **Step 4: Run all frontend tests.** Expected: PASS.
- [ ] **Step 5: Commit** — `Choose players and run setup and game timers with pause`

---

### Task 10: Scores, finish and saved

**Files:**
- Create: `src/app/plays/play-flow/scores-step.ts`, `finish-step.ts`, `saved-step.ts`, `rating-input.ts`, `scoring-switch.ts`
- Test: specs beside each

- [ ] **Step 1: Write the failing tests:**
  - The scoring switch starts from the play; ranks update as scores are typed; inputs are `inputmode="decimal"` and labelled `<name>'s score`; an empty field stays null.
  - Teams: team chips, renaming a team, totals; co-op: **We won** / **We lost**, with a toggle to show scores.
  - Finish: the result is preselected from `suggestWinners` and labelled "suggested from scores"; tapping changes it; nobody winning is allowed; result chips use `aria-pressed`.
  - Rating: prefilled from `RatingsService`; tapping the chosen number clears it; for a placeholder it reads `Match this game to BoardGameGeek to rate it`.
  - Times and date editable on Finish (Task 5's setters); photos add and remove.
  - **Save play** saves once when pressed twice, then shows saved: game, winners, **Log another play** (to `/play/new`).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Save through `PlaysService.save`.
- [ ] **Step 4: Run all frontend tests.** Expected: PASS.
- [ ] **Step 5: Commit** — `Enter scores, confirm the result, rate and save a play`

---

### Task 11: The play-in-progress bar

**Files:**
- Create: `src/app/shell/play-bar.ts`
- Modify: `src/app/shell/shell.html`, `shell.ts`
- Test: `src/app/shell/play-bar.spec.ts`

- [ ] **Step 1: Write the failing tests:** hidden with no running play and on the play's own screen; shows game and clock above the tabs on a phone and at the bottom of the content on a computer; "+1 more" with two; Pause and Resume work from it; tapping opens the play.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run all frontend tests.** Expected: PASS.
- [ ] **Step 5: Commit** — `Show a running play on every screen`

---

### Task 12: Editing a saved play

**Files:**
- Create: `src/app/plays/play-page/`
- Modify: `src/app/app.routes.ts`
- Test: spec beside it

**Interfaces:**
- Produces: route `/plays/:id` (title follows the game, back `/play`).

- [ ] **Step 1: Write the failing tests:** every part edits in place and saves through `PlaysService.update`: game (choosing another game), date, players (add, remove, rename on this play), scoring and scores, result, times, photos, notes. **Delete play** asks, then deletes and returns to `/play`. An unknown ID says `This play isn't on this device.`
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement,** reusing the step components from Tasks 9 and 10 where they fit.
- [ ] **Step 4: Run all frontend tests.** Expected: PASS.
- [ ] **Step 5: Commit** — `View and edit a saved play`

---

### Task 13: Guests and docs

**Files:**
- Create: `src/app/plays/guests-page/`
- Modify: `src/app/app.routes.ts`, `src/app/shell/account-menu.ts`, `src/CLAUDE.md`, `PLAN.md`
- Test: spec beside it

- [ ] **Step 1: Write the failing tests:** `/guests` (title `Guests`) lists guests with how many plays each; rename; remove is offered only for guests no play uses. The account menu links to it.
- [ ] **Step 2: Run, implement, run all frontend tests.** Expected: PASS.
- [ ] **Step 3: Update docs:** `src/CLAUDE.md` gets `plays/` and `photos/` in the structure and a line each on `PlaysService`, the photo stores and the uploader; `PLAN.md`'s schema gets the four tables.
- [ ] **Step 4: Commit** — `Manage guests and document plays and photos`

---

### Task 14: Check the whole thing

- [ ] **Step 1: Run everything:** server tests and types, frontend tests, `npm run test:scripts`, `npm run build`. Expected: all pass, under the build limit.
- [ ] **Step 2: Try it locally** on a build served by `npm run dev:api`, after `npm --prefix server run db:migrate:local`: the quickest log; a full play with a pause, scores, a rating and two photos; edit and delete; offline in the browser, then reconnect.
- [ ] **Step 3: Check an upgrade:** open the app with a database made by `main`, then this branch. Placeholders and lists are still there.
- [ ] **Step 4: Check two devices** in two browser profiles: start a play in one, pause and finish it in the other; both offline, one pauses and the other finishes, reconnect: the later sync wins and the times can be edited.
- [ ] **Step 5: Ask the owner before deploying.** Deploying needs the R2 bucket (`npx wrangler r2 bucket create bg-tracker-photos`, from `server/`), `npm --prefix server run db:migrate:remote`, then `npm run deploy`.
- [ ] **Step 6: The spec's "Check first" on the owner's phone,** with the app installed: a camera photo comes out upright at about 2000 px, and persistent storage is granted. If either fails, stop and tell the owner what changes.
- [ ] **Step 7: Go through the spec's "Done when" list** on the deployed app, with the owner doing the phone checks.
