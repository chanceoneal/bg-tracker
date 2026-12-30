# BgTracker Frontend

Angular 21 frontend for BgTracker — a board game tracking app.

## Tech Stack

- **Framework:** Angular 21 (standalone components, no NgModules)
- **Styling:** Tailwind CSS 4 (class-based dark mode)
- **State:** Angular Signals
- **Icons:** FontAwesome 7, solid style only (`angular.json` leaves the other styles out)
- **Drag and drop:** `@angular/cdk/drag-drop`
- **Offline data:** Dexie (IndexedDB), one database per user
- **Testing:** Vitest; `src/test-setup.ts` loads `fake-indexeddb`, so specs use a real Dexie database

## Commands

```bash
ng serve          # Dev server on :4200 (no service worker; check offline on a build served by `npm run dev:api`)
ng test           # Run unit tests (Vitest)
npm run test:scripts  # Run the build script tests
npm run build     # Production build. Use this, not `ng build`: it also drops the page checksum Cloudflare would break
ng generate component <name>  # Scaffold a new component
```

## Project Structure

```
src/
├── app/
│   ├── app.ts                # Root component (standalone)
│   ├── app.html              # Root template
│   ├── app.css               # Root styles
│   ├── app.config.ts         # Application config (providers, router)
│   ├── app.routes.ts         # Route definitions
│   ├── shell/                # Frame around logged-in screens: header, tabs, side menu, sync status, account menu
│   ├── games/                # Search, game page, placeholder page; GameRepository (device copies) and Placeholders
│   ├── collection/           # Owned, Wishlist and Want to Play: CollectionService, DetailsLoader, the Collection tab
│   ├── friends/              # Friends, requests, invite links and a friend's page: FriendsService
│   ├── nights/               # Game nights: NightsService, the night's screens, and the picker with its pure rules
│   ├── plays/                # The Play tab, the play flow, saved plays, guests, ratings and scoresheets; pure play-times, play-turns, play-result and scoresheet
│   ├── stats/                # The Stats tab: figures, charts, History and head-to-head; pure filters and stats
│   ├── photos/               # Shrinking, storing and uploading play photos
│   ├── sync/                 # Device database, SyncStore, SyncEngine, LogoutService
│   ├── login/, register/, password-reset/
│   ├── theme-toggle/         # Dark/light mode toggle
│   └── services/             # AuthService, auth guard and interceptor, ThemeService
├── styles.css                # Global styles + Tailwind import
├── index.html                # HTML entry point
└── main.ts                   # Bootstrap (bootstrapApplication)
```

## Architecture

### Component Pattern

All components are **standalone** (Angular 21 default) — no NgModules:

```typescript
@Component({
  selector: 'app-example',
  imports: [RouterOutlet, SomeOtherComponent],
  templateUrl: './example.html',
  styleUrl: './example.css',
})
export class Example {
  // Use signals for state
  count = signal(0);

  // Use inject() for dependencies
  private service = inject(MyService);
}
```

### State Management

- **Signals** for local component state (`signal()`, `computed()`)
- **Services** with `@Injectable({ providedIn: 'root' })` for shared state
- No external state management library (NgRx, etc.) — signals + services are sufficient

### Offline and sync

- Save user data with `SyncStore.upsert` / `remove`, or `apply` for several changes that must be saved together. They queue the changes for the server. Never call `/api/sync` or write a synced Dexie table from a feature.
- Read with `liveSignal(db => …)`, so screens update when a sync or another tab changes the data.
- To sync a new table, add it to `SyncedTableName`, `DEVICE_FIELDS` and a new `AppDb` version, and register it on the server (`server/CLAUDE.md`). In that version's `upgrade()`, delete the `cursor` key from `meta`: an older app version skips records of tables it doesn't know while its cursor moves past them, so only a pull from 0 brings them in.
- `plays` holds only the user's own plays. Friends' plays arrive in `shared_plays`, read-only, where `isMe` marks the user and `userId`/`loggedBy` the logger. Show plays through `PlaysService.history`, which has both and leaves out hidden ones. Tables in `PULLED_FIELDS` are never written by a feature.
- Friends' lists and ratings are in `friend_entries` and `friend_ratings`, read after each sync with a cursor per person. They also hold those of people at an open game night who show theirs, so a friends-only screen filters by `FriendsService.friends()` and a night's by `NightsService.shown`. `SyncEngine.forgetOthers` drops them, also offline, once the user may no longer see them. A failure there doesn't fail the sync.
- Game nights (`game_nights`, `night_people`, `night_games`) are changed through `NightsService` and pushed like any synced table, but they aren't in the pull: each sync reads the open ones whole from `/api/nights`, and one that is missing there is deleted. Whether a night is over is decided in `nights/night-rules.ts`, by the same 12 hours as on the server.
- Which games fit a night is decided in the pure `nights/picker.ts`. It works offline.
- Friendships and settling a play logged twice go through the API and need a connection; `failureText` words the error. Hiding a play and "not a duplicate" are `play_marks`, which sync and work offline.
- A game's scoresheet is a `scoresheets` record; change it through `ScoresheetsService`. A play takes its own copy (`play.sheet`) when the first value is entered, and all sums and changes to it come from the pure `plays/scoresheet.ts`, which also writes each player's `score`. Everything else reads `score`; only `play-result.ts` looks at the sheet, for tie-breakers.
- A field added to a synced table after release goes in `LATER_FIELDS` (and `keepIfMissing` on the server), so a device whose copy lacks it doesn't push null over it.
- Stats come from the pure `stats/stats.ts` and `stats/filters.ts`, over `StatsService.counted`: the history with each play logged twice taken once. A win comes from the stored result (`winnersOf`), never the scores, and a play where nobody is marked as winner has no result rather than a loss (`hasResult`). Show how many plays a figure is based on when some were left out.
- The stats screens keep their filters in the address (`injectFilters`). A filter only History has must stay out of links from figures (`forStats`).
- Which plays look like duplicates is decided in the pure `plays/duplicates.ts`.
- Widening what a user may see also needs a cursor change; see "Sync" in `server/CLAUDE.md`.
- A change the server refuses is undone on the device and kept in `meta` under `rejections` until the user has opened and closed the sync details. `lastError` is only for failed runs; the next successful run clears it.
- Change lists through `CollectionService`, which keeps owned games off Wishlist. `DetailsLoader` fetches details for listed games the device has no copy of.
- BoardGameGeek games are cached copies, not synced data: use `GameRepository`.
- Change plays through `PlaysService`; times, results and changes to who plays come from the pure functions in `plays/play-times.ts`, `plays/play-result.ts` and `plays/play-players.ts`, so screens never work them out themselves. A play's `playedOn` is the device's local date when it was created, with no shift for late nights.
- Turn timers (`play.turns`) and rounds (`play.round`) change through the pure `plays/play-turns.ts`. A clock's time is stored when it stops, and the running one goes on from `turns.since` without the play's pauses, so call `settleTurns` before anything moves or drops pauses. Read the order through `turnOrder`, never `turns.order`.
- The play flow is one route (`play-flow-matcher.ts`): `/play/:id`, `/scores` and `/finish` keep the same screen alive. Leave the scores with `BackNavigation`, so rounds don't pile up in the history.
- A rating's id is worked out from the user and game (`plays/rating-id.ts`), so two devices rating the same game write one record. Work it out before a Dexie transaction: hashing inside one ends it.
- Photos are shrunk on the device, kept in `photoBlobs` and queued in `photoUploads`; `PhotoUploader` sends each one once its `play_photos` record has synced. They aren't synced data: the record is, the image is in R2.
- Log out through `LogoutService`, which warns about unsent changes, deletes the device database and always ends logged out; the login page says so if the database couldn't be deleted. `AuthService.logout()` alone does neither.
- A password reset ends the account's logins on the server. A device that was logged in gets a 401 and keeps its data, as with an expired login.
- `authenticated` stays true with an expired token, so the app opens offline; check `sessionExpired` for a usable login.
- `ngsw-config.json` prefetches the app, every lazy chunk and the icon font, and caches `/img/bgg/`. It doesn't cache `/api`.
- After a deploy, a device keeps running its cached version until every tab closes. `AppUpdate` (`shell/app-update.ts`) checks for a new version whenever the app comes back to the screen. If one is ready within 10 seconds of the app opening or coming back, and the user hasn't tapped or typed on that screen, it reloads by itself; otherwise the shell offers a reload.

### Theming

- **Tailwind CSS 4** with class-based dark mode (`darkMode: 'class'`)
- `ThemeService` manages dark/light state using `Renderer2` to toggle `.dark` class on `<html>`
- Theme preference persisted to `localStorage`
- Falls back to `prefers-color-scheme` media query on first visit
- Use `dark:` prefix in Tailwind classes for dark mode variants

### Routing

- Routes defined in `app.routes.ts` as a `Routes` array; load every screen with `loadComponent` and give it a `title` (the frame's header and the browser tab show it). A screen with a title of its own calls `inject(PageTitle).follow(signal)`; `data: { back: '/games' }` adds a back arrow to the header
- `provideRouter(routes)` in `app.config.ts`
- The frame's `<main>` scrolls, not the window, so its header and bars stay put on iOS. `PageScroller` (`shell/page-scroller.ts`) makes the router's scroll restoration use it. Inside a screen, `sticky` is relative to `<main>`, so leave no room for the header or the bars
- `<router-outlet />` in `app.html` for route content
- Use `RouterLink` directive for navigation
- Screens for logged-in users are children of the `ShellComponent` route; its tabs are listed in `shell/shell.ts`

### Styling Conventions

- **Tailwind utility classes** for all styling
- Component-scoped CSS via `styleUrl` for component-specific styles
- Global styles in `src/styles.css` (Tailwind import + custom variants)
- Dark mode via `dark:` variant prefix
- No CSS modules, no SCSS — Tailwind only
- `nav:` (760px, set in `src/styles.css`) is the one layout breakpoint: bottom tabs below it, side menu from it up. A wide element can still adapt to its own container (`@2xl:`), as the collection table does

### API Communication

- Use `HttpClient` with relative `/api/...` URLs, in a service next to its feature (e.g. `games/games-api.ts`)
- `authInterceptor` adds the login token, sends API calls past the service worker, and marks the session expired on a 401

## Conventions

- **Standalone components** — always use `standalone: true` (default in Angular 21)
- **Signals over RxJS** — use `signal()` for state, `computed()` for derived state
- **inject() over constructor** — use `inject()` function for dependency injection
- **Tailwind for everything** — no custom CSS unless absolutely necessary
- **Dark mode first** — every component must support both light and dark themes
- **Feature-based folders** — group by feature (e.g., `games/`, `sync/`, `login/`)
- **Co-located files** — `.ts`, `.html`, `.css` in the same folder per component
