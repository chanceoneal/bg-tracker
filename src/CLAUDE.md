# BgTracker Frontend

Angular 21 frontend for BgTracker — a board game tracking app.

## Tech Stack

- **Framework:** Angular 21 (standalone components, no NgModules)
- **Styling:** Tailwind CSS 4 (class-based dark mode)
- **State:** Angular Signals
- **Icons:** FontAwesome 7, solid style only (`angular.json` leaves the other styles out)
- **Testing:** Vitest

## Commands

```bash
ng serve          # Dev server on :4200
ng test           # Run unit tests (Vitest)
ng build          # Production build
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
│   ├── theme-toggle/         # Dark/light mode toggle
│   │   ├── theme-toggle.ts
│   │   └── theme-toggle.css
│   └── services/
│       └── theme-service.ts  # Theme state management (dark/light)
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

### Theming

- **Tailwind CSS 4** with class-based dark mode (`darkMode: 'class'`)
- `ThemeService` manages dark/light state using `Renderer2` to toggle `.dark` class on `<html>`
- Theme preference persisted to `localStorage`
- Falls back to `prefers-color-scheme` media query on first visit
- Use `dark:` prefix in Tailwind classes for dark mode variants

### Routing

- Routes defined in `app.routes.ts` as a `Routes` array; load every screen with `loadComponent` and give it a `title` (the frame's header and the browser tab show it). A screen with a title of its own calls `inject(PageTitle).follow(signal)`; `data: { back: '/games' }` adds a back arrow to the header
- `provideRouter(routes)` in `app.config.ts`
- `<router-outlet />` in `app.html` for route content
- Use `RouterLink` directive for navigation

### Styling Conventions

- **Tailwind utility classes** for all styling
- Component-scoped CSS via `styleUrl` for component-specific styles
- Global styles in `src/styles.css` (Tailwind import + custom variants)
- Dark mode via `dark:` variant prefix
- No CSS modules, no SCSS — Tailwind only

### API Communication

- Use `HttpClient` (provide in `app.config.ts` via `provideHttpClient()`)
- Create service classes in `src/app/services/` for API calls
- Store JWT in `localStorage` or a service
- Use Angular interceptors for auth token injection

## Conventions

- **Standalone components** — always use `standalone: true` (default in Angular 21)
- **Signals over RxJS** — use `signal()` for state, `computed()` for derived state
- **inject() over constructor** — use `inject()` function for dependency injection
- **Tailwind for everything** — no custom CSS unless absolutely necessary
- **Dark mode first** — every component must support both light and dark themes
- **Feature-based folders** — group by feature (e.g., `auth/`, `collection/`, `plays/`)
- **Co-located files** — `.ts`, `.html`, `.css` in the same folder per component
