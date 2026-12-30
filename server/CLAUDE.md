# BgTracker server

One Cloudflare Worker serves the Angular build as static assets and the API under `/api/*` (Hono, D1). Why Cloudflare: `docs/adr/0001-run-everything-on-cloudflare.md`. Scripts: `package.json`. Bindings and vars: `wrangler.jsonc`.

## Request flow

Static files are served before the Worker runs. `assets.run_worker_first: ["/api/*", "/img/*"]` sends API and image paths to Hono, and every other unknown path falls back to `index.html`. Inside Hono:

1. `assertJwtSecret` runs on every API request. In production a missing or public `JWT_SECRET` gives 500 `Server misconfigured`, while the static app still loads.
2. Then the route. Protected routes use the `authenticate` middleware, which puts the token payload in `c.get('user')`.
3. Expected failures throw `ApiError(message, status)`. `onError` turns them into `{ error }`. Everything else is logged and becomes a 500.

Every error response is JSON `{ "error": string }`, including validation (400), rate limits (429) and unknown API paths (404).

## Logins

- Passwords: PBKDF2-SHA256, stored as `pbkdf2_sha256$<iterations>$<salt>$<hash>`. Workers WebCrypto caps PBKDF2 at 100,000 iterations, so that is the count. `verifyPassword` returns `false` for any malformed hash and never throws.
- An unknown email still checks against `DUMMY_HASH`, so login timing doesn't reveal which emails exist. Keep the single error message `Invalid email or password`.
- Tokens: HS256 JWTs via `hono/jwt`, payload `{ userId, email, username, exp, version }`, lifetime `JWT_EXPIRES_IN` (default `7d`). Pass `'HS256'` to every `verify` call.
- `AUTH_LIMITER` allows 10 login, register or password reset requests per minute per `cf-connecting-ip`. It runs before validation, so malformed requests count too.
- `authenticate` refuses a token whose `version` isn't the account's `users.token_version`. Raise that column to end all of an account's logins; tokens without a version count as 0.
- Password reset (`src/auth/resets.ts`): `POST /api/auth/forgot-password` `{ email }` always answers 202 and looks the address up afterwards, so it doesn't reveal which emails exist. `POST /api/auth/reset-password` `{ token, password }` sets the password, deletes the account's links and raises `token_version`. Links last an hour, at most 3 per account at once, and `password_resets` holds only their hashes. Never log a token or an address.
- Reset emails go through Resend (`src/auth/reset-email.ts`) with the Worker secret `RESEND_API_KEY` (`wrangler secret put RESEND_API_KEY`), from `EMAIL_FROM`, linking to `APP_URL`. Without the key, production answers 503, and `wrangler dev` prints the link's path in its console.
- Emails are stored lowercased. Columns are snake_case in D1, and fields are camelCase in the API.

## Games and BoardGameGeek

- `BggClient` (`src/bgg/client.ts`) calls the BGG XML API with `BGG_TOKEN` (a Worker secret, `wrangler secret put BGG_TOKEN`; local: `.dev.vars`) as a Bearer token. It retries once after `BGG_RETRY_DELAY_MS` (default 2000) on 202, 429, 5xx, or a 200 whose body has no `<items>` root (an error page or a message), then 503. Nothing from such an answer is parsed or cached. `things(ids)` fetches in sequential batches of 20. Build it with `bggClient(env)`.
- Games are cached in D1 (`games`, `game_links`). `GamesService` serves from D1 and refetches after 30 days. Search results are cached 24 h.
- `POST /api/games/load` takes 1 to 20 IDs and fetches the missing and old ones in one BGG request. `GET /api/games?ids=` reads D1 only.
- `POST /api/collection/import-preview` `{ username }` (1–50 characters, trimmed) reads a BGG collection for the import screen. It asks BGG twice, base games then expansions, with `brief=1` and no status filters, and answers at once: 202 `{ status: 'preparing' }` while either is a 202 (the device asks again), 404 for an unknown username, otherwise `{ games, removed }`, where `removed` is this user's deleted entries. `BggClient.collection` returns null on a 202 instead of retrying; nothing is cached. `COLLECTION_LIMITER` allows 30 a minute per user. The answers' shape is recorded in the piece 2 spec, under "Confirmed on 2026-12-20".
- `/img/bgg/*` proxies BGG images same-origin so the service worker can cache them. It is listed in `run_worker_first`, and API image URLs are rewritten to it. It shares the app's origin, where the login token is readable, so it passes on only the listed image types (never SVG), follows no redirects and sends `nosniff` and a sandbox CSP. Raise `CACHE_VERSION` in `src/images/routes.ts` when tightening these rules.

## Sync

- `/api/sync/push` and `/pull` work on tables registered in `src/sync/tables.ts`. To sync a new table, add its migration (with `user_id`, `updated_seq`, `deleted`) and append a `SyncedTable` (name, writable fields, schema, `canWrite`, `visibility`) to `SYNCED_TABLES`. No route changes.
- `json: [field]` stores a field as JSON text: stringified on push, parsed on pull, and validated in its parsed shape. `serverFields` lists columns only the server sets: pull returns them, a push never writes them, and a new row gets the column's default.
- A field added to a table later goes in `keepIfMissing`: an app version that doesn't know it leaves it out, and the push then keeps the stored value. An explicit null clears it.
- The upsert only updates a row of the same `user_id`. A table several people may write needs its own rule there, not just in `canWrite`.
- `friend_links` is read-only for devices (`canWrite` is always false). `shared_plays` in a pull isn't a table: it is read from `play_viewers` (see "Friends and shared plays").
- Records of one user must never share an `updated_seq`: a pull page can end between them and the rest would be skipped. A statement that changes many rows gives each its own number.
- Widening `visibility` doesn't send records that already exist: their `updated_seq` is below the device's cursor. Nothing removes records from a device when they stop being visible either. A piece that widens visibility needs a cursor reset or a cursor per scope, and a way to remove what is no longer shared.
- A device cursor covers all tables, and older app versions skip tables they don't know while it advances, so adding a table also needs a cursor reset on the device (`src/CLAUDE.md`).
- Push accepts at most 100 mutations, pull returns at most 500 records. `sync_mutations` makes pushes exactly-once.

## Plays and photos

- Plays, guests, ratings and photo records are synced tables (`src/plays/schemas.ts` holds their rules). A play's players, pauses, `turns` (turn timers) and `round` are JSON fields. The last two stay with the logger: a shared play leaves them out. Ratings have one record per user and game, with an ID the device derives.
- `PUT /api/photos/:id` stores a play photo's JPEG (at most 3 MB) in R2 (`PHOTOS`, bucket `bg-tracker-photos`) under `photos/<userId>/<id>.jpg`. Its `play_photos` record must already have synced: 404 without it, 410 once it is deleted. The upload sets the record's server field `uploaded` with a new sequence number, so other devices learn it arrived. `GET /api/photos/:id` serves it to its owner and the play's viewers, `private` and `nosniff`. `PHOTOS_LIMITER` allows 60 photo requests a minute per user.

## Reading scores from photos

- `POST /api/photos/:id/read` has Workers AI (`AI`) read the scores in the user's own uploaded photo. The device sends the players and rows. `src/photos/reader.ts` holds the model, the prompt and the checks; `reading-schemas.ts` the request and the answer.
- Only accounts with `users.can_read_photos = 1` may use it, checked on every reading; `GET /api/photos/reading` answers `{ allowed }`. Switch one on from `server/` with `npx wrangler d1 execute bg-tracker --remote --command "UPDATE users SET can_read_photos = 1 WHERE username = '<username>'"`. `READING_LIMITER` allows 5 readings a minute per user.
- Never store or log the photo, the names or the model's answer. On a failure only the error code is logged.
- A model may ignore the requested format. `checkAnswer` keeps only known players, rows and options with values that fit, so nothing else in a photo reaches the device. Players, rows and options go to the model as codes (`P1`, `R1`, `O1`), never as ids.
- 503 means the reading failed or the day's free allowance is used up (Workers AI code 3036); the message tells which.
- Before changing the model or the prompt, run `npm run trial` on real photos: `trial/README.md`.

## Scoresheets

- `scoresheets` is a synced table, one record per user and game or placeholder. A play's `sheet` is its own copy of the rows with the values entered (`src/plays/sheet-schemas.ts`), so changing a sheet never touches a play.
- A row's `needs` names another row that must be filled in for it to score. Only the device works that out; a link to a row that isn't there is accepted and ignored.
- The totals are in each player's `score`. Never refuse a play because its sheet doesn't add up: the device would drop it. Values for unknown players and rows are left out.
- `GET /api/friends/scoresheets/:bggId` returns friends' sheets to copy. People at a game night who aren't friends are never included, unlike in `/api/friends/collections`.

## Friends and shared plays

- `friend_links` has two rows per friendship or request, one per person. Only `/api/friends` and `/api/invites` change them (`src/friends/service.ts`). `GET /api/invites/:token` works without a login and shows only a username. `FRIENDS_LIMITER` allows 20 changes a minute per user, `INVITES_LIMITER` 30 lookups a minute per address.
- `play_viewers` says who a play is shared with. After anything that can change it (a play, a photo, a guest's link, a new friendship), run `shareStatements(db, scope)` (`src/plays/viewers.ts`) in the same batch, after the change. It shares finished plays with players who are friends of the logger now or already were viewers, and gives a row that loses access a new sequence number so devices remove the play.
- A play naming someone who isn't a friend is saved and just not shared. Never refuse it: the device would drop a play logged offline.
- `toSharedPlay` decides what a viewer gets. Notes, guest IDs and placeholder IDs stay with the logger, and in a shared play `isMe` marks the viewer.
- `POST /api/plays/:id/replace-with/:otherId` settles a play logged twice. It deletes the user's copy only while the other exists, checked in the same write.
- `POST /api/friends/collections` returns the lists and ratings of friends, and of people at an open night with the user who agreed to show theirs, with a cursor per person. Anyone else is left out.

## Game nights

- `game_nights`, `night_people` and `night_games` are pushed through `/api/sync/push`, but `NightWrites` (`src/nights/push.ts`) handles them instead of `SYNCED_TABLES`: everyone at a night may change it. Each write checks the rights again in its SQL.
- They have no `updated_seq` and aren't in the pull. `GET /api/nights` returns the user's open nights whole.
- A night is over when ended, or 12 hours after its last activity (`src/nights/access.ts`). An ended night can't be reopened, and a late push to one doesn't bring it back. A play is never refused because of its night.
- Only the person themself can set `shares_lists`. Until it is true, people at the night who aren't their friends get nothing of theirs.

## Cron

`src/cron.ts` runs daily (`triggers.crons` in `wrangler.jsonc`). It refreshes up to 100 games last fetched over 30 days ago (oldest first), deletes the R2 images of up to 20 photos deleted over 30 days ago (setting `uploaded = 0` without a new sequence number), then deletes expired `password_resets` and `sync_mutations` older than 30 days. A BGG or R2 failure is logged and the rest still runs.

Free-plan limits per invocation: 50 outbound requests and 50 D1 queries (a `db.batch` counts as one). Keep new queries and fetches well inside both. The cron uses 5 BGG calls and a handful of D1 calls.

## Local development

- `server/.dev.vars` holds local secrets (copy `.dev.vars.example`). Set the production secret with `wrangler secret put JWT_SECRET`.
- Migrations live in `migrations/`. Apply them with `npm run db:migrate:local` or `db:migrate:remote`, and add new ones as the next numbered file.
- Run `npm run dev:api` and `npm run dev:web` from the repo root. `ng serve` proxies `/api` and `/img` to the Worker on port 8787. Workers AI has no local version: `wrangler dev` connects to the real one with your Wrangler login, and readings use the allowance.

## Tests

- Vitest 4 with `@cloudflare/vitest-plugin`, running inside the Workers runtime with local D1. Migrations are applied in `test/apply-migrations.ts`.
- Import `env` and `exports` from `cloudflare:workers`. `test/bgg-mock.ts` has `mockBgg()` to fake BGG responses (it returns the fetch spy). Cron tests call `worker.scheduled` with `createScheduledController`. `test/helpers.ts` has `api()` for calling the Worker and `registerUser()` for setting up users.
- Remote bindings are off in tests, so nothing reaches Workers AI. Replace `env.AI` with a fake (`test/photo-reading.test.ts`).
- The rate limiter is shared across tests. Give each request its own `cf-connecting-ip`, which `jsonPost` does by default.
- Binding types for tests come from `test/env.d.ts`, which augments `Cloudflare.Env`. `skipLibCheck` hides errors in `.d.ts` files, so after editing one, confirm `env.DB` still type-checks in a test.
- TypeScript is pinned to 5.9 to match the frontend.
