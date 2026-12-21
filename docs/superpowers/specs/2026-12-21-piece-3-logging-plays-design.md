# Piece 3: logging plays

**Date:** 2026-12-21
**Status:** Draft. The four questions the feature map left open were answered by the owner on 2026-12-21; the rest awaits approval.
**Builds on:** [Piece 1](2026-12-17-piece-1-games-and-offline-design.md), [Piece 2](2026-12-19-piece-2-collection-design.md) · **Decisions:** [ADR 0002](../../adr/0002-own-sync-layer.md) · **Feature map:** [2026-12-17-feature-map-design.md](2026-12-17-feature-map-design.md) · **Mockups:** `play-choose`, `play-setup`, `play-timers`, `play-scores`, `play-finish`, `play-saved` in [docs/mockups/index.html](../../mockups/index.html)

Items marked *(proposed)* are Claude's calls. The owner can change any of them.

## Intent

Record a play at the table without getting in the way of the game. The phone is the main device. Timing, scores, the result, a rating and photos are all there for people who want them, and none of them is required. Every later piece reads what this one stores: friends see the plays they were in (piece 4), the picker uses ratings and real play times (piece 5), scoresheets replace simple scores (piece 6), and stats count results (piece 7).

## Goals

- **The quickest log is game, players, Save** (owner, 2026-12-21). Players start filled in, so it is about three taps.
- The full flow on one phone: choose game → **Start setup** ⏱ → **Start game** ⏱ → scores → result, rating, photos → **Save**.
- A play in progress syncs, so it can be started on one device and finished on another (owner, 2026-12-21).
- Times survive a locked screen, a closed app and a dead battery (decision 6), and can be edited afterwards.
- Setup and game timers can be paused and resumed (owner, 2026-12-21).
- One score per player, and a result that is suggested from the scores and confirmed by the user (decision 2): winners, a co-op win or loss, or teams.
- **One rating per game per person, the latest replaces the earlier one** (owner, 2026-12-21).
- One or more board photos per play, **shrunk on the device** before they are stored (owner, 2026-12-21).
- Everything works offline, photos included. Photos upload when back online.
- Any play can be opened and edited after it is saved.

## Non-goals

- Friends as players. Friends arrive in piece 4. Until then the players are the user and guests (decision 3).
- Plays showing up in other players' histories (piece 4), duplicate detection (piece 4).
- Game nights. A play is always logged on its own here; piece 5 adds the night around it (decision 4).
- Custom scoresheets (piece 6), stats and the full searchable history (piece 7), reading scores from photos (piece 8).

## Anti-goals

From the feature map, and the ones this piece is most likely to break:

- Logging forces a step: timing, scores, a result or a photo, when someone only wants to record who played.
- A play logged offline is lost, or quietly duplicated after syncing.
- The result is worked out by assuming the highest score wins, with no chance to change it.
- A running timer drifts or resets when the phone locks or the app is closed.
- A photo that never uploaded is deleted from the device.

## Constraints

- Sync is last write wins per record (ADR 0002). Two devices changing the same record keep only the later change.
- Device storage is IndexedDB. Browsers may evict it under storage pressure unless the app asks for persistent storage.
- R2 is reached through the Worker. Workers free plan: 50 D1 queries and 50 subrequests per invocation, little CPU time, so the Worker cannot resize images.
- `<img>` cannot send the login token, so private photos cannot be shown with a plain image URL.
- Players who are guests have no account. Piece 4 must be able to link a guest to an account later (decision 3).

## Approaches

**Where players and scores are stored:**

| Approach | Trade-off |
|---|---|
| **Inside the play record (proposed)** | One record per play, saved and synced in one piece, so a play can never be half there. Two devices editing different players of one play at the same moment would lose one edit, which is rare because one person logs a play. |
| One record per player per play | Concurrent edits to different players survive, and piece 4 can find "plays I was in" with an index. Many more records, and a play and its players can arrive separately, so screens must handle a play with missing players. |

Piece 4 still needs to find the plays a user was in. With players inside the play, the server keeps its own lookup table of play and player, rebuilt whenever a play is pushed. That table is not synced, so the choice above stays open to change in piece 4 without moving device data.

**How photos travel** *(proposed)*:

| Approach | Trade-off |
|---|---|
| **A synced photo record, and the image uploaded separately** | The play and its photo list sync as usual; the image follows when there is a connection. Other devices see that a photo exists before its image arrives. Needs its own upload queue. |
| The image inside a sync mutation | One mechanism, but sync batches would grow to megabytes, and one slow photo would hold back every other change. |

**How a running play is stored:** as a normal play record with `status: in_progress` and its start timestamps (owner chose to sync it). The alternative, keeping it on the device until saved, loses the play if the phone dies mid-game.

## Design

### 1. Records

Three new synced tables, all visible to and writable by their owner only, as with `collection_entries`. Each has the standard sync columns and an index on `(user_id, updated_seq)`.

**`plays`**: one per play.

| Field | Column | Notes |
|---|---|---|
| `id` | `id` | Random UUID made on the device |
| `status` | `status` | `in_progress` or `finished` |
| `bggId` | `bgg_id` | The game, or null when it is a placeholder |
| `placeholderId` | `placeholder_id` | A `placeholder_games` ID, or null. Exactly one of the two is set |
| `gameName` | `game_name` | 1–300 characters, copied so the play can be shown before the game is loaded |
| `playedOn` | `played_on` | `YYYY-MM-DD`, the evening the play belongs to, in the device's time zone. Editable |
| `setupStartedAt` | `setup_started_at` | ISO timestamp or null |
| `gameStartedAt` | `game_started_at` | ISO timestamp or null |
| `endedAt` | `ended_at` | ISO timestamp or null |
| `pauses` | `pauses` | JSON array of `{ start, end \| null }` ISO timestamps, at most 50. Empty when never paused |
| `scoring` | `scoring` | `highest`, `lowest`, `coop`, `teams` or `none` |
| `coopResult` | `coop_result` | `won`, `lost` or null; only for `coop` |
| `players` | `players` | JSON array, at most 20, see below |
| `notes` | `notes` | Up to 2000 characters, or null *(proposed)* |

A player: `{ id, guestId | null, isMe, name, score | null, team | null, won }`.

- `id` is a random UUID per player in the play, so scores stay attached when the list is reordered.
- `isMe` marks the user who logged it. Piece 4 adds a `userId` for friends.
- `name` is copied from the guest or the user, so a renamed guest keeps their old name on old plays until the play is edited *(proposed)*.
- `score` is a number with up to two decimals, or null when not entered.
- `team` is a short label such as "Team 1", set only when `scoring` is `teams`.
- `won` is stored, never worked out when reading (decision 2). For `coop` every player's `won` matches `coopResult`. For `teams` every player on a winning team has `won: true`.

**Times.** Durations are never counted on the device; the screens show the difference between two timestamps (decision 6).
- Setup lasts from `setupStartedAt` to `gameStartedAt`, and the game from `gameStartedAt` to `endedAt`, each minus the paused time inside it.
- **Pauses** are stored as timestamps too, so a paused clock stays paused through a locked screen or a closed app. At most one pause is open (`end: null`), and only while the play is `in_progress`. A pause that spans **Start game** counts towards neither phase: it is split at `gameStartedAt` and both halves are subtracted.
- Editing a time afterwards moves the timestamps: editing setup to 6 minutes moves `setupStartedAt` to 6 minutes before `gameStartedAt`; editing the game to 48 minutes moves `endedAt` *(proposed)*. Editing a phase's time removes that phase's pauses, so the number typed is the number kept. A play with no timer can be given times the same way, counted back from when it was saved.
- A play saved without timing has all three null, and stats leave it out of play times.

**`guests`**: names the user has played with who have no account.

| Field | Column | Notes |
|---|---|---|
| `id` | `id` | Random UUID |
| `name` | `name` | 1–50 characters, trimmed |
| `linkedUserId` | `linked_user_id` | Always null in piece 3. Piece 4 sets it when the guest joins |

Guests are the user's own list: two users who both play with "Sam" each have their own Sam until piece 4 links them. Guests are never deleted while a play uses them; a guest no play uses can be removed from the guest list.

**`ratings`**: one per game per user (owner, 2026-12-21).

| Field | Column | Notes |
|---|---|---|
| `id` | `id` | Version 5 UUID from the user's ID and the BGG ID, with its own namespace, as `entryId` does for lists |
| `bggId` | `bgg_id` | |
| `rating` | `rating` | Whole number 1–10 |
| `ratedAt` | `rated_at` | ISO timestamp, for piece 5 and 7 |

Deleting the record removes the rating. The same ID on every device means two devices rating the same game offline make one record, and the later rating wins. Placeholder games can't be rated until they are matched *(proposed)*: the rating step says "Match this game to BoardGameGeek to rate it".

**Device:** a new `AppDb` version adds the three stores (`plays: 'id, status, playedOn, bggId, placeholderId'`, `guests: 'id, name'`, `ratings: 'id, bggId'`) and the local-only stores for photos (section 4). Its upgrade deletes the sync cursor, as `src/CLAUDE.md` requires.

**Server:** one migration with the three tables. Validation checks the rules above: exactly one of `bggId` and `placeholderId`, `coopResult` only with `coop`, 1–20 players, unique player IDs, at most one `isMe`, `won` matching `coopResult` for co-op, and pauses in order, not overlapping, inside the play's times, with an open pause only while `in_progress`. A record that breaks them is refused like any other change.

### 2. Starting a play

**The Play tab (`/play`)** is added to the bottom bar and side menu after Collection, where the mockup's frame puts it (Friends and Stats follow in later pieces), and becomes the screen the app opens to (the mockup's frame). It shows, top to bottom:

1. **In progress:** any running plays, each with its game, players and the running timer. Tapping one opens it.
2. **Log a play**, with a search box over the user's games and BoardGameGeek.
3. **Played recently:** the last 8 games played, newest first. Tapping one starts a play of it.
4. **Recent plays:** the last 20 plays, each opening its play page. Piece 7 replaces this with the full history.

**Choosing a game** (`/play/new`): typing searches, in this order, games the user has played, their Owned list, other games stored on the device, placeholders, then BoardGameGeek. Offline, BoardGameGeek is replaced by **Add "⟨name⟩" as a placeholder game**, as search does in piece 1. The game page and the Collection tab also get a **Log a play** button.

**The players screen** (`/play/:id`, before any timer has started):
- The play record is created when a game is chosen, as `in_progress` with no timestamps, so it survives an app restart from the first tap *(proposed)*. Leaving with **Discard** deletes it.
- Players start as **the people from the user's last play of any game** *(proposed)*, or just the user when there is none. Each can be removed with one tap.
- **Add a player** offers the user's guests by most recently played with, and a box to type a new name. A new name creates a guest.
- Three actions, in this order:
  - **Start setup** ⏱, the main button.
  - **Skip timing, enter scores.**
  - **Save play** as a text button. This is the quickest log: game, players, Save. It saves the play as `finished` with no times, no scores and `scoring: none`.

### 3. During and after the game

**Timers** (same address, the play's state decides what shows):
- **Start setup** sets `setupStartedAt`. The screen shows the setup clock and **Start game**, which sets `gameStartedAt`. Then it shows the game clock and **Finish**, which sets `endedAt` and opens scores.
- **Start game** can also be pressed from the players screen, skipping setup.
- **Pause** sits next to the main button while either clock runs. It adds an open pause; the clock stops and shows "Paused", and the button becomes **Resume**, which closes the pause. **Start game** or **Finish** pressed while paused closes the pause at that moment.
- The play-in-progress bar and the In progress list show "Paused" for a paused play, and Pause and Resume are also on the bar *(proposed)*, so a play can be paused from any screen.
- Clocks are drawn from the timestamps once a second while visible, so a locked phone or a closed tab loses nothing.
- **Add photo** and **Scores so far** are on the timer screen.
- **A play-in-progress bar** sits above the tabs on every other screen while the user has a running play, with the game and the running clock. Tapping it opens the play. With more than one running, it shows the newest and "+1 more".
- **Another device:** a play started on the phone shows in In progress on the computer once it syncs, and either device can carry on. Each timer button, Pause and Resume included, writes the play, so whichever device presses Finish first wins; the other device's screen updates when it syncs. If both press a button offline, the later sync wins (ADR 0002) and the user can edit the times *(proposed)*.
- A play still `in_progress` after 24 hours is shown in In progress as "Started yesterday · Finish or discard", with its clock stopped at 24 hours *(proposed)*. Nothing is finished or discarded automatically.

**Scores** (mockup `play-scores`):
- **How is it won?** Highest, Lowest, Co-op, Teams, No scores. It starts as the choice from the user's last finished play of this game, else Highest *(proposed)*.
- One number field per player, opening the number pad, in a list that ranks as scores are typed. Ties share a rank.
- Teams: each player gets a team chip (Team 1, Team 2, … renamable); scores are entered per player and the team total is shown.
- Co-op: no score fields, just **We won** / **We lost**; scores can still be shown with a toggle for co-op games that keep a score.
- Scores can be entered during the game (**Scores so far**) or after **Finish**.

**Finish** (mockup `play-finish`), one screen so **Save play** is always one tap away:
- **Result**, labelled "suggested from scores": the players with the best score are preselected as winners (several on a tie), the team with the best total for teams, nothing preselected for co-op or no scores. Tapping a player changes it. Nobody winning is allowed.
- **Your rating of ⟨game⟩**, 1–10, prefilled with the user's current rating. Choosing a number replaces it; tapping the chosen number again clears it. Optional.
- **Photos:** thumbnails and **Add**.
- **Times:** setup and game, each with **Edit**. The date, with **Edit**.
- **Save play** sets `status: finished`, and saves the rating in the same `SyncStore.apply` transaction.

**Saved:** a short confirmation with the game, the winners and **Log another play** (mockup `play-saved`, without the game-night buttons, which come in piece 5).

**Editing** (`/plays/:id`): a finished play opens on one page with every part editable in place: game, date, players, scores, result, times, photos, notes. **Delete play** asks first, deletes the play's record and its photo records, and leaves guests and the rating alone. Changing the game of a play to another game is allowed; this is how a placeholder's plays move to the real game when the placeholder is matched (below).

**Placeholder matching:** when a placeholder is matched to a BGG game (piece 1), its plays are moved to that game in the same transaction: `bggId` set, `placeholderId` cleared *(proposed)*. A play synced later from another device that still points at a matched placeholder is moved the next time this device sees it.

### 4. Photos

**On the device:**
- **Add** opens the camera on a phone (`<input type="file" accept="image/*" capture="environment">`, with a second choice to pick from the library) and a file picker on a computer.
- The image is decoded, turned upright from its EXIF orientation, and drawn at **2000 px on the long side**, then saved as JPEG at quality 0.8 (owner chose resizing on the device). Smaller images are not enlarged. Location and other metadata are dropped by the redraw, which matters once photos are shared in piece 4.
- The result is stored in a local-only Dexie store `photoBlobs` (`id → Blob`), and a synced **`play_photos`** record is written with it: `{ id, playId, width, height, bytes, takenAt }`. The record also has `uploaded`, which only the server sets.
- A local-only store `photoUploads` lists photos still to upload. An uploader, like `DetailsLoader`, sends them one at a time while online and logged in, in one tab at a time, after the `play_photos` record has synced. It waits a minute after a failure.
- **A photo is never removed from the device until the server has it.** After upload the blob is kept as the device's copy; the app asks the browser for persistent storage the first time a photo is added.

**On the server:**
- `PUT /api/photos/:id` with the JPEG as the body. Login required. The `play_photos` record must exist, belong to the user and not be deleted, the body must start with the JPEG signature and be at most 3 MB. Stored in a new R2 bucket `bg-tracker-photos` under `photos/<userId>/<id>.jpg`. Uploading again replaces it. Sets `uploaded = 1` on the record, which syncs to other devices.
- `GET /api/photos/:id`: the image, to its owner only (piece 4 widens this to the play's players), with `Cache-Control: private` and `nosniff`.
- A new rate limit, `PHOTOS_LIMITER`: 60 requests a minute per user.
- The daily cron deletes the R2 images of `play_photos` deleted more than 30 days ago, a few at a time, inside the free-plan limits.

**Showing photos:** a device that has the blob shows it from Dexie. Otherwise, once the record says `uploaded`, it fetches the image with the login token, stores the blob and shows it. Before that the thumbnail says "Uploading from another device". A photo tapped opens full screen.

### 5. Screens on a computer

The same flow, in a centred column like piece 1's pages. The Play tab's Recent plays becomes a table (date, game, players, winners, time). Nothing in this piece needs a separate computer layout beyond that *(proposed)*; stats and history on a computer are piece 7.

### Accessibility

Timer clocks have a label ("Game time, 32 minutes") and are not announced every second. Score fields name the player ("Priya's score"). Result chips and the rating report whether they are pressed. **Save play** and **Finish** are reachable by keyboard, and every step works without the camera.

## Tests

- **Sync:** valid and refused `plays`, `guests`, `ratings` and `play_photos` records: both or neither of game and placeholder, co-op result without co-op, more than 20 players, duplicate player IDs, two `isMe`, another user's record; the cursor reset on upgrade.
- **Device:** the same user and game always give the same rating ID; saving a play and its rating is all or nothing; matching a placeholder moves its plays.
- **Times:** durations from timestamps; durations minus pauses, including one that spans Start game; a pause that stays paused after the app restarts; Start game and Finish while paused; editing a duration removes its pauses; refused pause lists (overlapping, out of order, open on a finished play); editing a duration moves the right timestamp; a clock after the app restarts; the 24-hour cut-off.
- **Result:** highest, lowest, ties, teams with totals, co-op, no scores; the user's change is what is saved.
- **Players:** starting from the last play; adding a new guest; a guest in use can't be removed.
- **Photos:** resize and orientation; metadata dropped; the uploader waits for the record to sync, retries, one tab at a time; never deletes an unsent blob. Server: owner only, size and type checks, a missing record, R2 storage and serving, the cron cleanup.
- **Screens:** the quickest log in three taps; the in-progress bar; finishing on a second device; editing and deleting a play; offline placeholder plays.

## Check first

1. Camera capture and `createImageBitmap(file, { imageOrientation: 'from-image' })` on the owner's phone, installed as a PWA: the photo comes out upright and around 2000 px.
2. That `navigator.storage.persist()` is granted on that phone once the app is installed, and how much space the browser allows.
3. An R2 bucket can be created on the account, and the free tier's limits.

## Left to the builder

- File and service names, the confirmation's look, icons from FontAwesome, and the guest list's place in the account menu.
- Whether the timer screen keeps the phone awake (Screen Wake Lock) while a game runs. Try it at the table first.

## Done when

- On the deployed app, on a phone: log a play with game, players and Save in three taps or fewer.
- Start setup, lock the phone for ten minutes, unlock: the clock is right. Pause the game for five minutes, close the app, reopen and resume: the game time leaves out those five minutes. Close the app, reopen: the play is still running.
- Start a play on the phone, finish it on the computer.
- In airplane mode: log a full play with scores, a rating and two photos; reconnect, and the play and photos appear on the computer.
- A co-op loss, a lowest-score win and a team game each save the result chosen.
- Edit a saved play's times and scores, and delete another.
- All tests pass, and the production build stays within its budget.
