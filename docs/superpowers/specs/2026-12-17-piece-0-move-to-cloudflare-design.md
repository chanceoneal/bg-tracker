# Piece 0: move to Cloudflare

**Date:** 2026-12-17
**Status:** Draft for approval
**Decisions:** [ADR 0001](../../adr/0001-run-everything-on-cloudflare.md) · **Feature map:** [2026-12-17-feature-map-design.md](2026-12-17-feature-map-design.md)

## Intent

Move BgTracker onto Cloudflare before building any feature, while the server is still small enough that a rewrite is cheap. When this piece is done, the app does exactly what it does today (register, log in, see the home page, switch themes, install to the home screen), but it runs on one Cloudflare Worker and can be opened from a phone.

## Goals

- The app and its API are live on Cloudflare at **https://bg.chanceoneal.dev**, reachable from a phone.
- **Accounts start fresh.** Existing Supabase accounts are test accounts and are not carried over. Nothing is migrated.
- Register, log in and `GET /api/auth/me` behave as they do today, backed by D1 and logins the Worker handles itself.
- Local development runs the real Worker and D1 locally, with live reload for the frontend.
- No Fastify, Supabase or Supabase Auth code or dependencies remain.

## Non-goals

- New features. Pieces 1 and later add them.
- Password reset, email verification or invites.
- Refresh tokens. Login tokens stay as they are today, valid for 7 days.
- Automated deployment (CI). Deploys run from the command line for now.
- Moving accounts or data from Supabase.
- Offline login behaviour. Piece 1 handles an expired login while offline.

## Anti-goals

- Passwords stored in any way that could be reversed, or a login that tells an attacker whether an email is registered through its error message or timing.
- A production Worker that starts with a missing or public JWT secret. The current server refuses this, and the Worker must keep refusing it.
- Breaking the installed PWA. The service worker must never cache or intercept `/api/*` responses.

## Constraints

- The Cloudflare free plan is enough. Nothing in this piece needs a paid plan.
- PBKDF2 in Workers WebCrypto is capped at 100,000 iterations.
- The Angular build budget is 1 MB for initial files.

## Approaches

The approach was chosen in [ADR 0001](../../adr/0001-run-everything-on-cloudflare.md): everything on Cloudflare (chosen); Workers and Hono with Supabase kept through Hyperdrive; or only the frontend on Cloudflare with Fastify on a Node host. The owner picked everything on Cloudflare.

Within that choice, there were two ways to serve the app:

- **One Worker serving the static app and the API (chosen).** Same origin, so there is no CORS and no hard-coded API address, and it is one thing to deploy.
- A Pages project for the app plus a separate API Worker. It splits deploys and needs CORS or routing rules, with no benefit for an app this size.

## Design

### Layout

The monorepo stays. `server/` is rewritten in place as the Worker:

```
server/
├── wrangler.jsonc        # Worker config: assets, D1, rate limiter, vars
├── migrations/           # D1 migrations (wrangler d1 migrations)
│   └── 0001_users.sql
├── src/
│   ├── index.ts          # Hono app; exports the Worker
│   ├── env.ts            # Typed bindings, JWT secret check
│   ├── auth/
│   │   ├── routes.ts     # /api/auth/*
│   │   ├── password.ts   # PBKDF2 hash and verify
│   │   └── service.ts    # register, login, getMe against D1
│   └── middleware/
│       └── authenticate.ts
├── test/                 # Vitest with @cloudflare/vitest-pool-workers
├── .dev.vars.example     # Local secrets template (replaces .env.example)
└── package.json
```

`database/migrations/` (Supabase SQL) is deleted, replaced by `server/migrations/`.

### Serving

- `wrangler.jsonc` sets `assets.directory` to the Angular build output (`dist/bg-tracker/browser`) with `not_found_handling: "single-page-application"`, so deep links such as `/home` load the app.
- `assets.run_worker_first: ["/api/*"]`, so API routes always reach Hono and never fall back to `index.html`.
- `ngsw-config.json` gets `navigationUrls` that exclude `/api/**`. It has no `dataGroups` for the API.

### Database (D1)

`0001_users.sql`:

| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | UUID |
| `username` | TEXT UNIQUE NOT NULL | 2–30 characters, as today |
| `email` | TEXT UNIQUE NOT NULL | Stored lowercased |
| `password_hash` | TEXT NOT NULL | See below |
| `avatar_url` | TEXT | Nullable |
| `created_at` | TEXT NOT NULL | ISO 8601 UTC |
| `updated_at` | TEXT NOT NULL | ISO 8601 UTC |

Columns are snake_case in the database and camelCase in the API, as today.

### Logins

- **Password hashing:** PBKDF2-HMAC-SHA256 with 100,000 iterations, a 16-byte random salt and a 32-byte key, stored as `pbkdf2_sha256$100000$<salt b64>$<hash b64>`. Because the iteration count is stored with each hash, it can be raised later. Hashes are compared in constant time.
- **Login with an unknown email** still runs one PBKDF2 verify against a dummy hash, so response time doesn't reveal which emails exist. The error is always "Invalid email or password".
- **Tokens:** HS256 JWTs from `hono/jwt`, signed with the `JWT_SECRET` Worker secret. Payload `{ userId, email, username, exp }`. Expiry 7 days, set by `JWT_EXPIRES_IN` (default `7d`), as today.
- **Secret check:** the Worker refuses every request with a 500, and logs why, if `JWT_SECRET` is missing or one of the public placeholder values while `ENVIRONMENT` is `production`. This keeps today's guarantee. Workers have no startup step, so the check runs on first use. Static files are served before the Worker runs, so the app itself still loads. Its API calls fail until the secret is fixed.
- **Rate limiting:** Cloudflare's Workers Rate Limiting binding on `POST /api/auth/login` and `POST /api/auth/register`, keyed by client IP: 10 requests per 60 seconds. Over the limit, the API returns 429.

### API (unchanged shape)

| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | `/api/auth/register` | No | 201 `{ token, user }`; 409 if the email or username is taken |
| POST | `/api/auth/login` | No | `{ token, user }`; 401 on bad credentials |
| GET | `/api/auth/me` | Yes | `{ user }` |
| GET | `/api/health` | No | `{ status: "ok" }` |

`user` is `{ id, username, email, avatarUrl, createdAt }`. The only change from today is that `supabaseAuthId` is dropped. Request validation keeps today's rules (email format, password at least 6 characters, username 2–30 characters), using Hono's validator with a small schema library (`@hono/standard-validator` with Valibot) *(builder's choice of library)*. Errors use the existing `{ error: string }` shape.

### Frontend changes

- `auth.service.ts` uses relative `/api/auth` instead of `http://localhost:3000/api/auth`.
- `proxy.conf.json` sends `/api` to `http://localhost:8787` during `ng serve`, and `angular.json` points `serve` at it.

### Local development and deploy

- **Local:** `npm run dev` in `server/` runs `wrangler dev` with local D1 on port 8787. `ng serve` on port 4200 proxies `/api` to it. Root scripts: `npm run dev:api` and `npm run dev:web`.
- **Database:** `npm run db:migrate:local` and `npm run db:migrate:remote` wrap `wrangler d1 migrations apply`.
- **Deploy:** `npm run deploy` at the root builds Angular in production mode, then runs `wrangler deploy` from `server/`.
- **Address:** `wrangler.jsonc` attaches the Worker to `bg.chanceoneal.dev` as a Custom Domain (`routes: [{ pattern: "bg.chanceoneal.dev", custom_domain: true }]`), so Cloudflare creates the DNS record and certificate. This needs the `chanceoneal.dev` zone in the same Cloudflare account. Check that before the first deploy. The `workers.dev` address is turned off (`workers_dev: false`), so the app has one address.
- **Secrets:** `JWT_SECRET` set with `wrangler secret put` in production, and in `server/.dev.vars` locally (git-ignored).
- **Logs:** Workers Observability turned on in `wrangler.jsonc`. API logs are plain `console` JSON objects.

### Tests

- **API:** Vitest with `@cloudflare/vitest-pool-workers` against a local D1 with migrations applied. Covers register (success, duplicate email, duplicate username, validation), login (success, wrong password, unknown email), `me` (valid, missing or expired token), the secret check in production mode, and rate limiting.
- **Password:** unit tests for hash and verify round-trips, a wrong password, and parsing the stored format.
- **Frontend:** the existing Vitest tests keep passing.

### Docs

- Rewrite `server/CLAUDE.md` for the Worker.
- Update `PLAN.md`: tech stack, architecture diagram, project structure, database and development workflow.
- Update the Postman collection's base URL and auth requests, or delete it if it is stale *(builder's call after looking)*.

## Left to the builder

- Hono middleware layout and file names, within the layout above.
- Which validation library to use, if Valibot doesn't fit.
- Exact `compatibility_date` and flags in `wrangler.jsonc`.

## Done when

- `npm run deploy` publishes the app. On a phone, https://bg.chanceoneal.dev installs as a PWA, and register, log in, home and logout work.
- All API and frontend tests pass locally.
- No Supabase or Fastify packages, code or environment variables remain.
