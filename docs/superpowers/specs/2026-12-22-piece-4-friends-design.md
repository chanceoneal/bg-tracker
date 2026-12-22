# Piece 4: friends and sharing

**Date:** 2026-12-22
**Status:** Approved by the owner on 2026-12-22.
**Builds on:** [Piece 2](2026-12-19-piece-2-collection-design.md), [Piece 3](2026-12-21-piece-3-logging-plays-design.md) · **Decisions:** [ADR 0002](../../adr/0002-own-sync-layer.md) · **Feature map:** [2026-12-17-feature-map-design.md](2026-12-17-feature-map-design.md) · **Mockup:** the `friends` outline in [docs/mockups/index.html](../../mockups/index.html)

Items marked *(proposed)* are Claude's calls. The owner can change any of them.

## Intent

A play logged by one person reaches everyone who was at the table and has an account. Friends can also see each other's collections, which the picker (piece 5) needs.

## Goals

- Become friends by **exact username or by invite link** (owner, 2026-12-22).
- A finished play appears in the history of every player in it who is a friend of the logger.
- **Only the logger can edit or delete a shared play** (owner, 2026-12-22).
- **The logger links a guest to a friend, and it takes effect at once** (owner, 2026-12-22). A wrong link can be undone.
- **A player can hide a shared play from their own history**, and undo it (owner, 2026-12-22).
- Friends can see each other's Owned, Wishlist and Want to Play, also offline.
- Two people logging the same play are offered a merge.

## Non-goals

- Push or email notifications. Requests show in the app *(proposed)*.
- Blocking people, or hiding a collection from a friend (decision 5).
- Password reset, which needs email sending *(proposed)*. Registration already exists.
- The Want to Play overlaps page and everyone's ratings (piece 5), head-to-head and full history (piece 7).

## Anti-goals

- A play logged offline is refused, and so lost, because a friendship ended in the meantime.
- Someone sees a play they weren't in, or a collection of someone who isn't a friend.
- Something no longer shared stays on the other person's device after it syncs.
- Merging duplicates deletes both copies, or loses scores or photos without saying so.

## Constraints

- A device's cursor covers all tables. Widening `visibility` on an existing table sends nothing for older records and removes nothing when access ends (`server/CLAUDE.md`).
- Pull pages are cut by `updated_seq`, so two records for one user with the same sequence number can be split across pages and the second one lost. A statement that shares many plays at once must give each its own number.
- Workers free plan: 50 D1 queries per invocation (a `db.batch` counts as one).
- `isMe` in a play means the logger, so another person's play can't be read as if it were one's own.

## Approaches

**How shared plays reach a device:**

| Approach | Trade-off |
|---|---|
| **A `play_viewers` row per play and person, pulled as a separate read-only table (proposed)** | Gaining access writes a row and losing it marks the row removed, each with a new sequence number, so the existing cursor handles both. Existing screens keep reading only the user's own plays. Each push of a play also writes one row per viewer. |
| Widen `visibility` on `plays` | Less code on the server, but needs cursor resets whenever access changes and a separate way to remove plays, and every screen that reads plays must learn whose they are. |

**How friends' collections reach a device:**

| Approach | Trade-off |
|---|---|
| **One request for all friends, with a cursor per friend (proposed)** | Access is all or nothing per friend, so a new friend starts from 0 and a removed one is deleted locally. No extra rows. One more request per sync. |
| A viewer row per entry and friend | One mechanism for everything, but importing 500 games with 5 friends writes 2,500 more rows. |

## Design

### 1. Friends

**`friend_links`**: two rows per friendship, one for each person, so each pulls their own.

| Column | Notes |
|---|---|
| `id` | Random UUID |
| `user_id`, `friend_id` | Unique together |
| `friend_name` | The friend's username |
| `status` | `incoming`, `outgoing` or `friends` |
| sync columns | As on every synced table |

It is pulled like any synced table, but devices can't push to it. Changes go through the API and need a connection:

- `POST /api/friends/requests` `{ username }`. Spaces around the name are trimmed. An unknown name answers "No one has that username". If the other person has already asked, both become friends at once.
- `POST /api/friends/requests/:id/accept`, and `/decline`. Declining, or cancelling one's own request, removes both rows; the other person isn't told *(proposed)*.
- `DELETE /api/friends/:id` removes the friendship for both. **Plays already shared stay in both histories; collections disappear, and new plays aren't shared** *(proposed)*.
- `FRIENDS_LIMITER`: 20 requests a minute per user.

**Invite links:** `/invite/<token>`, with a random 128-bit token in an `invites` table.
- Each user has one active link. It works for anyone who has it, for **7 days**, so one link can go to a group chat *(proposed)*. **Make a new link** ends the old one.
- Opening it shows "Be friends with Chance?" and a button; nothing happens on opening alone. Someone without a login goes to log in or register first and then returns to it.
- `GET /api/invites/:token` needs no login, shows only the username, and is limited per IP address. `POST /api/invites/:token/accept` makes both friends at once, without a request.

### 2. Sharing plays

**Players** get an optional `userId`: `{ id, userId | null, guestId | null, isMe, name, … }`. A player has at most one of `isMe`, `userId` and `guestId`. A missing `userId` counts as null, so older app versions keep working.

**Who sees a play.** After a play is pushed, the server works out its viewers in the same batch:
- Only `finished`, undeleted plays are shared *(proposed)*. A running play stays with its logger.
- Each player's account is their `userId`, or the `linked_user_id` of their guest.
- That account becomes a viewer if it is a friend of the logger **now**, or was already a viewer of this play.
- Anyone else is left out **without refusing the play**, so an offline play is never lost. When two people become friends, plays that already name one of them are shared then.

**`play_viewers`**: `(play_id, user_id)` as key, `player_id`, `updated_seq`, `removed`, indexed on `(user_id, updated_seq)`. Any change to the play or its photos gives its viewers' rows a new sequence number.

**What a viewer receives:** a read-only `shared_plays` record with the play's game, date, times, scores, result and players, plus `loggedBy`, which player they are, and the photo list. Not included: the logger's **notes**, which were written before sharing existed *(proposed)*, their rating, guest IDs, and placeholder IDs. A placeholder game shows its name without a link.

**Photos:** `GET /api/photos/:id` also answers viewers of its play. A device deletes its copies when the play is no longer shared with it.

**On the device:** new `AppDb` version 4 with `friend_links`, `shared_plays`, `friend_entries` and `play_marks` (below). Its upgrade deletes the cursor.

### 3. Linking a guest

On the Guests page, **This is a friend…** lists the user's friends. Choosing one says how many plays will be added to their history, then sets the guest's `linkedUserId`.
- The server refuses a link to someone who isn't a friend. It then adds that friend as a viewer of every finished play with that guest, each with its own sequence number.
- The plays themselves aren't rewritten. They keep the name the guest had.
- **Undo link** sets it back to null and removes those plays from the friend's history. This matters because the friend doesn't approve a link.
- Several guests can be linked to one friend ("Sam" and "Sammy"). A linked guest is no longer offered as a player; the friend is.
- If the friend is already in one of those plays as themselves, that player is the one that counts.

### 4. Hiding, and duplicate plays

**`play_marks`**: a normal synced table, only its owner's: `{ id, kind: hidden | not_duplicate, playId, otherPlayId | null }`. The ID is worked out from the user, kind and plays, so two devices make one record.

**Hiding:** **Remove from my history** on a shared play adds a `hidden` mark, so it works offline. The play is left out of every list and later stats. **Hidden plays**, at the bottom of the Friends tab, puts it back.

**Likely duplicates** are found on the device, among the plays it has. Two finished plays match when all of these hold *(proposed)*:
- different loggers, and the same BoardGameGeek game;
- the same date, or created within 6 hours of each other (a night that passes midnight);
- the same number of players, and the same people wherever both name an account;
- if both have game times, those times overlap. Two rounds of a game in one evening are not duplicates.

The Play tab then shows **"You and Alex both logged Wingspan"**, which opens both side by side:
- **Keep Alex's** deletes the user's own play. The screen first says what only their copy has: scores, times, notes or photos.
- **Keep mine** hides Alex's copy from the user. Alex gets the same offer on their side.
- **They're different plays** adds a `not_duplicate` mark and stops asking.
- Someone who logged neither copy is asked which to keep, and the other is hidden for them.

**Keep Alex's** goes through `POST /api/plays/:id/replace-with/:otherId`, and needs a connection. The delete only happens if the other play still exists and is still shared with the user, checked in the same database write. If both people choose the other's copy at the same moment, the second is told that theirs is now the only one.

### 5. Friends' collections

`POST /api/friends/collections` `{ cursors: { <friendId>: seq } }` returns each friend's changed collection entries, at most 500 at a time, and a new cursor for each. It answers only for current friends. The sync engine calls it after each pull, and deletes the entries and cursor of anyone no longer in `friend_links`. A failure there doesn't undo or block the main sync.

### 6. Screens

- **Friends tab** (`/friends`), fourth, after Play, with a count when requests are waiting. Top to bottom: requests to answer, friends, sent requests, **Add a friend** (username, or **Share invite link** using the phone's share sheet, with copying as the fallback), hidden plays.
- **A friend** (`/friends/:id`): their three lists as on the Collection tab, read-only; plays together; **Remove friend**, which asks first.
- **Choosing players:** friends and guests in one list, most recently played with first. Typing a name offers matching friends before adding a guest.
- **Play tab:** Recent plays and Played recently include shared plays, marked "Logged by Alex".
- **A shared play** (`/plays/:id`): the play page without editing, with "Logged by Alex" and **Remove from my history**. The user can still set their own rating of the game.
- **Offline:** everything can be viewed. Adding, accepting and removing friends, and **Keep Alex's**, say they need a connection.
- The computer layout is the same, in a centred column *(proposed)*.

## Tests

- **Friends:** request, accept, decline, cancel, remove; two people asking each other; asking oneself; an unknown name; answering someone else's request; devices can't push `friend_links`.
- **Invites:** expired, replaced and unknown tokens; one's own link; already friends; returning after registering; opening alone changes nothing.
- **Sharing:** only finished plays; a non-friend named in a play sees nothing and the play is still saved; becoming friends later shares it; a removed player, a deleted play and a reopened play leave the viewer's device; notes and guest IDs never reach a viewer; an old app version's push without `userId`.
- **Paging:** linking a guest with more than 500 plays delivers every one.
- **Linking:** a non-friend is refused; undo; guest and friend in the same play; a play and its guest link pushed together.
- **Photos:** a viewer can load one, a stranger gets 404, and a former viewer gets 404.
- **Duplicates:** each rule, two rounds in one evening, a night past midnight, and both people choosing the other's copy at once.
- **Collections:** a new friend gets everything; a removed friend's entries go; refused for non-friends.
- **Screens:** adding a friend, playing with one, seeing a shared play, hiding and restoring it.

## Order of work

1. Friends, requests and invite links, with the Friends tab.
2. Friends as players, shared plays and their photos.
3. Guest linking and hiding.
4. Friends' collections.
5. Duplicates.

Each step works on its own and can be deployed.

## Done when

- On the deployed app, two accounts become friends by username, and a third joins by invite link after registering.
- A play logged on one phone in airplane mode shows in the other player's history after it reconnects, photo included.
- Linking a guest brings their old plays to the friend, and undoing it takes them away.
- A friend's collection opens in airplane mode, and is gone after removing them.
- The same game logged on two phones is offered as a duplicate, and one copy is left after merging.
- All tests pass.
