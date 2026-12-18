# BgTracker server

One Cloudflare Worker serves the Angular build as static assets and the API under `/api/*` (Hono, D1). Why Cloudflare: `docs/adr/0001-run-everything-on-cloudflare.md`. Scripts: `package.json`. Bindings and vars: `wrangler.jsonc`.

## Request flow

Static files are served before the Worker runs. `assets.run_worker_first: ["/api/*", "/img/*"]` sends API and image paths to Hono, and every other unknown path falls back to `index.html`. Inside Hono:

1. `assertJwtSecret` runs on every API request. In production a missing or public `JWT_SECRET` gives 500 `Server misconfigured`, while the static app still loads.
2. Then the route. Protected routes use the `authenticate` middleware, which puts the token payload in `c.get('user')`.
3. Expected failures throw `ApiError(message, status)`. `onError` turns them into `{ error }`. Everything else is logged and becomes a 500.

Every error response is JSON `{ "error": string }`, including validation (400), rate limits (429) and unknown API paths (404).

## Logins

- Passwords: PBKDF2-SHA256, stored as `pbkdf2_sha256$<iterations>$<salt>$<hash>`. Workers WebCrypto caps PBKDF2 at 100,000 iterations, so that is the count. `verifyPassword` returns `false` for any malformed hash and never throws.
- An unknown email still checks against `DUMMY_HASH`, so login timing doesn't reveal which emails exist. Keep the single error message `Invalid email or password`.
- Tokens: HS256 JWTs via `hono/jwt`, payload `{ userId, email, username, exp }`, lifetime `JWT_EXPIRES_IN` (default `7d`). Pass `'HS256'` to every `verify` call.
- `AUTH_LIMITER` allows 10 login or register requests per minute per `cf-connecting-ip`. It runs before validation, so malformed requests count too.
- Emails are stored lowercased. Columns are snake_case in D1, and fields are camelCase in the API.

## Local development

- `server/.dev.vars` holds local secrets (copy `.dev.vars.example`). Set the production secret with `wrangler secret put JWT_SECRET`.
- Migrations live in `migrations/`. Apply them with `npm run db:migrate:local` or `db:migrate:remote`, and add new ones as the next numbered file.
- Run `npm run dev:api` and `npm run dev:web` from the repo root. `ng serve` proxies `/api` to the Worker on port 8787.

## Tests

- Vitest 4 with `@cloudflare/vitest-plugin`, running inside the Workers runtime with local D1. Migrations are applied in `test/apply-migrations.ts`.
- Import `env` and `exports` from `cloudflare:workers`. `test/helpers.ts` has `api()` for calling the Worker and `registerUser()` for setting up users.
- The rate limiter is shared across tests. Give each request its own `cf-connecting-ip`, which `jsonPost` does by default.
- Binding types for tests come from `test/env.d.ts`, which augments `Cloudflare.Env`. `skipLibCheck` hides errors in `.d.ts` files, so after editing one, confirm `env.DB` still type-checks in a test.
- TypeScript is pinned to 5.9 to match the frontend.
