# Piece 2: collection

**Date:** 2026-12-19
**Status:** Approved by the owner on 2026-12-19.
**Builds on:** [Piece 1](2026-12-17-piece-1-games-and-offline-design.md) · **Decisions:** [ADR 0002](../../adr/0002-own-sync-layer.md) · **Feature map:** [2026-12-17-feature-map-design.md](2026-12-17-feature-map-design.md)

Items marked *(proposed)* are Claude's calls. The owner can change any of them.

## Intent

Let the owner keep track of which games they own, want to buy and want to play. The lists also feed piece 5's game-night picker, so Owned has to match the real shelf. Most of the managing happens on a computer; the phone is mainly for looking things up and quick changes.

BgTracker is where the lists are kept up to date. BoardGameGeek (BGG) only fills them.

## Goals

- Three lists: **Owned**, **Wishlist** (to buy) and **Want to Play** (owned or not). A game can be on more than one.
- Import a BGG collection by username, after reviewing what will be added. It can be run again, and only adds what is missing.
- Change any game's lists in one click on a computer, and from the game's page on any device.
- Viewing, adding and removing work offline for games stored on the device.
- Owned expansions are recorded and shown with their base game.

## Non-goals

- Seeing friends' lists. Friends arrive in piece 4, which also widens who can see these records.
- Sending changes back to BGG, or keeping the two matched automatically.
- Other BGG statuses, ratings, comments, number of copies, or wishlist priorities shown in the app.
- Filtering by player count, time or weight. That is the picker, piece 5.
- Placeholder games on lists. They must be matched to the real game first *(proposed)*.

## Anti-goals

- An import removes a game, or brings back one the user removed without them choosing it.
- A change made on one device wipes out a change to another list of the same game made on another device.
- An import that stops halfway leaves the user unsure what was added.

## Constraints

- BGG's API needs the server's token, so the device never calls it directly.
- BGG prepares collections in the background. It answers 202 until the result is ready, and the caller asks again.
- BGG wrongly labels expansions as base games in a plain collection request. Its documented workaround is two requests: one excluding expansions, one asking only for them.
- Game details come 20 at a time.
- Workers free plan: 50 outbound requests and 50 D1 queries per invocation, and little CPU time.

## Approaches

**How the import runs:**

| Approach | Trade-off |
|---|---|
| **Review, then the device adds the games (chosen by the owner)** | Nothing is added without a yes, and the additions use the existing sync, so a lost connection loses nothing. Pictures and details fill in only while the app is open. |
| The server imports in the background | The app can be closed, but there is no review, and it needs a job, progress tracking and a second way to write synced records. |
| Upload a file exported from BGG | Doesn't wait on BGG, but adds export and upload steps every time, which are awkward on a phone. |

**Where the lists are kept up to date:** in BgTracker, with imports only adding (chosen by the owner). The alternative, importing to match BGG exactly, could overwrite changes made in BgTracker.

**Layout on a computer:** a table with a checkbox per list (chosen by the owner). The alternative was a picture grid showing one list at a time, which is nicer to browse but slower for changing lists.

**How lists are stored** *(proposed)*: one record per game *per list*. One record per game with three yes/no fields would be fewer records, but the last write wins per record, so two devices changing different lists of the same game would lose one change.

## Design

### 1. Records

New synced table `collection_entries`. A record means "this game is on this list". Taking a game off a list deletes the record.

| Field | Column | Notes |
|---|---|---|
| `id` | `id` | See below |
| `bggId` | `bgg_id` | Whole number, 1 or more |
| `list` | `list` | `owned`, `wishlist` or `want_to_play` |
| `name` | `name` | 1–300 characters, copied from BGG |
| `kind` | `kind` | `base` or `expansion` |

It also has the standard sync columns and an index on `(user_id, updated_seq)`. `name` and `kind` are copied so that a device which has not loaded the game's details yet can still show the row, and a refused change can be named. The screens use the stored game's own name and kind once there is one.

- **Record ID:** a version 5 UUID made from the user's ID, the BGG ID and the list, using one fixed namespace. Two devices adding the same game to the same list while offline make the same record, not a duplicate, and adding a removed game again restores its record.
- **Server:** users may write and see only their own records, as with `placeholder_games`. There is no unique constraint on user, game and list: breaking one would fail the whole sync batch instead of refusing one change.
- **Device:** a new database version adds the store, indexed by `id`, `bggId` and `list`. Its upgrade deletes the sync cursor, as `src/CLAUDE.md` requires for a new table.
- **Several changes at once:** `SyncStore` gets a method that saves a list of adds and removes, with their outbox entries, in one transaction. The import and the Wishlist rule below use it.

**Wishlist rule** *(proposed)*: adding a game to Owned takes it off Wishlist in the same transaction. Want to Play is untouched. Removing it from Owned does not put it back on Wishlist. A game can still be added to Wishlist while it is owned, for example to buy a second copy.

### 2. Reading a BGG collection

`POST /api/collection/import-preview` with `{ "username": "…" }`. Login required. The username is trimmed and 1–50 characters.

| Answer | When |
|---|---|
| 200 `{ games: { bggId, name, kind, lists }[], removed: { bggId, list }[] }` | Both BGG requests returned a result |
| 202 `{ "status": "preparing" }` | Either BGG request is still being prepared |
| 404 `No BoardGameGeek user is named "…"` | BGG says the username is invalid |
| 503 | BGG is busy, as elsewhere |

- The server makes the two requests from Constraints, one after the other, and answers at once. It does not wait for BGG; the device asks again. The current BGG client treats 202 as "busy", so this call needs its own handling.
- It asks for the whole collection without status filters and reads each item's status, so it does not depend on how BGG combines filters.
- **Mapping:** own → Owned. Wishlist or want to buy → Wishlist, except wishlist priority 5 ("Don't buy this"). Want to play → Want to Play. Games with none of these are left out. Several copies of one game become one entry with their lists combined.
- A game that comes back as Owned is not also returned for Wishlist.
- `removed` lists the user's own deleted `collection_entries`, read from D1. Devices don't keep deleted records, so only the server knows.
- A new rate limit, `COLLECTION_LIMITER`: 30 requests a minute per user.

### 3. The import screen (`/collection/import`)

Opened by **Import** on the Collection tab. It needs a connection; offline it says so.

1. **Username.** Type it and press **Find games**. The device remembers the last one used.
2. **Finding.** The device syncs first, so its lists are current, then asks for the preview every 5 seconds for up to 2 minutes: "BoardGameGeek is preparing your collection…", with Cancel. After that: "BoardGameGeek is taking longer than usual. Try again in a few minutes."
3. **Review.** A summary such as "42 games to add · 120 already in your lists", then:
   - **New:** games with the lists they would be added to, all ticked.
   - **Removed before:** games the user once took off that list, all unticked. If only some of a game's lists were removed before, the game appears in both sections, each with its own lists.
   - Select all and select none for each section. The button counts the ticked games: **Add 41 games**.
4. **Adding.** Every ticked entry is saved on the device in one transaction, so it all happens or none of it does. The user returns to the Collection tab and the sync sends the changes.

What is already in the lists is worked out on the device. Removals still waiting in its outbox count as "Removed before". A game already in Owned is not offered for Wishlist.

If there is nothing to add: "Your lists already have everything from BoardGameGeek." An empty collection and an unknown username each get their own message. Leaving before step 4 changes nothing.

### 4. Loading game details

Imported games, and games that arrive by syncing from another device, may have no details on this device.

- **Server:** `POST /api/games/load` with `{ "ids": […] }`, 1–20 IDs, login required, returns `{ games: Game[] }`. Games missing from D1 or older than 30 days are fetched in one BGG request and stored; the rest come from D1. IDs BGG doesn't know are left out. It shares the 30-a-minute games rate limit.
- **Device:** while the app is open, online and logged in, it finds games on any list that have no stored copy, or one older than 30 days, and loads them 20 at a time, one request after another, in one tab at a time. After a failure or a rate limit it waits a minute and continues. An ID the server leaves out is not asked for again until the app restarts.
- The Collection tab shows "Loading details · 40 of 120" while missing copies load. Until a game is loaded, its row shows its name, a dice icon and dashes.

Pictures are kept for offline use once they have been shown, as today.

### 5. The Collection tab (`/collection`)

A new tab after Games in the bottom bar and side menu. Mockups: [computer](../../mockups/piece-2-computer.png) (layout **B** was chosen; A is the rejected grid) and [phone](../../mockups/piece-2-phone.png).

**Computer (760px and wider):**
- Tabs with counts: **All**, Owned, Wishlist, Want to Play. All is the default.
- A table: game (picture, name, "+2 expansions"), players, minutes, weight, and a checkbox for each list. The game's name links to its page.
- Clicking a column heading for game, players, minutes or weight sorts by it; clicking again reverses it. The default is name. Games with no value come last.

**Phone:**
- Tabs for Owned (the default), Wishlist and Want to Play.
- Compact rows with picture, name, players, minutes and expansions, sorted by name. Tapping a row opens the game's page, where its lists are changed.

**Both:**
- A box that filters by name, and the Import button. The chosen list is part of the address, so Back returns to it.
- Changes show at once, offline too.
- When a change takes a row out of the list on screen, a message offers **Undo**: "Removed Cascadia from Owned." *(proposed)* Undo restores the lists that change altered.
- Empty Owned or All: a short explanation with Import and Search games buttons. Other empty lists get one line.

**Expansions:**
- An expansion on Owned whose base game is also on Owned has no row of its own. Its base game's row counts it. With several owned base games, each one counts it.
- It gets its own row, marked "Expansion", when its base game isn't owned or isn't known yet, and always on Wishlist and Want to Play *(proposed)*. In All, it has its own row if it is on either of those lists.
- Tab counts are the number of rows.
- Players shows the range including owned expansions: the lowest minimum to the highest maximum of the base game and those expansions. Minutes and weight are the base game's own. Combining play times is left to piece 5.

### 6. The game page

- Under the name, three buttons: **Owned**, **Wishlist** and **Want to Play**. Each shows whether the game is on that list and switches it. Expansion pages have them too.
- Each game under **Expansions** has an Owned button next to its link. Owned expansions come first.
- Players shows BGG's own range, with a second line such as "1–6 with yours" when owned expansions change it.
- Adding from the Expansions list works before that expansion's details are on the device, because its ID, name and kind are known.

Placeholder pages don't change.

### Accessibility

Checkboxes and buttons name both the game and the list, such as "Root: Owned". List buttons report whether they are pressed. Undo and import progress are announced to screen readers, and Undo can be reached by keyboard.

## Tests

- **Reading BGG:** saved responses for base games, expansions, several statuses, several copies, priority 5, an empty collection, an unknown user and a 202.
- **Preview API:** the mapping; preparing when either request is; only this user's removed entries; the rate limit; login required.
- **Load API:** serves from D1, fetches missing and old games in one request, leaves out unknown IDs, refuses more than 20.
- **Sync:** valid and refused `collection_entries`; another user's record refused; restoring a deleted record; the cursor reset when the device database upgrades.
- **Device:** the same game, list and user always give the same ID, and any difference gives another; the Wishlist rule is all or nothing; an import is saved all or nothing.
- **Import screen:** new, already there and removed before, including a game in both sections and a removal still in the outbox; waiting, giving up, cancelling, an unknown user, offline.
- **Loading details:** batches, one tab at a time, waiting after a failure, not repeating unknown IDs.
- **Screens:** tabs and counts, sorting with missing values, the name filter, expansion rows and combined players, Undo, the game page buttons.

## Check first

BGG's documentation could not be read directly while writing this; what is above comes from search results and general knowledge of the API. Before building on it, fetch a real collection with the server's token, save it as test data with personal details removed, and confirm:

1. The two-request workaround, and that each item carries all its statuses when no status filter is sent.
2. Whether the shorter response (`brief=1`) still includes names and statuses. Use it if so.
3. The wishlist priority values, and what BGG answers for an unknown username.
4. That reading the largest collection in the group fits the Worker's CPU limit once deployed. If it doesn't, the server passes BGG's response through and the device reads it; the review screen stays the same.

### Confirmed on 2026-12-20

Fetched with `server/scripts/fetch-collection.mjs` from a real collection of about 100 base games and a few expansions. The answers were kept outside the repo.

1. **The two requests separate expansions.** With `excludesubtype=boardgameexpansion` every item had `subtype="boardgame"`; with `subtype=boardgameexpansion` every item had `subtype="boardgameexpansion"`, and none was in both. The mislabelling the workaround avoids wasn't seen, because no plain request was made.
2. **Every item has one `<status>`** with `own`, `prevowned`, `fortrade`, `want`, `wanttoplay`, `wanttobuy`, `wishlist` and `preordered`, each `"0"` or `"1"`, when no status filter is sent. One item had all of them `"0"`; the mapping leaves it out.
3. **`brief=1` keeps `<name>` and `<status>`** and drops pictures, year and plays, so the answer is less than half the size. The preview uses it.
4. **Item shape:** `<item objecttype="thing" objectid="…" subtype="…" collid="…">`, with the name as the text of `<name sortindex="…">`, not a `value` attribute. Each copy is its own item with its own `collid`.
5. **Wishlist priority** is the `wishlistpriority` attribute on `<status>`, present only when `wishlist="1"`. Values 1 and 3 were seen. 5 wasn't, so its meaning ("Don't buy this") comes from BGG's site, where 1 to 5 run from "Must have" to "Don't buy this".
6. **Unknown username:** status 200 with `<errors><error><message>Invalid username specified</message></error></errors>`, which has no `<items>` root.
7. **No 202 was seen.** This collection was already prepared. The 202 handling stays as specified.

## Left to the builder

- File and service names, the Undo message's look and timing, and icons from FontAwesome.
- Whether a table of several hundred rows needs its rendering limited. Measure first.

## Done when

- On the deployed app, on a computer: import the owner's real BGG collection, and Owned matches it, with expansions under their base games.
- Remove a game, import again, and it appears unticked under "Removed before".
- On a phone in airplane mode: the lists open, and a game added to Want to Play shows up on the computer after reconnecting.
- Changing two different lists of one game on two offline devices keeps both changes.
- All tests pass, and the production build stays within its budget.
