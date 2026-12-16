# BgTracker Server

Backend API for BgTracker — a board game tracking app. Built with Fastify, Supabase (PostgreSQL), and JWT authentication.

## Tech Stack

- **Runtime:** Node.js (ESM)
- **Framework:** Fastify 5
- **Database:** PostgreSQL via Supabase
- **Auth:** Supabase Auth (admin API) + custom JWT tokens
- **Validation:** Fastify JSON Schema
- **Language:** TypeScript 5

## Commands

```bash
npm run dev       # Start dev server with hot reload (tsx watch)
npm run build     # Compile TypeScript to dist/
npm start         # Run compiled server
npm run typecheck # Type-check without emitting
```

## Project Structure

```
server/
├── src/
│   ├── index.ts              # Entry point — builds app and starts listening
│   ├── app.ts                # Fastify app builder — CORS, plugins, routes, error handling
│   ├── config.ts             # Environment variable parsing (dotenv)
│   ├── types/
│   │   └── index.ts          # Shared types: User, RegisterInput, LoginInput, AuthError
│   ├── plugins/
│   │   ├── supabase.ts       # Decorates fastify.supabase (SupabaseClient)
│   │   └── auth.ts           # Registers @fastify/jwt, decorates fastify.authenticate
│   ├── services/
│   │   └── auth.service.ts   # Auth business logic: register, login, getMe
│   └── routes/
│       ├── auth.ts           # POST /api/auth/register, POST /api/auth/login, GET /api/auth/me
│       └── index.ts          # Route aggregator — registers all route plugins + health check
├── package.json
├── tsconfig.json
├── .env                      # Local environment variables (git-ignored)
└── .env.example              # Template for .env

database/
└── migrations/
    └── 001_create_users_table.sql   # Run in Supabase SQL editor
```

## Architecture

### Request Lifecycle

```
Request → CORS → JWT verify (if protected) → Route handler → Service → Supabase → Response
```

### Auth Flow (Approach B — API-owned auth)

1. **Register:** `POST /api/auth/register` → `AuthService.register()` → `supabase.auth.admin.createUser()` → insert into `users` table → issue JWT
2. **Login:** `POST /api/auth/login` → `AuthService.login()` → `supabase.auth.signInWithPassword()` → fetch from `users` table → issue JWT
3. **Authenticated requests:** Client sends `Authorization: Bearer <token>` → `fastify.authenticate` preHandler verifies JWT → `request.user` available in handler

### Key Patterns

- **Plugins** use `fastify-plugin` (`fp`) to share context across the app
- **Services** are plain classes instantiated per-route with `fastify.supabase` injected
- **Validation** uses Fastify's built-in JSON Schema — schemas defined inline in route files
- **Errors** use `AuthError` class with `statusCode` — caught in route handlers and the global error handler
- **Type augmentation** via `declare module 'fastify'` and `declare module '@fastify/jwt'`

### Database

- **Supabase** provides PostgreSQL with Row Level Security (RLS)
- The backend uses the **service role key** which bypasses RLS — authorization is handled at the application level
- Migrations are SQL files run manually in the Supabase SQL editor

## API Endpoints

| Method | Endpoint                | Auth | Description                        |
|--------|-------------------------|------|------------------------------------|
| POST   | `/api/auth/register`    | No   | Create account, returns JWT        |
| POST   | `/api/auth/login`       | No   | Login, returns JWT                 |
| GET    | `/api/auth/me`          | Yes  | Get current user profile           |
| GET    | `/api/health`           | No   | Health check                       |

### Auth Response Format

```json
{
  "token": "<jwt>",
  "user": {
    "id": "uuid",
    "supabaseAuthId": "uuid",
    "username": "string",
    "email": "string",
    "avatarUrl": "string | null",
    "createdAt": "ISO8601"
  }
}
```

## Environment Variables

| Variable                     | Required | Description                              |
|------------------------------|----------|------------------------------------------|
| `PORT`                       | No       | Server port (default: 3000)              |
| `HOST`                       | No       | Server host (default: 0.0.0.0)           |
| `SUPABASE_URL`               | Yes      | Supabase project URL                     |
| `SUPABASE_ANON_KEY`          | Yes      | Supabase public/anon key                 |
| `SUPABASE_SERVICE_ROLE_KEY`  | Yes      | Supabase service role key (server-only)  |
| `JWT_SECRET`                 | Yes      | Secret for signing JWTs. With `NODE_ENV=production` (set by `npm start`), the server won't start if it's missing or a placeholder |
| `JWT_EXPIRES_IN`             | No       | JWT expiry (default: 7d)                 |
| `CORS_ORIGIN`                | No       | Allowed CORS origin (default: localhost:4200) |

## Conventions

- **ESM modules** — all imports use `.js` extension (TypeScript ESM convention)
- **Strict TypeScript** — `strict: true` in tsconfig
- **No ORM** — direct Supabase client queries (SQL via Supabase's query builder)
- **Service classes** — business logic lives in service classes, not route handlers
- **Inline schemas** — validation schemas defined alongside routes, not in separate files
- **Error handling** — `AuthError` for expected errors, Fastify's error handler for the rest
