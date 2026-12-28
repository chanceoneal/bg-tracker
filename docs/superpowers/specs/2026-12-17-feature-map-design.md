# BgTracker feature map

**Date:** 2026-12-17
**Status:** Agreed. Each numbered piece still gets its own design before it is built.

This document replaces the phase list in `PLAN.md`. It says what BgTracker does and in what order the pieces are built. It does not design any single piece: each piece below gets its own design document, which settles the open questions listed for it.

Items marked *(proposed)* were Claude's calls during the feature discussion. They were played back and not objected to, but they were not the owner's own words. A piece's design may revisit them.

## Intent

BgTracker is for the owner and their regular board game group, who rotate between each other's houses for game nights. It records what they played, who played, how long it took and who won, while interrupting the game as little as possible. It also helps the group decide what to play.

The phone at the table is the main device. Everything must also work fully on a computer, where the owner mostly looks back at stats and history and manages their collection.

A typical game night:

1. The group goes back and forth over what to play. → **the picker**
2. They agree and get the game out. → **start a play, setup timer**
3. They play. → **game timer, scores, photo, finish**

## Goals

- Logging a play at the table is fast and works one-handed on a phone.
- The app works without a connection, and nothing logged offline is lost.
- Choosing a game takes less time than it does now.
- A play logged by one person shows up in the histories of the other players who have accounts.
- Every feature works on both phone and computer, with layouts suited to each.

## Non-goals

- A native mobile app. BgTracker is an installable PWA (see Approaches).
- Replacing BoardGameGeek as a catalogue, forum or marketplace. BGG is the source of game data only.
- Public profiles or social features beyond friends. Sharing is between friends.

## Anti-goals

These would make it a failure even if every feature technically worked:

- Logging a play gets in the way of the game: too many taps, or forced steps such as timing, scores or a photo, when someone just wants to record who played.
- A play logged offline is lost, or quietly duplicated after syncing.
- Photo score reading saves wrong scores without a person confirming them.
- Stats are wrong because the app assumed the highest score wins.

## Constraints

- **Stack:** Angular 21 with signals, standalone components and Tailwind 4, served with the API from one Cloudflare Worker: a Hono API, D1, R2 for photos, and logins the Worker handles itself. See [ADR 0001](../../adr/0001-run-everything-on-cloudflare.md). Piece 0 moves the existing Fastify and Supabase code there.
- **PWA:** the Angular service worker and manifest are in place. Today they only cache the app shell, not data.
- **BoardGameGeek API:** BGG now requires apps to register for an API token. Confirm the current terms and get a token before piece 1 depends on it.
- **Offline:** every piece below must work offline where this document says so. That means a database on the device plus a sync layer, designed in piece 1 ([ADR 0002](../../adr/0002-own-sync-layer.md)).

## Approaches

The approach question was the platform, decided before this map:

| Option | Trade-off |
|---|---|
| **Angular PWA (chosen)** | Keeps the existing code. One codebase for phone and computer, installable to the home screen, works offline with a service worker and an on-device database. Weaker than native for background tasks and camera polish, but neither is central here. |
| React + Expo (native app) | A true native app and code shared between web and mobile. Means rewriting the frontend and maintaining two build targets. Worth it only if the PWA turns out to be too limited on phones. |
| Stay desktop-first web app | Least work, but it ignores the main use: phones at the table, sometimes offline. |

**Chosen: Angular PWA.** Most use is on a phone at the table, but everything has to work on a computer, and the frontend is still small. A PWA covers both devices from one codebase without a rewrite.

## Decisions that cut across pieces

These affect several pieces, so every piece's design must respect them.

1. **Offline first.** Data the user creates (plays, scores, ratings, collection changes) is written on the device first and synced to the server in the background. Data the user reads (their collection, friends' collections, game details, past plays) is kept on the device, so viewing and the picker work offline with what was last synced. *(proposed)*
2. **The winner is stored on the play, not worked out from scores.** Some games are won by the lowest score, co-op games are won or lost by everyone together, and some are played in teams. The app suggests a result from the scores and the user confirms or changes it. *(proposed)*
3. **Players can be friends or guests.** A guest is just a name. When a guest later creates an account, the plays they were in can be linked to it. *(proposed)*
4. **A game night is optional.** It groups everything that happens on one evening, but a quick play can always be logged without one. *(proposed)*
5. **Friends can see each other's collections by default,** because the picker uses the host's shelf and guests' games. No setting to hide a collection until someone asks for one. *(proposed)*
6. **Times are stored as timestamps,** not counted on the phone, so timers survive a locked screen, a closed app or a dead battery. *(proposed)*

## Feature map

The pieces are listed in build order. Each depends only on the ones before it.

### 0. Move to Cloudflare

**What it gives the user:** the app as it is today, but live on Cloudflare and reachable from a phone.

Added after the map was first agreed, when the owner chose to run everything on Cloudflare. Design: [2026-12-17-piece-0-move-to-cloudflare-design.md](2026-12-17-piece-0-move-to-cloudflare-design.md).

### 1. Games and offline foundation

**What it gives the user:** search BoardGameGeek and see a game's details (player count, play time, weight, image).

- Search BGG from the API (the token stays on the server) and store each game's details in the `games` table.
- The on-device database and sync layer that every later piece writes through.
- Typed-in placeholder games: offline, a play can be logged against a typed name and matched to the real BGG game later. *(proposed)*

**Offline:** game details already stored on the device can be viewed. New searches need a connection.

**Design:** [2026-12-17-piece-1-games-and-offline-design.md](2026-12-17-piece-1-games-and-offline-design.md). It also decides that expansions belong to their base game, so the player counts and play times used later combine a base game with the expansions a person owns.

### 2. Collection

**What it gives the user:** manage their games, mostly on a computer.

- Three lists: **Owned**, **Wishlist** (games to buy) and **Want to Play** (games to get to the table, owned or not). A game can be on more than one.
- An **import of a BGG collection** by username, reviewed before anything is added. It can be run again and only adds what is missing.
- Friends can see each other's lists (decision 5) from piece 4 on, once the app has friends.

**Offline:** view, and add or remove games already stored on the device. Changes sync later.

**Design:** [2026-12-19-piece-2-collection-design.md](2026-12-19-piece-2-collection-design.md).

### 3. Logging plays

**What it gives the user:** record a play at the table.

Flow: **choose game → Start setup ⏱ → Start game ⏱ → scores → Finish.**

- **Setup timer and game timer** (decision 6). Times can be edited afterwards, and timing is optional.
- **Players:** friends or guests (decision 3).
- **Simple scores:** one score per player. Custom scoresheets come in piece 6.
- **Result:** winner or winners, a co-op win or loss, or teams. Suggested from the scores and confirmed by the user (decision 2).
- **Rating:** an optional 1–10 rating of the game when finishing. The picker uses it. *(proposed)*
- **Board photo:** attach one or more photos to the play. Score reading comes in piece 8.
- **Editing:** any play can be edited after it is saved.

**Offline:** the whole flow works offline, photos included. Photos upload when back online.

**Left to its design:** how many taps the quickest log takes; how photos are stored and resized; whether a game in progress can be resumed on another device; how ratings work when one person plays the same game several times.

**Design:** [2026-12-21-piece-3-logging-plays-design.md](2026-12-21-piece-3-logging-plays-design.md).

### 4. Friends and sharing

**What it gives the user:** their plays reach the people they played with.

- Friend requests (send, accept, decline, remove).
- A play shows up in the history of every player in it who has an account.
- Friends can see each other's collections (decision 5).
- Linking a guest's plays to a new account (decision 3).
- **Duplicate plays:** if two people log the same play separately, the app spots the likely duplicate (same game, same people, same evening) and offers to merge them. It never quietly keeps both. *(proposed)*

**Offline:** shared plays reach friends when the logger's phone syncs. Friend requests need a connection.

**Left to its design:** who can edit a shared play (the logger only, or any player); how a guest's plays get linked (who claims and who approves); whether a player can hide a shared play from their own history.

**Design:** [2026-12-22-piece-4-friends-design.md](2026-12-22-piece-4-friends-design.md).

### 5. Game night and picker

**What it gives the user:** settle what to play, faster.

- **Start a game night:** choose the host and who's there.
- **Pool of games:** the host's Owned list, plus games people brought, ticked from the guests' own collections. If the host has no account, the pool is the owner's collection plus games brought. *(proposed)*
- **Filters:**
  - **Player count**, filled in from who's there.
  - **Time available.** Uses the group's real average play time once a game has been played (from piece 3's timers), otherwise the BGG time. *(proposed)*
  - **Weight**, from BGG.
  - **Previous ratings.** Uses the ratings of the people there, with the user's own as the default. *(proposed)*
- **"Wanted by the group":** a section at the top of the picker listing games available tonight that people there have on Want to Play, such as "Root — 3 of 5 want to play". There is also a filter to show only these. *(proposed)*
- **"Pick for us":** a plain random pick from the filtered list. Re-roll as often as you like.
- Choosing a game starts a play with that night's people already added as players (who can be removed).
- A separate **Want to Play overlaps** page lists games you and your friends both want to play, including games nobody is bringing, for planning ahead. *(proposed)*

**Offline:** works on everything last synced, including friends' collections.

**Left to its design:** how a game night ends (by hand or automatically); how expansions and player-count ranges are matched; how ratings from several people are combined.

**Design:** [2026-12-22-piece-5-game-night-design.md](2026-12-22-piece-5-game-night-design.md).

### 6. Custom scoresheets

**What it gives the user:** scoring that matches each game.

- A scoresheet belongs to a game: rows such as "Birds, Bonus cards, Eggs", or rounds, added up automatically.
- Made once and reused every time that game is played. Games without one fall back to piece 3's simple scores.
- Scores can be entered during the game or after it.

**Offline:** making and filling in sheets works offline.

**Left to its design:** the kinds of rows needed (number, per-round, negative, a fixed set of choices, tie-breakers); whether sheets are shared with friends or the whole app; editing a sheet after plays have used it.

**Design:** [2026-12-22-piece-6-scoresheets-design.md](2026-12-22-piece-6-scoresheets-design.md).

### 7. Stats and history

**What it gives the user:** look back, mostly on a computer.

- **History:** a searchable, filterable list of plays (by game, person, date or winner). Each opens to its scoresheet, times and photos, and can be edited.
- **Stats overall and for each game:** win rate, most-played games, play time per game, and average, high and low scores.
- **Head-to-head** record against each friend. *(proposed)*
- **Filters:** date range, and "only with these people". *(proposed)*
- Co-op games and teams count correctly (decision 2).

**Offline:** works on the plays stored on the device.

**Left to its design:** which charts to show; how co-op results count towards win rate; how setup time is shown alongside play time.

**Design:** [2026-12-22-piece-7-stats-and-history-design.md](2026-12-22-piece-7-stats-and-history-design.md).

### 8. Reading scores from a photo

**What it gives the user:** fewer scores to type.

- From a board photo attached to a play, read the scores, for example from a score track, and fill in the scoresheet.
- The user always checks and confirms the scores before they are saved (anti-goals). The photo itself is always kept.

**Offline:** the photo is taken and kept offline, and scores are read once the phone is back online.

**Left to its design:** which service reads the image; which games it works for, possibly set up per game; what happens when it can't tell, for example with stacked markers; cost.

**Design:** [2026-12-23-piece-8-reading-scores-design.md](2026-12-23-piece-8-reading-scores-design.md).

## What this map leaves open

- The look and layout of every screen. Each piece's design covers its own screens.
- Auth screens beyond the existing login. These sit outside the numbered pieces: registration came with piece 4, and password reset was added on 2026-12-27.
