# Piece 5: game night and picker

**Date:** 2026-12-22
**Status:** Approved by the owner on 2026-12-22.
**Builds on:** [Piece 2](2026-12-19-piece-2-collection-design.md), [Piece 3](2026-12-21-piece-3-logging-plays-design.md), [Piece 4](2026-12-22-piece-4-friends-design.md) · **Decisions:** [ADR 0002](../../adr/0002-own-sync-layer.md) · **Feature map:** [2026-12-17-feature-map-design.md](2026-12-17-feature-map-design.md) · **Mockups:** `night-start`, `picker`, `picker-result` and `play-saved` in [docs/mockups/index.html](../../mockups/index.html)

Items marked *(proposed)* are Claude's calls. The owner can change any of them.

## Intent

Settle what to play, faster. The app knows whose house it is, who is there and what is on the shelf, so it can show only the games that fit tonight, or pick one.

## Goals

- **Everyone there can see and use the night on their own phone** (owner, 2026-12-22): change who's there, tick games they brought, use the picker and start a play.
- **A night ends with a button, or by itself 12 hours after the last thing that happened in it** (owner, 2026-12-22).
- **Ratings combine as the average of the people there who rated the game**, shown with the count. Friends can see each other's ratings (owner, 2026-12-22).
- **A game matches when it allows the number of people there, counting expansions that are there tonight**, with a "Best with 5" label (owner, 2026-12-22).
- **People at the same night can see each other's lists and ratings without being friends. Each person is asked first whether to show theirs** (owner, 2026-12-22).
- Filters for player count, time, weight and rating; "Wanted by the group"; "Pick for us".
- Choosing a game starts a play with the night's people already in it.
- A page of games the user and their friends both want to play.
- Starting a night and using the picker work offline, on what was last synced.

## Non-goals

- Planning a night ahead: dates, invitations, who is coming.
- Voting. "Wanted by the group" and "Pick for us" cover it for now.
- Sharing filters or a random pick between phones. One person rolls for the table *(proposed)*.
- Running one play from several phones. A play still belongs to whoever logs it (piece 4).
- Browsing past nights (piece 7). Each play keeps its night, so piece 7 can group them.

## Anti-goals

- A game night becomes a required step. Logging a play without one stays exactly as quick.
- Someone sees the shelf or ratings of a person who is neither their friend nor has agreed to show them at an open night they share, or keeps them after the night ends.
- A play is refused, and so lost, because its night ended or its logger was removed from it.
- Two people changing the night at once undo each other's changes.
- The picker hides a game only because its details are missing, without saying so.

## Constraints

- Sync is last write wins per record, and a push only writes the user's own rows. ADR 0002 says to revisit it if one record is ever edited by several people in real time.
- Phones sync on opening, on returning to the app, after a change, and every 5 minutes. That is too slow for a table where someone just ticked a game.
- People at a night aren't always friends with each other. The starter may be the only one who knows everybody. Today the server sends lists only to friends.
- Ratings are visible only to their owner today, and friends' cursors have already moved past the old ones.
- Workers free plan: 50 D1 queries per request and 100,000 requests a day.

## Approaches

**How several people change one night:**

| Approach | Trade-off |
|---|---|
| **A small record per person and per game brought, sent through the existing outbox (proposed)** | Two people ticking different games change different records, so nothing is overwritten. Works offline and keeps ADR 0002 as it is. Needs a write rule for people at the night. |
| One record holding the whole night | Simplest to store, but two phones changing it lose one of the changes. |
| A Durable Object per night, with live connections | Changes show at once. It is new infrastructure, a second way to sync, and doesn't work offline. |

**How a night reaches the other phones:**

| Approach | Trade-off |
|---|---|
| **One request that returns the user's open nights whole (proposed)** | A night is at most 20 people and a few dozen games, so there is no cursor to keep. A night missing from the answer is removed from the phone, which covers ending, leaving and being removed. |
| The normal pull, with wider visibility | Someone added later would miss older records, and someone removed would keep theirs (`server/CLAUDE.md`). |

## Design

### 1. Records

**`game_nights`**: one per night.

| Field | Notes |
|---|---|
| `id` | Random UUID made on the device |
| `userId` | Who started it; set by the server |
| `hostUserId` | The host's account, or null when the host has none |
| `startedAt`, `endedAt` | ISO timestamps. Once `endedAt` is set, a later push can't clear it |
| `lastActivityAt` | Set by the server on any change to the night, its people, its games or its plays |

**`night_people`**: `{ id, nightId, userId | null, name, sharesLists | null }`, at most 20 per night. A guest is only a name here, because guest records belong to one user. `sharesLists` is the person's own answer to the question in section 2, and null until they answer. The server takes it only from that person and keeps the stored answer when anyone else writes the record. Being removed and added again clears it.

**`night_games`**: the games people brought, `{ id, nightId, bggId, name, kind, ownerId }`, at most 100 per night.

The IDs of people and games are worked out from the night and the account, name or game. Two phones adding the same one make one record.

**`plays`** gets an optional `nightId`. A missing one counts as null, so older app versions keep working. The server never refuses a play because of it.

### 2. Who can do what

- **At the night** means having a `night_people` record that isn't deleted. The starter gets one when the night starts.
- Anyone at the night can change its host, people and games, start plays, and end it *(proposed)*. Ending asks first.
- Someone can add only **their own friends**, or a guest by name. The server checks this.
- Being added needs no approval, as with guest links in piece 4. **Leave game night** removes oneself *(proposed)*.
- The server checks the right to write inside the same database write, so someone removed a moment ago can't change the night. Their phone says the change was refused, and drops the night.

**People who aren't friends with each other.** Someone at a night with an account that isn't their friend is asked, on their own phone:

> **Show your games to everyone here?**
> Priya and Jordan aren't your friends. They would see your lists and ratings until this game night ends.
> **Show my games** · **Not now**

- The question opens on the night's screen or the picker, once per night *(proposed)*. Until they answer, nothing is shown to people who aren't friends. Friends see what they always see.
- Each person decides only about their own lists. Showing yours doesn't depend on the others showing theirs *(proposed)*.
- If someone else who isn't a friend joins later, a "yes" covers them too, and the night's screen names them *(proposed)*. The answer can be changed there at any time, under **Your games are shown to everyone here**.
- "Yes" shows what friends see: Owned, Wishlist, Want to Play and ratings. `POST /api/friends/collections` answers for friends **and for accounts at an open night with the user whose `sharesLists` is true**. It already keeps a cursor per person, so someone new starts from 0.
- When the night ends, either person leaves it, or the answer changes to no, the server stops answering for them and the phone deletes their lists, ratings and cursor, unless they are friends. An offline phone does this by itself once it counts the night as over.
- For someone who hasn't said yes, the night's screen says "Priya's games and ratings aren't counted here", with **Add friend**. If that person is the host, the pool on this phone is only the games brought, and the screen says why.
- A game someone ticks as brought is always visible to everyone at the night, whatever they answered.
- Tapping a person on the night's screen opens the lists this phone may see, read-only.
- People who aren't friends don't appear on the Friends tab, the game page or Want to Play together *(proposed)*.

### 3. Keeping phones up to date

- Changes go through `SyncStore` and the outbox like everything else.
- `GET /api/nights` returns each open night the user is at, whole: its record, people, games brought and plays. The sync engine calls it after each pull and before reading people's lists, and leaves records with unsent changes alone. When someone new appears at the night or starts showing their lists, the phone reads those lists at once. A failure there doesn't fail the sync.
- While a night's screen or the picker is open and visible, the phone also calls it **every 15 seconds** *(proposed)*. Five phones for four hours is about 4,800 requests, well inside the free plan.
- The plays in the answer hold only the game, who logged it and whether it is finished. Everyone at the night sees "Priya is playing Heat", so nobody logs it twice, but scores still go only to the people in the play *(proposed)*.

**Ending:**
- **End game night** sets `endedAt`.
- A night counts as over 12 hours after `lastActivityAt`. The server and the phone both work this out when reading, so no scheduled job is needed.
- Before a push changes a night that is already over, the server sets its `endedAt`. A phone that was offline until the next day therefore can't bring it back. Its plays are saved as normal.

### 4. Tonight's games

The pool is:
- the host's Owned list, or the **starter's** when the host has no account;
- plus the games in `night_games`.

**Games brought** are ticked from the shelves of the people there. Ticking a base game also ticks that person's expansions for it, and each can be unticked *(proposed)*. Placeholder games aren't in the pool.

An expansion is shown under its base game when both are there tonight, whoever owns them. This reuses the rules in `collection-rows.ts`.

### 5. The picker

Pure functions in `nights/picker.ts` take the pool, people and filters and return the list, so the rules are tested without screens.

| Filter | Choices | Rule |
|---|---|---|
| **Players** | Starts at the number of people there; − and + change it | The base game or one of its expansions there tonight allows that many. A game that fits only through an expansion says "with Seafarers" |
| **Time** | 30, 45, 60, 90 min, Any | The average game time of the timed plays on this phone, own and shared, otherwise BoardGameGeek's time. Shown as "our avg 48 min" or "60 min" |
| **Weight** | Light, Medium, Heavy; several at once | Under 2, 2 to 3, over 3 *(proposed)* |
| **Rating** | Any, 7+, Not played yet | 7+ uses the average of the people there. Not played yet means this phone has no play of it |
| **Wanted by the group** | On or off | At least one person there has it on Want to Play |

- All filters start at Any except Players. They are kept on the phone for the night.
- **Missing details:** a game without the number a filter needs goes in a **Can't tell** group at the end, with what is missing. It is never picked at random *(proposed)*.
- **Order:** most wanted first, then highest rating, then name *(proposed)*.
- **Wanted by the group** is a row of cards at the top, "Root · 3 of 5 want to play", for games in the pool that match the filters.
- **Pick for us** picks at random from the matching list and opens a sheet with **Re-roll** and **Play this**. Every game has the same chance. A re-roll never repeats the game just shown unless it is the only one.
- Games already played tonight are marked, and stay in the list.
- With no matches, the screen says which filter removes the most games and offers to clear it *(proposed)*.

### 6. Starting a play from the night

- Choosing a game starts a play with the night's people, instead of those of the last play, and sets `nightId`. People can be removed as now.
- A guest becomes the logger's own guest of that name, found or made with `GuestsService.add`.
- Someone who isn't a friend of the logger is still added with their account. The play is saved, and reaches them if the two become friends (piece 4).
- **Log a play** on the Play tab ignores the night unless the user starts from the night's screens *(proposed)*.
- **Play saved** shows **Pick the next game** and **End game night** when the play belongs to an open night.

### 7. Friends' ratings

- `POST /api/friends/collections` also returns each friend's changed ratings, merged with their list changes in sequence order, so the cursor per friend stays correct.
- The device keeps them in `friend_ratings`. They go when the friendship ends, like the lists, or when the night ends for people who aren't friends (section 2).
- The game page shows them under the user's own: "Sam 8 · Priya 7" *(proposed)*.
- **This makes ratings people have already given visible to their friends, and, if they agree, to others at a night with them while it is open.** There is no setting to hide them from friends, as with collections (decision 5).

### 8. Screens

- **Play tab:** **Start game night** above **Log a play**. During a night, a card replaces it: "Game night at Sam's · 4 people", which opens the night.
- **Start a game night** (`/night/new`): host and who's there, on one screen. People start as those of the last play. The night is created on **Start**.
- **The night** (`/night/:id`): host, people, games brought, "36 games tonight", what is being played and has been played, and **Find a game**. Leave and End are at the bottom.
- **The picker** (`/night/:id/pick`): filters above the list on a phone and in a left column on a computer. **Pick for us** stays at the bottom of the screen.
- **Want to Play together** (`/friends/want-to-play`), linked from the Friends tab: games the user and at least one friend want to play, with who wants each and who owns it, most wanted first.
- Someone already at a night who starts another is asked first *(proposed)*.

### 9. Database versions

- Migration `0007_game_nights.sql`: the three tables, and `night_id` on `plays`. It only adds.
- `AppDb` version 5: stores for the three tables and `friend_ratings`. Its upgrade deletes `cursor`, for `nightId` on plays, and `friendCursors`, so older ratings arrive.
- The three night tables can be pushed, but aren't part of the normal pull.

## Tests

- **Rights:** a stranger can't read or change a night; adding someone who isn't a friend is refused; someone who left or was removed loses it on their phone; a record can't be moved to another night.
- **People who aren't friends:** nothing is shown before an answer or after "Not now"; after a yes from one, only that person's lists and ratings are shown; they are gone from the server's answer and the phone after the night ends, after 12 hours, after either leaves, and after the answer changes to no; nobody can answer for someone else, and adding a person again by another phone keeps their answer; the question doesn't open when everyone there is a friend; becoming friends during the night keeps them; they don't show on friends-only screens.
- **Several people:** two phones tick different games and both stay; both tick the same game and there is one; a host change from an offline phone doesn't reopen an ended night.
- **Ending:** by hand; after 12 hours; a play counts as activity; a late push doesn't bring a night back, and its play is saved.
- **Offline:** start a night, add people and start a play, then sync everything in one push.
- **Pool:** a host with and without an account; the same game brought and on the host's shelf; an expansion whose base game someone else brought.
- **Picker:** each filter at its limits; fitting only through an expansion; missing details; averages with one, several and no ratings; the rating of someone there who isn't a friend is counted only if they show it, and that of a friend who isn't there is not; an even random pick that doesn't repeat.
- **Plays:** the night's people are added; a guest is reused by name; an older app version's push without `nightId`.
- **Ratings:** old ratings arrive after the upgrade; more than 500 changes across lists and ratings; ending a friendship removes them.
- **Screens:** start a night, tick a game, filter, re-roll, play, pick the next game and end the night.

## Order of work

1. Friends' ratings, and the Want to Play together page.
2. Game nights: records, rights, reading them, the question about showing lists to people who aren't friends, and the start and night screens.
3. Tonight's games and the picker.
4. Starting plays from a night, and ending it.

Each step works on its own and can be deployed.

## Done when

- On the deployed app, one person starts a night, and a friend sees it on their phone and ticks a game they brought. It shows on the first phone within 20 seconds.
- Two people there who aren't friends are each asked, see each other's games after both say yes, and no longer do once the night ends.
- The picker works in airplane mode, and shows only games that fit the people there.
- Choosing a game starts a play with everyone in it, and the finished play reaches the friends who played.
- A night left open is gone the next day.
- All tests pass.
