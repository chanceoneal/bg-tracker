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

| Layer      | Technology                                  |
|------------|---------------------------------------------|
| Frontend   | Angular 21, Tailwind CSS 4, Signals         |
| Backend    | Node.js, Fastify 5, TypeScript              |
| Database   | PostgreSQL (via Supabase)                   |
| Auth       | Supabase Auth (admin API) + custom JWT      |
| Icons      | FontAwesome                                 |
| Testing    | Vitest (frontend), Fastify inject (backend) |

## Architecture

```
┌─────────────────────────────────────────────────────┐
│                  Angular 21 (Frontend)               │
│  Tailwind CSS 4 │ FontAwesome │ Angular Signals     │
│  Standalone components │ Router │ HttpClient         │
└────────────────────────┬────────────────────────────┘
                         │ HTTP (REST, JSON)
                         │ Authorization: Bearer <JWT>
┌────────────────────────▼────────────────────────────┐
│              Fastify 5 (Backend API)                 │
│  CORS │ JWT auth │ JSON Schema validation           │
│  Plugin-based architecture (supabase, auth)          │
│  Service layer for business logic                   │
└────────────────────────┬────────────────────────────┘
                         │ Supabase client (service role)
┌────────────────────────▼────────────────────────────┐
│              Supabase (PostgreSQL)                   │
│  users │ games │ collections │ plays │ friendships   │
│  Row Level Security │ Realtime subscriptions         │
└─────────────────────────────────────────────────────┘
```

### Key Decisions

- **Monorepo** — frontend (`src/`) and backend (`server/`) in one repo
- **API-owned auth** — frontend only talks to our backend; backend manages Supabase Auth and issues custom JWTs
- **Service role key** — backend uses Supabase service role key (bypasses RLS); authorization handled at the application level
- **No ORM** — direct Supabase client queries with TypeScript types
- **Plugin architecture** — Fastify plugins for cross-cutting concerns (supabase client, JWT auth)

## Project Structure

```
bg-tracker/
├── src/                          # Angular frontend
│   ├── app/
│   │   ├── auth/                 # Login, register components
│   │   ├── collection/           # Game collection views
│   │   ├── plays/                # Play logging & history
│   │   ├── search/               # BoardGameGeek search
│   │   ├── friends/              # Social features
│   │   ├── dashboard/            # Stats overview
│   │   ├── services/             # API client services
│   │   ├── home/                 # Landing page
│   │   ├── theme-toggle/         # Dark/light mode toggle
│   │   ├── app.ts                # Root component
│   │   ├── app.routes.ts         # Route definitions
│   │   └── app.config.ts         # App configuration
│   ├── styles.css                # Global styles
│   ├── index.html
│   └── main.ts
│
├── server/                       # Fastify backend
│   ├── src/
│   │   ├── index.ts              # Entry point
│   │   ├── app.ts                # App builder
│   │   ├── config.ts             # Env config
│   │   ├── types/                # Shared types
│   │   ├── plugins/              # Supabase, JWT auth
│   │   ├── services/             # Business logic
│   │   └── routes/               # API endpoints
│   ├── CLAUDE.md                 # Detailed backend docs
│   ├── package.json
│   └── tsconfig.json
│
├── database/
│   └── migrations/               # SQL migrations (run in Supabase)
│
├── PLAN.md                       # This file
├── angular.json
├── package.json
└── tailwind.config.js
```

## Database Schema

### Current Tables

| Table        | Purpose                                    |
|---------------|--------------------------------------------|
| `users`       | User profiles (linked to Supabase Auth)    |

### Planned Tables

| Table          | Purpose                                       |
|----------------|-----------------------------------------------|
| `games`        | Cached BoardGameGeek game metadata            |
| `collections`  | User's game collection (owned/wishlist)       |
| `plays`        | Logged plays with date, duration, notes       |
| `play_players` | Players in each play (linked or guest)        |
| `friendships`  | Friend connections (pending/accepted)         |

See `database/migrations/` for SQL migrations.

## API Design

### Auth Endpoints

| Method | Endpoint             | Description              |
|--------|----------------------|--------------------------|
| POST   | `/api/auth/register` | Create account           |
| POST   | `/api/auth/login`    | Login                    |
| GET    | `/api/auth/me`       | Get current user         |

### Planned Endpoints

| Method | Endpoint              | Description                    |
|--------|-----------------------|--------------------------------|
| GET    | `/api/games/search`   | Search BoardGameGeek           |
| GET    | `/api/games/:bggId`   | Get game details               |
| GET    | `/api/collection`     | List user's collection         |
| POST   | `/api/collection`     | Add game to collection         |
| GET    | `/api/plays`          | List plays                    |
| POST   | `/api/plays`          | Log a play                    |
| GET    | `/api/friends`        | List friends                  |
| POST   | `/api/friends/request`| Send friend request           |
| GET    | `/api/stats/summary`  | Dashboard stats               |

## Implementation Phases

### Phase 1: Foundation (Current)
- [x] Backend scaffolding (Fastify + TypeScript)
- [x] Supabase integration
- [x] Auth system (register, login, JWT)
- [x] Database migration for `users` table
- [ ] Angular auth components (login/register forms)
- [ ] Angular auth service (API client, token storage)
- [ ] Angular route guards

### Phase 2: BoardGameGeek Integration
- [ ] BGG API service (search + game details)
- [ ] Game caching layer (store BGG data in `games` table)
- [ ] Search UI component
- [ ] Game detail page

### Phase 3: Collection
- [ ] Collection CRUD endpoints
- [ ] Collection views (grid/list)
- [ ] Add/remove games from collection

### Phase 4: Play Logging
- [ ] Play CRUD endpoints
- [ ] Play form (date, players, scores, duration)
- [ ] Play history view

### Phase 5: Social
- [ ] Friendship endpoints
- [ ] Friend request flow
- [ ] Tag friends in plays
- [ ] Activity feed

### Phase 6: Polish
- [ ] Dashboard with stats
- [ ] Charts and visualizations
- [ ] UI/UX refinements
- [ ] E2E tests

## Development Workflow

### Frontend
```bash
ng serve          # Dev server on :4200
ng test           # Run unit tests (Vitest)
ng build          # Production build
```

### Backend
```bash
cd server
npm run dev       # Dev server on :3000 (hot reload)
npm run typecheck # Type-check
```

### Database
1. Write migration in `database/migrations/`
2. Run in Supabase SQL editor
3. Update types in `server/src/types/`

## Documentation

- **Frontend details:** See [`src/CLAUDE.md`](src/CLAUDE.md) for Angular UI architecture, component patterns, and styling conventions
- **Backend details:** See [`server/CLAUDE.md`](server/CLAUDE.md) for backend architecture, conventions, and patterns
- **Database migrations:** See `database/migrations/`
- **API docs:** This file (endpoints table above)
