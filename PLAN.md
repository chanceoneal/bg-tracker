# BgTracker — Project Plan & Architecture

A board game tracking app for logging plays, managing collections, and sharing with friends.

## Overview

BgTracker is a full-stack web application that lets users:
- Search and discover board games via BoardGameGeek
- Track their game collection (owned, wishlist)
- Log plays with scores, duration, and player details
- Connect with friends and tag them in plays
- View stats and play history

## Tech Stack

| Layer      | Technology                                              |
|------------|---------------------------------------------------------|
| Frontend   | Angular 21, Tailwind CSS 4, Signals, PWA                |
| Hosting    | One Cloudflare Worker at https://bg.chanceoneal.dev     |
| API        | Hono 5 on Workers, TypeScript                           |
| Database   | Cloudflare D1 (SQLite)                                  |
| Auth       | In the Worker: PBKDF2 password hashes + HS256 JWTs      |
| Icons      | FontAwesome                                             |
| Testing    | Vitest (frontend), Vitest + `@cloudflare/vitest-plugin` (API) |

Why Cloudflare: [ADR 0001](docs/adr/0001-run-everything-on-cloudflare.md). Offline sync, from piece 1: [ADR 0002](docs/adr/0002-own-sync-layer.md).

## Architecture

```
┌──────────────────────────────────────────────────────┐
│          Angular 21 PWA (installable, offline shell)  │
│   Tailwind CSS 4 │ Signals │ Router │ HttpClient      │
└─────────────────────────┬────────────────────────────┘
                          │ same origin, /api/* (JSON)
                          │ Authorization: Bearer <JWT>
┌─────────────────────────▼────────────────────────────┐
│        Cloudflare Worker (bg.chanceoneal.dev)         │
│  Static assets (SPA fallback)  │  /api/* → Hono       │
│  Secret check │ JWT auth │ Valibot validation │ rate limit │
└─────────────────────────┬────────────────────────────┘
                          │ D1 binding
┌─────────────────────────▼────────────────────────────┐
│                 Cloudflare D1 (SQLite)                │
│                        users                          │
└──────────────────────────────────────────────────────┘
```

### Key Decisions

- **Monorepo:** frontend in `src/`, Worker in `server/`.
- **One origin:** the Worker serves the app and the API, so there is no CORS and no hard-coded API address.
- **API-owned auth:** the Worker hashes passwords and issues JWTs. No third-party auth service.
- **No ORM:** direct D1 queries with TypeScript row types.

## Project Structure

```
bg-tracker/
├── src/                     # Angular frontend (see src/CLAUDE.md)
├── server/                  # Cloudflare Worker (see server/CLAUDE.md)
│   ├── wrangler.jsonc       # Worker config: assets, D1, rate limiter, domain
│   ├── migrations/          # D1 migrations
│   ├── src/
│   │   ├── index.ts         # Hono app, Worker entry
│   │   ├── env.ts           # Bindings type, JWT secret check
│   │   ├── errors.ts        # ApiError and error handler
│   │   ├── auth/            # Passwords, tokens, service, routes, schemas
│   │   └── middleware/      # authenticate
│   └── test/                # Workers-runtime tests
├── docs/
│   ├── adr/                 # Architecture decisions
│   └── superpowers/         # Feature map, designs, plans
├── proxy.conf.json          # ng serve → local Worker
├── PLAN.md                  # This file
└── angular.json
```

## Database Schema

### Current Tables

| Table   | Purpose                                     |
|---------|---------------------------------------------|
| `users` | Accounts: username, email, password hash    |

### Planned Tables

Each piece of the feature map designs its own tables. Piece 1 adds `games`, `game_links`, `placeholder_games` and the sync tables. Piece 3 adds `plays`, `guests`, `ratings` and `play_photos`; the photos themselves are in the R2 bucket `bg-tracker-photos`. Piece 5 adds `game_nights`, `night_people` and `night_games`.

## API Design

### Auth Endpoints

| Method | Endpoint             | Description                    |
|--------|----------------------|--------------------------------|
| POST   | `/api/auth/register` | Create account, returns JWT    |
| POST   | `/api/auth/login`    | Log in, returns JWT            |
| POST   | `/api/auth/forgot-password` | Email a password reset link |
| POST   | `/api/auth/reset-password`  | Set a new password with the link's token |
| GET    | `/api/auth/me`       | Current user                   |
| GET    | `/api/health`        | Health check                   |

Piece 3 adds `PUT` and `GET /api/photos/:id` for play photos. Piece 5 adds `GET /api/nights`. Endpoints for later features are defined in each piece's design.

## Implementation Phases

The features and their build order now live in the feature map:
[`docs/superpowers/specs/2026-12-17-feature-map-design.md`](docs/superpowers/specs/2026-12-17-feature-map-design.md).
It replaces the phase list that used to be here. Each numbered piece gets its own design before it is built.

0. Move to Cloudflare
1. Games and offline foundation
2. Collection
3. Logging plays
4. Friends and sharing
5. Game night and picker
6. Custom scoresheets
7. Stats and history
8. Reading scores from a photo

Already in place: the Cloudflare Worker with D1, auth (register, login, JWT), the `users` table, the Angular login page and route guard, and PWA install support.

## Development Workflow

```bash
npm run dev:api            # Worker + local D1 on :8787
npm run dev:web            # ng serve on :4200, proxies /api to :8787
npx ng test                # Frontend tests
npm --prefix server test   # API tests
npm run deploy             # Build the app and deploy the Worker
```

First run: copy `server/.dev.vars.example` to `server/.dev.vars`, then run `npm --prefix server run db:migrate:local`.

### Database

1. Add the next numbered SQL file in `server/migrations/`.
2. Apply it with `npm --prefix server run db:migrate:local`, and with `db:migrate:remote` when deploying.

## Documentation

- **Frontend:** [`src/CLAUDE.md`](src/CLAUDE.md)
- **Worker and API:** [`server/CLAUDE.md`](server/CLAUDE.md)
- **Decisions:** [`docs/adr/`](docs/adr/)
- **Feature map and designs:** [`docs/superpowers/specs/`](docs/superpowers/specs/)
