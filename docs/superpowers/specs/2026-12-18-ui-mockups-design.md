# UI mockups before building pieces 1–8

**Date:** 2026-12-18
**Status:** Approved by the owner ("sounds right, run with it").

## Intent

See the screens before they are built, so layout problems are fixed in a picture instead of in code. The most expensive thing to get wrong is the app's frame (navigation, header, phone and computer layouts), because every piece is built inside it.

## Goals

- One set of clickable mockups, at phone and computer sizes, in the app's existing dark and light styles (Tailwind grays with blue accents).
- **Detailed:** the frame, piece 1's screens, and the game-night path at the table.
- **Rough outlines:** collection, friends, stats and history, and scoresheets. Just enough to prove the frame has room for them.

## Non-goals

- Final visual design (colours, logo, illustrations). The mockups keep today's look.
- Settling the open questions that each piece's own design is for, such as scoresheet row types, which charts, and how photo reading handles uncertainty. The outlines leave these visibly open.
- Production code. The mockups are throwaway HTML.

## Anti-goals

- Mockups that quietly decide a later piece's open question. Anything a mockup guesses at is labelled as a guess.

## Approaches

| Approach | Trade-off |
|---|---|
| **Frame and near pieces in detail, later pieces as outlines (chosen)** | Gets the expensive-to-change parts right now without guessing at undecided features. Later pieces still need their own mockups when designed. |
| Every piece in detail now | Shows everything at once, but locks in guesses for pieces whose questions are still open, which is the rework this is meant to avoid. |
| Mock each piece only when it is designed | No wasted work, but the frame would be decided piece by piece and likely changed after pieces 1–3 exist. |

## What the mockups show

1. **Frame.** Phone: bottom tabs **Games, Collection, Play, Friends, Stats**, with Play in the middle as the main action. Computer: a side menu with the same items. A sync status (Synced, Syncing…, 3 waiting, Offline, Log in to sync) and the "Log in to sync · N changes waiting" banner. Theme toggle and logout move into an account menu. *(Claude's proposal: replaces the current slide-out sidebar, and piece 1's design, which puts the Games link and sync indicator in the sidebar, follows whatever frame is chosen.)*
2. **Piece 1.** Search with Seen before, BoardGameGeek and Expansions sections; the offline search state with the placeholder button; the game page; the placeholder page.
3. **Game-night path (pieces 5 and 3).** Start a game night (host, who's there) → picker with filters, "Wanted by the group" and "Pick for us" → start a play → setup timer → game timer → simple scores → result and rating → done.
4. **Outlines.** Collection lists, friends and requests, history and stats, a scoresheet, each marked as an outline.

## Where it goes

- `docs/mockups/index.html`, one self-contained file with no build step, opened directly in a browser.
- Also kept as a private Claude artifact, so it can be opened on a phone: https://claude.ai/artifact/VzY4un7ZTj2qodkaD8ViCj. Each screen has its own address, such as `#picker` or `#game-page`.
- Each piece's design links to the screens it implements.

## Left to the builder

Sample data (game names, players, scores), icons, and how the mockup switches between phone and computer sizes.
