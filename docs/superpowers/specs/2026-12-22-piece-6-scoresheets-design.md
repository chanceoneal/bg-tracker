# Piece 6: custom scoresheets

**Date:** 2026-12-22
**Status:** Approved by the owner on 2026-12-22.
**Builds on:** [Piece 3](2026-12-21-piece-3-logging-plays-design.md), [Piece 4](2026-12-22-piece-4-friends-design.md) · **Decisions:** [ADR 0002](../../adr/0002-own-sync-layer.md) · **Feature map:** [2026-12-17-feature-map-design.md](2026-12-17-feature-map-design.md) · **Mockup:** `scoresheet` (an outline) in [docs/mockups/index.html](../../mockups/index.html)

Items marked *(proposed)* are Claude's calls. The owner can change any of them.

## Intent

Scoring that matches each game. Someone sets up a game's rows once, and from then on the app does the adding up.

## Goals

- **A scoresheet is saved to a game** and used every time that game is played (owner, 2026-12-22).
- **Rows can be numbers, points per item, set choices or tie-breakers, and can repeat each round** (owner, 2026-12-22).
- **Friends can copy each other's scoresheets.** A copy is their own, so nobody's edits change someone else's sheet (owner, 2026-12-22).
- **Changing a scoresheet leaves plays already scored as they were** (owner, 2026-12-22).
- **One sheet per game, with optional rows** switched on or off for each play, for expansions (owner, 2026-12-22).
- Scores can be entered during the game or after it.
- Making and filling in sheets works offline.
- **The sheet sets how many rounds a play starts with** (owner, 2026-12-30).
- **A row can need another row to score**, such as Niles that only count with a Flood in Ra (owner, 2026-12-30).

## Non-goals

- Ready-made sheets, or one shared by the whole app.
- Formulas beyond adding up, such as "most cards gets 5", or points worked out from another row's amount. The player works these out and types the number.
- Several players filling in one play from their own phones. A play still belongs to whoever logs it (piece 4).
- Stats per row (piece 7). Each play keeps its rows and values, so piece 7 can use them.
- Filling in a sheet from a photo (piece 8).

## Anti-goals

- Scoring needs a sheet. A game without one, and anyone who just wants totals, scores exactly as today.
- A sheet or its values are lost because a phone still runs an older app version.
- Changing a sheet changes the total or winner of a finished play.
- The server refuses a play, and so loses it, because its sheet doesn't add up.
- The app adds up wrongly without the user being able to see how.

## Constraints

- Sync is last write wins per record. A push replaces the whole record, and **a field missing from it becomes null**. An older app version doesn't send new fields.
- Results, rankings, team totals, sharing and duplicates all read `player.score`.
- Friends' lists are read with a cursor per person, and that request also answers for people at an open night who aren't friends.
- The number pad on an iPhone has no minus key.
- A phone at the table is about 375 px wide, and a play can have 20 players.

## Approaches

**Where a play's rows and values live:**

| Approach | Trade-off |
|---|---|
| **One `sheet` field on the play, with a copy of the rows and all values (proposed)** | A play is saved and shared in one piece, and editing the sheet can't touch it. The rows are stored again in every play, about 1 to 2 KB each. |
| Values inside each player | Matches where `score` is, but an older app version sending the players would drop the values. |
| Only values on the play, with the rows read from the game's sheet | Smallest, but old plays would change with the sheet, which the owner ruled out. |

**How a friend's sheet reaches you:**

| Approach | Trade-off |
|---|---|
| **Ask the server when you're making a sheet, and also offer the ones in plays shared with you (proposed)** | Nothing extra is stored on the phone or needs removing when a friendship ends. A friend's sheet you have never seen in a play needs a connection. |
| Send friends' sheets with their lists | Works offline for all of them. But that request also answers for people at a night who aren't friends, so it would need its own rule, and its own cursor for when they become friends. |

## Design

### 1. Records

**`scoresheets`**: a synced table, visible to and writable by its owner only. One per user and game.

| Field | Notes |
|---|---|
| `id` | Worked out from the user and the game, as ratings do, so two devices make one record |
| `bggId`, `placeholderId` | Exactly one is set. Placeholder games can have a sheet, since homemade games need one most *(proposed)* |
| `scoring` | `highest`, `lowest`, `teams` or `coop` |
| `rows` | JSON array, 1 to 30 rows |
| `rounds` | How many rounds a play starts with, 1 to 30. Null on sheets from before 2026-12-30: one |

A row: `{ id, name, kind, perRound, optional, points, options, lowestWins, needs }`.

| Kind | What is entered | What it adds |
|---|---|---|
| `number` | A number, negative allowed, at most two decimals | That number |
| `count` | A whole number of items | Items × `points`, which can be negative |
| `choice` | One of 2 to 10 `options`, each `{ id, label, points }` | That option's points |
| `tiebreak` | A number | Nothing. It only orders players with equal totals |

- `perRound` rows are filled in once per round; the others once per game. A tie-breaker is never per round *(proposed)*.
- `lowestWins` is for tie-breakers such as "fewest cards" *(proposed)*.
- Names are 1 to 40 characters.
- `needs` links a row to another one: `{ rowId, atLeast, options }`, or null. The row scores 0 until the other row holds at least `atLeast`, or for a set choice one of `options`. A tie-breaker needs nothing, since it adds no points.
  - Two rows filled in every round are compared round by round. Otherwise all rounds of the needed row count together *(proposed)*.
  - A needed row that is switched off for the play is ignored, so the row scores *(proposed)*.
  - The amount entered stays visible, with "Only if Flood is at least 1" under it.

**`plays`** gets an optional `sheet`, null when the play has none:

`{ rows, rounds, off, values }`

- `rows` is the play's own copy.
- `rounds` is how many rounds there are, 1 to 30.
- `off` lists the optional rows not used in this play.
- `values` maps player, row and round to what was entered. For a choice, that is the option's ID.

**The total stays in `player.score`.** Everything that reads scores today keeps working. The app writes the score each time a value changes, with the pure functions in section 2.

**The server checks the shape and sizes of `sheet`, not the sums** *(proposed)*. Values for a player or row that isn't there are ignored, not refused.

**Older app versions:** when a pushed play has no `sheet` field at all, the server keeps the stored one. An explicit null clears it. This needs a small addition to `upsertStatement`: a list of fields to keep when missing.

### 2. Adding up

Pure functions in `plays/scoresheet.ts`, so the rules are tested without screens.

- A player's total is the sum of their filled-in values, rounded to two decimals. Rows that are off, and tie-breakers, don't count.
- A player with nothing filled in has no score, not 0. A score typed before the sheet was used stays until that player's first value is entered.
- **Ties:** `ranks` and `suggestWinners` also take the sheet. Equal totals are ordered by the first tie-breaker, then the next. An empty tie-breaker leaves the tie, because it can't be decided. The result still only suggests, and the user confirms it.
- **Teams:** each player fills in the sheet and the team's total is the sum, as now. A tie-breaker counts as the team's sum *(proposed)*.
- **Co-op:** the sheet shows only when "This game keeps a score" is on.

### 3. Using a sheet in a play

- When the game has a sheet, the Scores screen shows it in place of the simple score fields. **How is it won?** stays above it, and starts as the sheet's `scoring`.
- The play takes its copy of the sheet **when the first value is entered or an optional row is switched** *(proposed)*. Until then it follows the game's sheet. **Save play** on the players screen still saves without scores.
- **Just totals** switches this play to simple scores. If values were entered it asks first, then keeps the totals and drops the rest. **Use the scoresheet** switches back.
- **Optional rows** are chips above the table, "Nectar", on or off. They start as in the last play of this game *(proposed)*. Switching a row off keeps its values, so switching it on again brings them back.
- **Rounds:** a play starts with the sheet's number, and **Add round** adds the next. Changing the sheet's number from a play changes that play too, but never drops a round with values. The last round can be removed, asking first if it has values.
- A finished play can be edited the same way on its page. A finished play without a sheet can be given one there.

**The table** (on phone and computer):
- Players are columns, rows are rows, and the total is always visible at the bottom. Row names stay in place while the players scroll sideways.
- With one per-round row, as in Hearts, each round is one line. With several, each round is a block with its own subtotal. Rows filled in once come after the rounds.
- Tapping a cell opens the number pad. **Next** goes to the next player in the same row *(proposed)*, because groups usually score one category at a time.
- A **±** button next to the cell being edited makes it negative. The simple score fields get it too *(proposed)*, since an iPhone can't type a negative score there today.
- A count cell shows both numbers, "3 · 6 pts". A choice cell opens its options.

### 4. Making and changing a sheet

- **Where:** a **Scoresheet** section on the game page and the placeholder page, and **Make a scoresheet** on the Scores screen of a game without one.
- **Screens:** `/games/:bggId/scoresheet` and `/games/p/:id/scoresheet`.
- Rows can be added, renamed, reordered and deleted. A new row is a plain number, so the quickest sheet is just a list of names. The other settings open per row.
- A row's kind can be changed. The sheet can be deleted, and past plays keep theirs.
- Changes are saved with **Save**, not row by row.
- **Opened from a play**, the saved changes also apply to that play, because that is when someone notices a missing row *(proposed)*. If that would drop values already entered, the screen names them first. No other play changes.
- **An expansion** has no sheet of its own offered; its rows go on the base game as optional rows. The game page of an expansion links to the base game's sheet *(proposed)*.
- **Matching a placeholder** moves its sheet to the real game in the same transaction. If that game already has a sheet, that one is kept and the placeholder's is deleted. Plays keep their own copies either way.

### 5. Copying from friends

- `GET /api/friends/scoresheets/:bggId` returns the sheets of the user's friends for that game, with each friend's name. Only friends count: people at a night who aren't friends are never included.
- The app asks when a sheet is about to be made: on the Scores screen of a game without one, and on the empty sheet screen. A failure or no connection just leaves the offer out.
- It also offers the sheets in plays friends have shared of that game, which works offline.
- **"Sam has a scoresheet for this game"** opens a preview of its rows, with **Use this one**. With several, each is listed with its friend. Identical ones are shown once.
- Using one saves a copy as the user's own. Later changes to either don't reach the other.
- Someone who already has a sheet can replace it with a friend's from the sheet screen, asking first *(proposed)*.
- **Sheets are visible to friends by default, with no setting to hide them,** as with collections (decision 5). Sheets for placeholder games are never shared, because the placeholder isn't.

### 6. Shared plays

- A shared play includes its `sheet`, so everyone in it sees how the scores came about, read-only *(proposed)*.
- The play details show the totals as now, with **See scoresheet** opening the table. It leaves out rows that are off.
- On the page for a play logged twice, "scoresheet" joins the list of what only the user's copy has.

### 7. Database versions

- Migration `0008_scoresheets.sql`: the `scoresheets` table with an index on `(user_id, updated_seq)`, one on `(bgg_id)` for the friends request, and `sheet` on `plays`. It only adds.
- `AppDb` version 6: a `scoresheets` store. Its upgrade deletes `cursor`, for the new table and the new field.

### Accessibility

The table is a real table with row and column headers. Each cell names its row, player and round ("Birds, Priya, round 2"). Chips report whether they are on. Rows can be reordered with buttons, not only by dragging.

## Tests

- **Adding up:** each kind; negatives and decimals; rows off; nothing filled in; a typed score kept until the first value; several rounds; a removed player's values.
- **Ties:** one and several tie-breakers, lowest wins, an empty one, teams.
- **Server:** each limit on rows, options, rounds and values; a push without `sheet` keeps it and null clears it; values for an unknown player are accepted; another user's sheet is refused.
- **Copying:** friends only, not people at a night or ended friendships; placeholder sheets never; deleted sheets never; a copy is independent.
- **Plays:** the play takes its copy at the first value; changing or deleting the sheet leaves finished plays alone; opened from a play it changes that play only; Just totals and back; optional rows start as last time.
- **Placeholder matching:** with and without a sheet on the real game.
- **Sharing:** the viewer gets the sheet; the comparison names it.
- **Offline:** make a sheet, score a play with it and finish, then sync in one push.
- **Screens:** make a sheet, fill it in by keyboard, add a round, enter a negative, and score a game without a sheet exactly as before.

## Order of work

1. The adding-up rules, the records, and keeping `sheet` safe from older versions.
2. Making and changing a sheet.
3. Scoring a play with it, ties included.
4. Copying from friends, and sheets in shared plays.

Each step works on its own and can be deployed.

## Check first

1. On the owner's phone, whether the table is comfortable with 5 players, and whether **Next** and **±** work with the number pad open.

## Done when

- On the deployed app: make a Wingspan sheet, score a play with it, and the total and suggested winner are right.
- A round-based game is scored round by round during play, with a negative score.
- A friend is offered that sheet, copies it and changes it, and the original stays the same.
- A row is renamed, and last week's play still shows the old name and total.
- A sheet is made and filled in in airplane mode, and shows on the computer after reconnecting.
- A game without a sheet is logged in as many taps as before.
- All tests pass.
