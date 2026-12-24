# Piece 8: reading scores from a photo

**Date:** 2026-12-23
**Status:** Approved by the owner on 2026-12-23.
**Builds on:** [Piece 3](2026-12-21-piece-3-logging-plays-design.md), [Piece 6](2026-12-22-piece-6-scoresheets-design.md) · **Decisions:** [ADR 0001](../../adr/0001-run-everything-on-cloudflare.md) · **Feature map:** [2026-12-17-feature-map-design.md](2026-12-17-feature-map-design.md)

Items marked *(proposed)* are Claude's calls. The owner can change any of them.

## Intent

Fewer scores to type. Someone photographs the score pad, the score track or the board, and the app fills in what it can read for them to check.

## Goals

- **Four kinds of photo:** paper score sheets, score tracks, score screens, and counting what is on the board (owner, 2026-12-23).
- **Cloudflare Workers AI does the reading** (owner, 2026-12-23).
- **Only accounts the owner allows can use it** (owner, 2026-12-23).
- **A button starts a reading.** A photo nobody asks about is never sent to the model (owner, 2026-12-23).
- The user checks the scores before anything is saved, and the photo is always kept.
- Asked for offline, a reading waits and runs once the phone is back online.

## Non-goals

- Knowing each game's rules. The app adds up only what the game's scoresheet describes.
- Reading several photos as one. Each is read by itself, and their results can be used one after another.
- Reading a photo in a play someone else logged. Only the logger can change its scores.
- A screen for managing who is allowed.

## Anti-goals

- A score is saved, or one already entered is replaced, without the user seeing it.
- A guess looks as certain as a clear reading.
- Checking the result takes longer than typing the scores.
- Someone who isn't allowed sees a button that doesn't work.

## Constraints

- The Worker can only read a photo after its image has uploaded, which happens after its record has synced.
- `player.score` holds the total. With a scoresheet in use, the total comes from its rows and can't be set by itself.
- Workers AI gives 10,000 neurons a day free, reset at 00:00 UTC. On the Workers Free plan further calls fail; on Workers Paid they cost $0.011 per 1,000.
- Cloudflare says a model may not follow a requested JSON schema, so every answer has to be checked.
- The free plan allows little CPU time per request, and a photo can be 3 MB.
- Cloudflare says it neither keeps the photos nor trains on them, unless logging is switched on.

## Approaches

**Which model** (prices checked 2026-12-23):

| Model | Trade-off |
|---|---|
| **Qwen 3.8 27B (proposed)** | Built for images, can reason before answering, accepts a JSON schema, and isn't on Cloudflare's paid-only list. My estimate is 400 to 1,000 neurons a photo, so about 10 to 25 free a day, or around 1¢ each beyond that. |
| Gemma 4 26B | About a tenth of the price for output. The fallback if it reads as well in the trial. |
| Clef 2 | Gives a real probability for each answer, but only picks from listed options and shrinks photos to about 1 megapixel, which hurts small handwriting. |

The model is one constant in one file, so changing it is a small edit.

**Where a reading is kept until it is used:**

| Approach | Trade-off |
|---|---|
| **On the device that asked (proposed)** | No new synced table, and works with the offline queue. A reading asked for on the phone doesn't show on the computer. |
| A synced record | Shows everywhere, but adds a table and a cursor reset for something that lives for minutes. |

## Design

### 1. Asking

- Each photo in a play gets **Read scores**, on the timer, Finish and play screens, if the account is allowed. The Scores screen gets **Read from a photo**, which takes or chooses one.
- **What's in the photo?** Score sheet, Score track, Score screen or The board. It starts as what was last used for this game *(proposed)*. Telling the model what it is looking at should beat making it guess.
- **Score track and The board** also ask for each player's color. The colors are remembered for that play on that device *(proposed)*.
- **The board** needs a scoresheet with at least one row the model can count *(proposed)*. The model reports what it counts, such as 6 eggs, and the app works out the points. Without a sheet, the screen offers to make one.
- The photo then shows its state: *Waiting for a connection*, *Reading…*, *Check scores* or *Couldn't read*. The user can carry on with the play meanwhile, or cancel.

### 2. The request

`POST /api/photos/:id/read`, with the login token:

`{ kind, players: [{ id, name, color }], rows, rounds }`

- The device sends the play's players and rows, so the play itself needn't have synced.
- The photo must be the user's own, not deleted, and uploaded. The Worker reads it from R2.
- 403 when the account isn't allowed, 404 or 410 as for photos today, 429 over the limit, 503 when the day's free allowance is used up or the model fails.
- A new `READING_LIMITER` allows 5 a minute per user *(proposed)*.
- The Worker stores nothing and never logs the photo or the names.

The answer, after checking:

`{ players: [{ playerId, label, total, values: [{ rowId, round, value, sure }], sure }], problem }`

- `label` is the name or color seen in the photo. `playerId` is null when it matches nobody.
- Unknown players and rows, values that don't fit the row's kind, and rounds out of range are dropped. An answer that isn't valid JSON counts as a failed reading.
- Text in a photo is only ever read as scores. The answer can hold nothing but numbers, known IDs, short labels and a problem from a fixed list, so words in a photo can't make the app do anything.

### 3. Checking

A screen at `/plays/:id/photos/:photoId/scores`, with the photo on top, where it can be enlarged, and the scores below. On a computer they sit side by side.

- Scores appear in the same table as the scoresheet, or one per player without one. Every value can be corrected.
- **Doubtful values are marked** with an icon and the word "Check", not only a color. A value is doubtful when the model says so, or when a player's rows don't add up to the total written in the photo. "Written total 84, rows add up to 81" is shown under that player.
- **Values from The board are all marked as estimates** *(proposed)*.
- A label that matches nobody can be given to a player. The same player can't be used twice.
- **Where a score was already entered** and differs, both are shown and the entered one stays unless the user picks the new one.
- **Totals without rows,** as from a score track, when the play already has scoresheet values: they are only compared ("Track 87, scoresheet 84"), because the total comes from the rows. With no values entered, they are saved as plain totals.
- **Use these scores** saves everything in one change. Nothing is saved before that. The winner is then suggested and confirmed as today.
- Values left empty stay empty. An empty cell is never read as 0.

### 4. When it can't tell

- The model is told to leave out what it can't see rather than guess, for example stacked or hidden markers.
- **Nothing readable** says why where it can: too blurry, too dark, no scores in the photo, or something is covered. It offers **Try again**, **Choose another type** and typing the scores.
- **The day's allowance is used up:** "No more photo readings today. Try again tomorrow, or type the scores."

### 5. Waiting and offline

- A local-only store, `photoReadings`: photo, play, kind, colors, state and result. `AppDb` version 7 adds it. No synced table changes, so the cursor isn't reset.
- `PhotoReader` works like `PhotoUploader`: one reading at a time, in one tab, while online and logged in, once the photo has uploaded. A lost connection puts the reading back to waiting. Any other failure stops and shows **Try again**, so a failing photo doesn't use up the allowance.
- A reading is deleted when its scores are used, or when it is dismissed or its photo or play is deleted.
- If the play changed in the meantime, values for players and rows that are gone are left out.

### 6. Who is allowed

- Migration `0009_photo_reading.sql` adds `can_read_photos` to `users`, 0 by default. It only adds.
- The owner switches an account on with one documented `wrangler d1 execute` command *(proposed)*. It is rare enough not to need a screen.
- `GET /api/photos/reading` answers `{ allowed }`. The device keeps the last answer, so the button also shows offline.
- The server checks on every reading, so switching someone off takes effect at once.

### Accessibility

States are announced as they change. The table keeps piece 6's cell names and adds "check this" to doubtful ones. Colors are chosen by name, not only by swatch.

## Tests

- **Server:** not allowed, someone else's photo, a viewer of a shared play, deleted, not uploaded yet, the limit, allowance used up; answers that aren't JSON, have unknown players or rows, wrong kinds or absurd numbers. The model is always faked.
- **Using a reading:** each row kind; rounds; a mismatched total; an entered score kept; totals with and without scoresheet values; negative scores; a player or row removed meanwhile.
- **Waiting:** asked offline, upload first, connection lost midway, two tabs, photo deleted while waiting, cancel.
- **Screens:** no button when not allowed, each photo type, colors, doubtful values, matching a label by hand, nothing saved before **Use these scores**.

## Check first

1. **A trial on the owner's real photos,** before any screens are built: at least 5 of each kind, with the right scores written down. It compares Qwen 3.8 and Gemma 4 and records accuracy, time and neurons here.
2. **A kind is included only if it earns its place** *(proposed)*: at least 9 of 10 values right for score sheets and screens, and 8 of 10 for tracks and the board, with most mistakes marked as doubtful. Counting the board is the likeliest to miss this. One that does is left out and brought back to the owner.
3. That a 3 MB photo fits in the Worker's CPU time, and how the test setup handles the AI binding.

### Found so far (2026-12-23)

The trial is ready (`server/trial/README.md`) and waits for the owner's photos. To see that it works, it was run on one made-up, clearly drawn score sheet, which says nothing about real photos:

- Both models read all 12 values. Qwen took 13 to 22 seconds and about 260 neurons, Gemma 75 to 89 seconds and about 90 to 120.
- Both answered with a row's name instead of its code until the format allowed only codes, so the check now accepts either.
- Tests run with remote bindings off and a fake `AI`.
- CPU time still has to be checked on the deployed Worker.

The permission, the endpoint and its checks (step 2) were built before the trial, since they don't depend on its result.

## Order of work

1. The trial.
2. The permission, the endpoint and its checks.
3. Asking, waiting and the offline queue.
4. The checking screen, first for score sheets and screens, then tracks and the board.

Each step works on its own and can be deployed. Migration `0009` has to run before the Worker that uses it.

## Done when

- On the deployed app, a photo of a real score pad fills in the scoresheet, one wrong value is corrected, and the total and suggested winner are right.
- A score track photo gives the right totals to the right players.
- A reading asked for in airplane mode runs after reconnecting.
- A blurry photo says so and changes nothing.
- An account that isn't allowed sees no button and gets 403 from the server.
- All tests pass.
