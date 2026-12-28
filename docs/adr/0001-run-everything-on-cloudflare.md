# Run everything on Cloudflare

**Date:** 2026-12-17
**Status:** Accepted. Supersedes the Fastify, Supabase and Supabase Auth choices in `PLAN.md`.

## Context

BgTracker is for the owner and their friends: a handful of users, used mostly on game nights. The owner wants as much of it on Cloudflare as possible.

When this was decided, the server had three login routes and one `users` table. Fastify was not supported on Cloudflare Workers: Cloudflare's 2025 Node.js work added Express and Koa and named Fastify as a later goal. Supabase's free plan reportedly pauses a project after a week without use, which a game-night app could hit between sessions. That report came from a secondary source and was not confirmed.

## Decision

Everything runs on Cloudflare:

- **One Worker** serves the Angular app as static assets and the API under `/api/*`, from the same origin.
- **The API is written with Hono**, replacing Fastify.
- **D1** (SQLite) replaces Supabase Postgres.
- **R2** stores photos, from piece 3 on.
- **Cron Triggers** run scheduled jobs, such as refreshing BoardGameGeek data.
- **The Worker handles logins itself**, replacing Supabase Auth: it hashes passwords with WebCrypto PBKDF2 and signs JWTs.

## Options considered

1. **Everything on Cloudflare (chosen).** One platform, a free plan that covers a handful of users, and no pausing. SQLite suits the sync layer's numbered change log (ADR 0002). The cost is rewriting a small API and owning password storage.
2. **Workers and Hono, keeping Supabase through Hyperdrive.** Keeps the database and Supabase Auth, but spans two platforms, keeps the possible pause, and adds Hyperdrive's daily free-plan limits.
3. **Only the frontend and photos on Cloudflare, with Fastify on a Node host.** No rewrite, but it is the least Cloudflare of the three and spreads the app across three platforms.

## Consequences

- The API is rewritten before any new feature is built: piece 0 in the feature map.
- BgTracker stores password hashes itself. PBKDF2 in Workers is capped at 100,000 iterations, so the login endpoints are rate-limited too.
- Password reset emails go through Resend, the one part outside Cloudflare *(added 2026-12-27)*. Cloudflare's own email sending needs the Workers Paid plan to reach addresses that aren't verified in the account.
- D1's free plan allows 500 MB per database. That is ample for users, games and plays. Photos go to R2, not D1.
- Serving the app and the API from one origin removes the need for CORS and for a hard-coded API address.
