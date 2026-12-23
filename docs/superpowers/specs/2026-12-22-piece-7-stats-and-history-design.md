# Piece 7: stats and history

**Date:** 2026-12-22
**Status:** Approved by the owner on 2026-12-22.
**Builds on:** [Piece 3](2026-12-21-piece-3-logging-plays-design.md), [Piece 4](2026-12-22-piece-4-friends-design.md), [Piece 6](2026-12-22-piece-6-scoresheets-design.md) · **Feature map:** [2026-12-17-feature-map-design.md](2026-12-17-feature-map-design.md) · **Mockup:** `stats` (an outline) in [docs/mockups/index.html](../../mockups/index.html)

Items marked *(proposed)* are Claude's calls. The owner can change any of them.

## Intent

Look back on what was played: find any play, and see how often, how long and how well. Mostly used on a computer, but it works on a phone.

## Goals

- **A new Stats tab with two views, Stats and History, sharing the same filters.** The Play tab keeps a short recent list with **See all** (owner, 2026-12-22).
- **Co-op is shown separately.** Win rate covers games played against each other; co-op has its own "won 7 of 12" (owner, 2026-12-22).
- **Head-to-head shows both** who won the plays you shared and who finished higher (owner, 2026-12-22).
- **Four charts:** plays per month, most-played games, win rate by game, and scores over time for one game (owner, 2026-12-22).
- Everything works offline, on the plays stored on the device.

## Non-goals

- Importing old plays from BoardGameGeek. Stats start with the first play logged here.
- Stats per scoresheet row, such as average points from birds.
- Browsing by game night. A device doesn't keep ended nights, and shared plays don't carry theirs.
- Seeing a friend's stats, or comparing two friends with each other.
- Exporting.

## Anti-goals

- A number that looks exact but rests on plays with missing data. A quick log has no result, scores or times.
- The highest score is assumed to be the best.
- A play logged by two people counts twice.
- A game won once out of once tops the win rates.

## Constraints

- **`won: false` on every player means nobody recorded a result**, not that everyone lost. The same goes for a null `coopResult`.
- `PlaysService.history` has the user's own finished plays and those friends shared, without hidden ones. Everything here starts from it.
- In a shared play, a friend's guest is only a name, and a friend's placeholder game has neither ID.
- A player's guest can be linked to a friend. `accountOf` already works that out.
- A game can be scored one way today and another way next month.
- No chart library is installed, and the first load is already over Angular's warning level.

## Approaches

**Where the numbers are worked out:**

| Approach | Trade-off |
|---|---|
| **On the device, from the stored plays, in pure functions (proposed)** | Works offline, always matches the history beside it, needs no server or database change, and is easy to test. Reads every play, which is fine for thousands. |
| On the server, with SQL | Faster for huge histories, but doesn't work offline and misses unsynced plays. |

**How charts are drawn:**

| Approach | Trade-off |
|---|---|
| **Our own small components, HTML bars and one SVG line (proposed)** | Little code, follows the theme, readable by a screen reader. Only does these four charts. |
| A chart library | More chart types than we need, for a much larger download that is also kept offline. |

## Design

### 1. What counts

Pure functions in `src/app/stats/`, tested without screens. Every rule below applies after the filters.

| Figure | Plays it uses |
|---|---|
| **Plays, games** | Every play the user was in. Plays they only logged for others are in History but not in Stats *(proposed)* |
| **Win rate** | Not co-op, at least two players, and at least one winner recorded. Solo plays are left out *(proposed)* |
| **Co-op** | Co-op plays with a win or loss recorded |
| **Time played** | Plays with a game time. Setup is separate: "Setup 6 min on average" *(proposed)* |
| **Scores** | Plays where the user has a score |

- **The stored result decides who won**, never the scores (decision 2). A shared win is a win. In teams, everyone on the winning team won.
- **Each figure says what it is based on** when plays were left out: "41% · 19 of 46 with a result".
- **A play that looks logged twice counts once** until it is settled *(proposed)*. The user's own copy is used, else the first shared one. Copies are paired one to one for each logger, so two real rounds on one evening still count as two. History shows both copies, with **Compare**.
- **Scores:** average, highest and lowest, for the user and for everyone. **Best** is the highest or the lowest, depending on how the game is won. If a game has been scored in more than one way, only plays scored like the latest one are used, and the screen says so *(proposed)*.

### 2. Filters

Shared by both views and kept in the address, so Back returns to the same list and switching views keeps them.

- **Dates:** all time, this year, last 12 months, or from and to.
- **People:** one or more. A play matches when all of them were in it. **Nobody else** narrows it to exactly that group and the user *(proposed)*.
- **Game.**
- **Winner** (History only): me, a chosen person, or no result recorded. A co-op win counts as won by everyone in it.
- **Search** (History only): words in the game name, player names and the user's own notes.

The people offered are friends, the user's guests, and anyone else with an account in a stored play. A linked guest and their friend are one person. A friend's guests can't be told apart reliably, so they are found by search only *(proposed)*.

On a phone the filters open from one **Filters** button that shows how many are on; on a computer they sit in a row above the content.

### 3. Stats (`/stats`)

Top to bottom:

1. **Tiles:** plays, win rate, co-op, time played, different games.
2. **Plays per month:** bars, months without plays included. Over 24 months, one bar per year *(proposed)*.
3. **Most-played games:** the top 10, with **Show all**. Each opens the game's stats.
4. **Win rate by game:** games with at least 3 counted plays, as "67% · 4 of 6", with a line saying how many games have too few *(proposed)*.
5. **Head-to-head:** a row for each friend with plays together. Each opens their page.

On a computer, 2 to 4 share a two-column layout.

### 4. One game's stats

At `/stats/games/:bggId` and `/stats/games/p/:id`, reached from the charts and from the game's page, which gets a line such as "Played 6 times · won 4 of 6".

- Plays, win rate or co-op result, last played, average game and setup time, and scores.
- **Scores over time:** the user's score in each play, oldest first, with a line at their average. Shown from 2 scores up. Each point opens its play.
- The plays themselves, newest first.

Games a friend made up have no page here. They are counted, grouped by friend and name, and open History filtered to that name *(proposed)*.

### 5. Head-to-head

For plays that both were in, on the friend's page above **Plays together**, with the same dates filter:

- **Wins:** "You won 9, Sam won 6, others won 5". Plays against each other with a result only; plays as teammates are left out. A play they both won counts for both, and the line says how many were shared.
- **Finished higher:** "You 11, Sam 7, level 2", from plays where both have a score. Tie-breakers count. If exactly one of them is the stored winner, that one is higher, whatever the scores say. Not for co-op or teammates.
- **Co-op together:** "Won 5 of 8".

### 6. History (`/stats/history`)

- Newest first, under month headings, with the number of matching plays above. It loads 50 at a time with **Show more**.
- A list on phones and a table on computers, as Recent plays is today, with a column for game time added. Both screens use one shared component.
- Each play opens its existing page, with its scoresheet, times and photos, and can be edited there as now.
- The Play tab's **Recent plays** drops from 20 to 5, with **See all** *(proposed)*.

### 7. What doesn't change

No new tables, fields, migration or endpoint, and no new `AppDb` version. The Stats tab is the fifth in the bottom bar and side menu, as in the mockup.

### Accessibility

Each chart is a list or table underneath, with its values as text, so nothing depends on color or hovering. Bars and points that open something are links with full names ("Wingspan, 12 plays").

## Tests

- **What counts:** no result, solo, teams, shared wins, co-op won, lost and unrecorded, plays the user wasn't in, untimed plays, hidden plays.
- **Scores:** lowest wins, a game scored two ways, negatives, plays without scores.
- **Logged twice:** own and shared, two shared copies, three loggers, and two real rounds on one evening.
- **Head-to-head:** both won, a third person won, teammates, ties with and without a tie-breaker, a stored winner with the lower score, a linked guest.
- **Filters:** each alone and together, the ends of a date range, Nobody else, and restoring them from the address.
- **Months:** gaps, one month only, a change of year, more than 24 months.
- **Screens:** no plays at all, no matches, each filter, Show more, and opening a play and coming back to the same list.

## Order of work

1. The counting rules and filters.
2. The Stats tab with History, and the shorter Recent plays.
3. The Stats view with its charts.
4. One game's stats, and head-to-head on the friend's page.

Each step works on its own and can be deployed.

## Done when

- On the deployed app, the win rate, co-op and head-to-head figures match a count by hand over the plays logged so far.
- A play from a chosen month with a chosen person is found in a few taps, edited, and the figures change.
- A game where the lowest score wins shows the lowest as best.
- Everything opens in airplane mode, with a play logged offline included.
- It is comfortable at phone size and uses the width on a computer, in light and dark.
- All tests pass.
