# Piece 0: Move to Cloudflare Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the Fastify + Supabase server with one Cloudflare Worker (Hono + D1) that serves the Angular app and the same login API at https://bg.chanceoneal.dev.

**Architecture:** `server/` is rewritten in place as a Worker. Static files are served by Workers static assets (single-page-app fallback), and `/api/*` always runs the Hono app first. Logins are handled in the Worker: PBKDF2 password hashes in D1, HS256 JWTs, and a rate-limit binding on login and register.

**Tech Stack:** Cloudflare Workers, wrangler 4, Hono 5, D1, Workers Rate Limiting, Valibot with `@hono/standard-validator`, Vitest 4 with `@cloudflare/vitest-pool-workers` 0.23, Angular 21.

**Spec:** `docs/superpowers/specs/2026-12-17-piece-0-move-to-cloudflare-design.md`. Decision record: `docs/adr/0001-run-everything-on-cloudflare.md`.

## Global Constraints

- Server tests use `vitest@^4.1` (the pool's peer range), not Vitest 5.
- PBKDF2-HMAC-SHA256, **100000** iterations, 16-byte salt, 32-byte key, stored as `pbkdf2_sha256$100000$<salt b64>$<hash b64>`.
- JWT: HS256, payload `{ userId, email, username, exp }`, expiry from `JWT_EXPIRES_IN`, default `7d`. Every `verify` call passes `'HS256'` explicitly.
- Public JWT secrets refused in production: `dev-secret-change-in-production`, `your-jwt-secret-change-in-production`, or empty or missing.
- Rate limit: 10 requests per 60 seconds per client IP (`cf-connecting-ip`) on `POST /api/auth/login` and `POST /api/auth/register`. Over the limit, return 429.
- Validation: email format, password at least 6 characters, username 2–30 characters. Emails are stored lowercased.
- Errors are always JSON `{ "error": string }`. Bad login error text: `Invalid email or password`.
- API `user` shape: `{ id, username, email, avatarUrl, createdAt }`. There is no `supabaseAuthId`.
- DB columns are snake_case. API fields are camelCase. Timestamps are ISO 8601 UTC strings.
- ESM, strict TypeScript, and `.js` extensions on relative imports, as today.
- Production address: `bg.chanceoneal.dev` as a Custom Domain, with `workers_dev: false`.
- No Fastify, Supabase, `dotenv` or `pino` packages remain.

## Review Focus

1. **Email case.** Registering `Sam@Example.com` and then logging in with `sam@example.com` must work, and registering `SAM@example.com` again must give 409 (Task 4 test).
2. **Hostile or broken tokens.** A missing `Bearer` prefix, a token signed with another secret, a token with `alg: none`, and an expired token all give 401, not 500 (Task 3 test).
3. **A broken stored hash.** A malformed `password_hash`, or one claiming more than 100000 iterations, makes verify return `false`. It must not throw and cause a 500 (Task 2 test).
4. **Bad request bodies.** Invalid JSON, or extra fields, give 400 with `{ error }` (Task 4 test).
5. **Deep links and API 404s in the built app.** Refreshing `/home` serves the app, while `/api/nope` returns a JSON 404, never `index.html` (Task 5 verification).

---

## File Structure

```
server/
├── package.json            # replaced: wrangler, hono, valibot, vitest 4, pool-workers
├── tsconfig.json           # replaced: Workers types, no emit
├── wrangler.jsonc          # new: assets, D1, rate limiter, vars, observability, routes
├── vitest.config.ts        # new
├── .dev.vars.example       # new (replaces .env.example)
├── migrations/0001_users.sql
├── src/
│   ├── index.ts            # Hono app + Worker export
│   ├── env.ts              # Env type, assertJwtSecret
│   ├── errors.ts           # ApiError, onError handler
│   ├── auth/password.ts    # hashPassword, verifyPassword
│   ├── auth/tokens.ts      # parseDuration, signToken, verifyToken
│   ├── auth/service.ts     # AuthService (D1)
│   ├── auth/routes.ts      # /api/auth/*
│   ├── auth/schemas.ts     # Valibot schemas
│   └── middleware/authenticate.ts
└── test/
    ├── env.d.ts            # cloudflare:test typing
    ├── apply-migrations.ts # setup file
    ├── helpers.ts          # api(), registerUser()
    ├── health.test.ts
    ├── password.test.ts
    ├── tokens.test.ts
    └── auth.test.ts
```

Deleted: `server/src/{app.ts,config.ts,index.ts,plugins/,routes/,services/,types/}`, `server/.env.example`, `database/`.
Frontend: `src/app/services/auth.service.ts`, new `src/app/services/auth.service.spec.ts`, new `proxy.conf.json`, `angular.json`, `ngsw-config.json`, root `package.json`, `.gitignore`.

---

### Task 1: Worker scaffold with health check

**Files:**
- Delete: the old `server/src/*` files listed above, `server/.env.example`, `server/package-lock.json`, `server/node_modules/`, `server/dist/`
- Create: `server/package.json`, `server/tsconfig.json`, `server/wrangler.jsonc`, `server/vitest.config.ts`, `server/.dev.vars.example`, `server/src/index.ts`, `server/src/env.ts`, `server/src/errors.ts`, `server/test/env.d.ts`, `server/test/helpers.ts`, `server/test/health.test.ts`
- Modify: `.gitignore` (add `.wrangler/`, `server/.dev.vars`)

**Interfaces:**
- Produces:
  - `type Env = { DB: D1Database; ASSETS: Fetcher; AUTH_LIMITER: RateLimit; JWT_SECRET?: string; JWT_EXPIRES_IN?: string; ENVIRONMENT: 'development' | 'test' | 'production' }` in `env.ts`.
  - `type AppEnv = { Bindings: Env; Variables: { user: TokenPayload } }`. Declare `TokenPayload` in `env.ts` as `{ userId: string; email: string; username: string; exp: number }`.
  - `class ApiError extends Error { constructor(message: string, public status: ContentfulStatusCode) }` and `onError(err, c): Response` in `errors.ts`. `ApiError` maps to `{ error: message }` with its status. Hono `HTTPException` maps to its status with `{ error: err.message }`. Anything else is logged with `console.error` and gives 500 `{ error: 'Internal server error' }`.
  - `app: Hono<AppEnv>` exported as `export default app` from `index.ts`, with routes mounted under `/api`.
  - `api(path: string, init?: RequestInit): Promise<Response>` in `test/helpers.ts`, which calls the Worker through the pool's integration fetch (`SELF` or `exports.default`, whichever pool 0.23 provides) with base `https://bg.test`.

- [ ] **Step 1: Replace `server/package.json`**

```json
{
  "name": "bg-tracker-server",
  "private": true,
  "type": "module",
  "scripts": {
    "predev": "mkdir -p ../dist/bg-tracker/browser",
    "dev": "wrangler dev --port 8787",
    "deploy": "wrangler deploy",
    "test": "vitest run",
    "typecheck": "tsc --noEmit",
    "db:migrate:local": "wrangler d1 migrations apply bg-tracker --local",
    "db:migrate:remote": "wrangler d1 migrations apply bg-tracker --remote",
    "types": "wrangler types"
  }
}
```

Then install: `npm --prefix server i hono valibot @hono/standard-validator` and `npm --prefix server i -D wrangler @cloudflare/vitest-pool-workers vitest@^4.1 @vitest/runner@^4.1 @vitest/snapshot@^4.1 @cloudflare/workers-types typescript`.

- [ ] **Step 2: Write `server/wrangler.jsonc`**

```jsonc
{
  "$schema": "node_modules/wrangler/config-schema.json",
  "name": "bg-tracker",
  "main": "src/index.ts",
  "compatibility_date": "2026-12-01",
  "compatibility_flags": ["nodejs_compat"],
  "workers_dev": false,
  "routes": [{ "pattern": "bg.chanceoneal.dev", "custom_domain": true }],
  "assets": {
    "directory": "../dist/bg-tracker/browser",
    "binding": "ASSETS",
    "not_found_handling": "single-page-application",
    "run_worker_first": ["/api/*"]
  },
  "d1_databases": [
    { "binding": "DB", "database_name": "bg-tracker", "database_id": "00000000-0000-0000-0000-000000000000", "migrations_dir": "migrations" }
  ],
  "ratelimits": [
    { "name": "AUTH_LIMITER", "namespace_id": "1001", "simple": { "limit": 10, "period": 60 } }
  ],
  "vars": { "ENVIRONMENT": "production", "JWT_EXPIRES_IN": "7d" },
  "observability": { "enabled": true }
}
```

The `database_id` is a placeholder until Task 6. Local D1 does not need a real one.

`server/.dev.vars.example`:
```
ENVIRONMENT=development
JWT_SECRET=dev-secret-change-in-production
```

- [ ] **Step 3: Write `server/tsconfig.json` and `server/vitest.config.ts`**

tsconfig: `target`/`module` `ES2022`, `moduleResolution` `bundler`, `strict`, `noEmit`, `types: ["@cloudflare/workers-types", "@cloudflare/vitest-pool-workers"]`, include `src` and `test`.

vitest config: set up the Workers pool as `@cloudflare/vitest-pool-workers` 0.23's README describes, with:
- the Worker entry `./src/index.ts`
- the wrangler config `./wrangler.jsonc`
- Miniflare bindings `{ ENVIRONMENT: 'test', JWT_SECRET: 'test-secret-0123456789abcdef', TEST_MIGRATIONS: await readD1Migrations('./migrations') }`
- the setup file `./test/apply-migrations.ts`, created in Task 4. Until then, create it empty.

- [ ] **Step 4: Write the failing test `server/test/health.test.ts`**

```ts
it('GET /api/health returns ok', async () => {
  const res = await api('/api/health');
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ status: 'ok' });
});

it('unknown API path returns JSON 404', async () => {
  const res = await api('/api/nope');
  expect(res.status).toBe(404);
  expect(await res.json()).toEqual({ error: 'Not found' });
});
```

- [ ] **Step 5: Run it to see it fail**

Run: `npm --prefix server test`
Expected: FAIL, because `src/index.ts` has no routes yet.

- [ ] **Step 6: Implement `index.ts`, `env.ts` and `errors.ts`**

Hono app with `basePath('/api')`, `GET /health` returning `{ status: 'ok' }`, `notFound` returning 404 `{ error: 'Not found' }`, and `onError` set to the handler from `errors.ts`.

- [ ] **Step 7: Run the tests and typecheck**

Run: `npm --prefix server test && npm --prefix server run typecheck`
Expected: 2 tests pass, and typecheck shows no errors.

- [ ] **Step 8: Commit**

```bash
git add -A server .gitignore
git commit -m "Replace the Fastify server with a Hono Worker scaffold"
```

---

### Task 2: Password hashing

**Files:**
- Create: `server/src/auth/password.ts`, `server/test/password.test.ts`

**Interfaces:**
- Produces:
  - `hashPassword(password: string): Promise<string>`
  - `verifyPassword(password: string, stored: string): Promise<boolean>`
  - `DUMMY_HASH: string`, a valid stored hash of a random password, for the unknown-email path.

- [ ] **Step 1: Write the failing tests**

```ts
it('round-trips', async () => {
  const h = await hashPassword('hunter22');
  expect(h).toMatch(/^pbkdf2_sha256\$100000\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
  expect(await verifyPassword('hunter22', h)).toBe(true);
});
it('rejects a wrong password', async () => {
  expect(await verifyPassword('wrong', await hashPassword('hunter22'))).toBe(false);
});
it('uses a fresh salt each time', async () => {
  expect(await hashPassword('same')).not.toBe(await hashPassword('same'));
});
it.each([
  '', 'garbage', 'pbkdf2_sha256$abc$x$y', 'bcrypt$100000$c2FsdA==$aGFzaA==',
  'pbkdf2_sha256$200000$c2FsdA==$aGFzaA==', 'pbkdf2_sha256$100000$!!!$aGFzaA==',
])('returns false, never throws, for malformed stored hash %s', async (stored) => {
  await expect(verifyPassword('x', stored)).resolves.toBe(false);
});
it('DUMMY_HASH is well-formed', async () => {
  expect(await verifyPassword('anything', DUMMY_HASH)).toBe(false);
  expect(DUMMY_HASH.startsWith('pbkdf2_sha256$100000$')).toBe(true);
});
```

- [ ] **Step 2: Run to see them fail**

Run: `npm --prefix server test -- password`
Expected: FAIL, because the module doesn't exist yet.

- [ ] **Step 3: Implement `password.ts`**

Use WebCrypto `importKey('raw', …, 'PBKDF2')` and `deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256)`, with base64 via `btoa`/`atob`. Reject iteration counts above 100000 or below 1 before deriving. Compare with `crypto.subtle.timingSafeEqual` on equal-length buffers, and return false on any length mismatch. Wrap parsing in try/catch so any failure returns `false`. `DUMMY_HASH` is a constant string produced once by `hashPassword` and pasted in.

- [ ] **Step 4: Run the tests**

Run: `npm --prefix server test -- password`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/auth/password.ts server/test/password.test.ts
git commit -m "Hash passwords with PBKDF2 in the Worker"
```

---

### Task 3: Tokens, secret check and authenticate middleware

**Files:**
- Create: `server/src/auth/tokens.ts`, `server/src/middleware/authenticate.ts`, `server/test/tokens.test.ts`
- Modify: `server/src/env.ts` (add `assertJwtSecret`), `server/src/index.ts` (secret check middleware on all `/api/*`)

**Interfaces:**
- Consumes: `Env`, `AppEnv`, `TokenPayload`, `ApiError` (Task 1).
- Produces:
  - `parseDuration(value: string): number`, which returns seconds and accepts `^\d+[smhd]$`. It throws on anything else.
  - `signToken(user: { id: string; email: string; username: string }, env: Env): Promise<string>`
  - `verifyToken(token: string, env: Env): Promise<TokenPayload | null>`, using `hono/jwt` `verify(token, secret, 'HS256')`. It returns `null` on any failure.
  - `assertJwtSecret(env: Env): string`. It returns the secret. When `env.ENVIRONMENT === 'production'` and the secret is missing, empty or public, it throws `new ApiError('Server misconfigured', 500)` and calls `console.error('JWT_SECRET must be set to a private value in production.')`. Outside production it falls back to `dev-secret-change-in-production`.
  - `authenticate: MiddlewareHandler<AppEnv>`. It reads `Authorization: Bearer <token>`, sets `c.set('user', payload)`, and otherwise throws `ApiError('Unauthorized', 401)`.

- [ ] **Step 1: Write the failing tests**

```ts
it('parseDuration', () => {
  expect(parseDuration('7d')).toBe(604800);
  expect(parseDuration('90m')).toBe(5400);
  expect(() => parseDuration('7 days')).toThrow();
});
it('sign then verify round-trips with exp ~7 days out', async () => {
  const t = await signToken({ id: 'u1', email: 'a@b.co', username: 'sam' }, testEnv);
  const p = await verifyToken(t, testEnv);
  expect(p).toMatchObject({ userId: 'u1', email: 'a@b.co', username: 'sam' });
  expect(p!.exp - Math.floor(Date.now() / 1000)).toBeGreaterThan(604800 - 5);
});
it.each([
  ['other secret', async () => signToken(u, { ...testEnv, JWT_SECRET: 'another-secret-value' })],
  ['alg none', async () => unsignedNoneToken({ userId: 'u1', exp: future })],
  ['expired', async () => sign({ userId: 'u1', email: 'a@b.co', username: 's', exp: past }, testEnv.JWT_SECRET!, 'HS256')],
  ['garbage', async () => 'not.a.jwt'],
])('verifyToken returns null for %s', async (_n, make) => {
  expect(await verifyToken(await make(), testEnv)).toBeNull();
});
it('assertJwtSecret refuses public secrets in production', () => {
  for (const s of [undefined, '', 'dev-secret-change-in-production', 'your-jwt-secret-change-in-production'])
    expect(() => assertJwtSecret({ ...testEnv, ENVIRONMENT: 'production', JWT_SECRET: s })).toThrow('Server misconfigured');
  expect(assertJwtSecret({ ...testEnv, ENVIRONMENT: 'production', JWT_SECRET: 'a-private-secret' })).toBe('a-private-secret');
});
it('GET /api/auth/me without a Bearer token is 401 JSON', async () => {
  for (const h of [{}, { Authorization: 'Token abc' }, { Authorization: 'Bearer not.a.jwt' }]) {
    const res = await api('/api/auth/me', { headers: h });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Unauthorized' });
  }
});
```

`testEnv` is `env` from `cloudflare:test`. `unsignedNoneToken` base64url-encodes `{"alg":"none","typ":"JWT"}`, adds the payload and an empty signature. Put both helpers in `test/helpers.ts`. The `/me` test needs a placeholder `GET /api/auth/me` route behind `authenticate` returning `{ user: c.get('user') }`. Task 4 replaces it.

- [ ] **Step 2: Run to see them fail**

Run: `npm --prefix server test -- tokens`
Expected: FAIL, because the modules don't exist yet.

- [ ] **Step 3: Implement `tokens.ts`, `assertJwtSecret`, `authenticate`, and wire them up in `index.ts`**

In `index.ts`, add `app.use('*', …)`, which calls `assertJwtSecret(c.env)` before every API route (health included).

- [ ] **Step 4: Run the tests**

Run: `npm --prefix server test && npm --prefix server run typecheck`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add server/src server/test
git commit -m "Sign and verify JWTs in the Worker and refuse public secrets in production"
```

---

### Task 4: Users table and the auth API

**Files:**
- Create: `server/migrations/0001_users.sql`, `server/src/auth/service.ts`, `server/src/auth/schemas.ts`, `server/src/auth/routes.ts`, `server/test/apply-migrations.ts`, `server/test/auth.test.ts`
- Modify: `server/src/index.ts` (mount `/auth`, remove the Task 3 placeholder)

**Interfaces:**
- Consumes: `hashPassword`, `verifyPassword`, `DUMMY_HASH` (Task 2); `signToken`, `authenticate` (Task 3); `ApiError` (Task 1).
- Produces:
  - `type User = { id: string; username: string; email: string; avatarUrl: string | null; createdAt: string }`
  - `class AuthService { constructor(db: D1Database); register(input: { email: string; password: string; username: string }): Promise<User>; login(input: { email: string; password: string }): Promise<User>; getMe(userId: string): Promise<User> }`
  - Routes: `POST /api/auth/register` gives 201 `{ token, user }`. `POST /api/auth/login` gives `{ token, user }`. `GET /api/auth/me` gives `{ user }`.
  - `registerUser(overrides?): Promise<{ token: string; user: User; password: string }>` in `test/helpers.ts`.

- [ ] **Step 1: Write the migration `server/migrations/0001_users.sql`**

```sql
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  avatar_url TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
```

`test/apply-migrations.ts` calls `applyD1Migrations(env.DB, env.TEST_MIGRATIONS)`. Declare `TEST_MIGRATIONS: D1Migration[]` in `test/env.d.ts`.

- [ ] **Step 2: Write the failing tests `server/test/auth.test.ts`**

```ts
const body = (o: object) => ({ method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': crypto.randomUUID() }, body: JSON.stringify(o) });

it('registers, then logs in, then /me', async () => {
  const r = await api('/api/auth/register', body({ email: 'Sam@Example.com', password: 'hunter22', username: 'sam' }));
  expect(r.status).toBe(201);
  const { token, user } = await r.json<any>();
  expect(user).toEqual({ id: expect.any(String), username: 'sam', email: 'sam@example.com', avatarUrl: null, createdAt: expect.any(String) });
  expect(token).toEqual(expect.any(String));
  const l = await api('/api/auth/login', body({ email: 'sam@EXAMPLE.com', password: 'hunter22' }));
  expect(l.status).toBe(200);
  const me = await api('/api/auth/me', { headers: { Authorization: `Bearer ${(await l.json<any>()).token}` } });
  expect(await me.json()).toEqual({ user });
});
it('409 on duplicate email in any case, and on duplicate username', async () => {
  await registerUser({ email: 'a@b.co', username: 'alex' });
  const e = await api('/api/auth/register', body({ email: 'A@B.CO', password: 'hunter22', username: 'other' }));
  expect(e.status).toBe(409); expect(await e.json()).toEqual({ error: 'Email already registered' });
  const u = await api('/api/auth/register', body({ email: 'x@y.co', password: 'hunter22', username: 'alex' }));
  expect(u.status).toBe(409); expect(await u.json()).toEqual({ error: 'Username already taken' });
});
it('401 with the same message for a wrong password and an unknown email', async () => {
  await registerUser({ email: 'c@d.co', password: 'hunter22' });
  for (const creds of [{ email: 'c@d.co', password: 'nope00' }, { email: 'nobody@d.co', password: 'hunter22' }]) {
    const r = await api('/api/auth/login', body(creds));
    expect(r.status).toBe(401); expect(await r.json()).toEqual({ error: 'Invalid email or password' });
  }
});
it.each([
  [{ email: 'bad', password: 'hunter22', username: 'sam' }],
  [{ email: 'a@b.co', password: '12345', username: 'sam' }],
  [{ email: 'a@b.co', password: 'hunter22', username: 's' }],
  [{ email: 'a@b.co', password: 'hunter22', username: 'x'.repeat(31) }],
  [{ email: 'a@b.co', password: 'hunter22', username: 'sam', admin: true }],
])('400 on invalid register body %j', async (b) => {
  const r = await api('/api/auth/register', body(b));
  expect(r.status).toBe(400); expect(await r.json()).toEqual({ error: expect.any(String) });
});
it('400 on malformed JSON', async () => {
  const r = await api('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{nope' });
  expect(r.status).toBe(400); expect(await r.json()).toEqual({ error: expect.any(String) });
});
it('429 after 10 login attempts a minute from one IP', async () => {
  const ip = { 'cf-connecting-ip': '203.0.113.7', 'content-type': 'application/json' };
  const statuses = [];
  for (let i = 0; i < 11; i++) statuses.push((await api('/api/auth/login', { method: 'POST', headers: ip, body: JSON.stringify({ email: 'z@z.co', password: 'whatever' }) })).status);
  expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
  expect(statuses[10]).toBe(429);
});
it('/me for a token whose user no longer exists is 404', async () => {
  const t = await signToken({ id: 'missing', email: 'm@m.co', username: 'm' }, env);
  expect((await api('/api/auth/me', { headers: { Authorization: `Bearer ${t}` } })).status).toBe(404);
});
```

Each test sends a random `cf-connecting-ip` (through `body`) except the rate-limit test, so tests don't share a rate-limit bucket.

- [ ] **Step 3: Run to see them fail**

Run: `npm --prefix server test -- auth`
Expected: FAIL, with 404s from the missing routes.

- [ ] **Step 4: Implement `schemas.ts`, `service.ts` and `routes.ts`**

- **Schemas:** Valibot `strictObject`s for register and login, using `pipe(string(), email())`, `minLength(6)`, and `minLength(2), maxLength(30)`. They're applied with `sValidator('json', schema, hook)`, where the hook turns failures into 400 `{ error: <first issue message> }`. Malformed JSON also gives 400 `{ error: 'Invalid JSON body' }`.
- **`register`:** lowercase the email. Check for an existing email, then an existing username, and throw `ApiError` 409 with the messages from the tests. Insert with `crypto.randomUUID()` and `new Date().toISOString()` for both timestamps. A `UNIQUE constraint failed: users.email` or `users.username` error on insert (a race) maps to the same 409s.
- **`login`:** for an unknown email, call `verifyPassword(input.password, DUMMY_HASH)` before throwing 401.
- **`getMe`:** throw `ApiError('User not found', 404)` when the user is missing.
- **Rate limit:** in `routes.ts`, middleware on the two POST routes calls `c.env.AUTH_LIMITER.limit({ key: c.req.header('cf-connecting-ip') ?? 'unknown' })`. When `success` is false, return 429 `{ error: 'Too many attempts, try again in a minute' }`.

- [ ] **Step 5: Run all server tests and typecheck**

Run: `npm --prefix server test && npm --prefix server run typecheck`
Expected: all pass.

- [ ] **Step 6: Commit**

```bash
git add server
git commit -m "Add the users table and register, login and me endpoints on D1"
```

---

### Task 5: Serve the Angular app from the Worker

**Files:**
- Modify: `src/app/services/auth.service.ts`, `angular.json`, `ngsw-config.json`, `package.json` (root)
- Create: `proxy.conf.json`, `src/app/services/auth.service.spec.ts`

**Interfaces:**
- Consumes: the API from Task 4, unchanged.
- Produces:
  - Root scripts `dev:web`, `dev:api` and `deploy`.
  - `AuthService` posting to the relative `/api/auth/login`.

- [ ] **Step 1: Write the failing test `src/app/services/auth.service.spec.ts`**

```ts
it('logs in against the same-origin API', () => {
  service.login({ email: 'a@b.co', password: 'hunter22' });
  const req = httpTesting.expectOne('/api/auth/login');
  expect(req.request.method).toBe('POST');
  req.flush({ token: 't', user: { id: 'u1', email: 'a@b.co' } });
  expect(localStorage.getItem('token')).toBe('t');
});
```

Use `TestBed` with `provideHttpClient()`, `provideHttpClientTesting()` and `provideRouter([])`.

- [ ] **Step 2: Run to see it fail**

Run: `npx ng test --watch=false`
Expected: FAIL, because the request went to `http://localhost:3000/api/auth/login`.

- [ ] **Step 3: Make the changes**

- `auth.service.ts`: `private readonly apiUrl = '/api/auth';`. Remove the commented-out line.
- `proxy.conf.json`: `{ "/api": { "target": "http://localhost:8787", "secure": false } }`. In `angular.json`, add `"proxyConfig": "proxy.conf.json"` under `serve.options`.
- `ngsw-config.json`: add `"navigationUrls": ["/**", "!/api/**", "!/**/*.*", "!/**/*__*", "!/**/*__*/**"]`.
- Root `package.json` scripts: `"dev:web": "ng serve"`, `"dev:api": "npm --prefix server run dev"`, `"deploy": "ng build && npm --prefix server run deploy"`.

- [ ] **Step 4: Run the frontend tests**

Run: `npx ng test --watch=false`
Expected: all pass (7 tests).

- [ ] **Step 5: Check the built app through the Worker (Review Focus 5)**

Run: `npx ng build && cp -n server/.dev.vars.example server/.dev.vars && npm --prefix server run db:migrate:local && (npm --prefix server run dev &) && sleep 8`, then:
```bash
curl -s localhost:8787/home | grep -c '<app-root>'        # 1
curl -s localhost:8787/api/nope                           # {"error":"Not found"}
curl -s localhost:8787/api/health                         # {"status":"ok"}
grep -c '"!/api/\*\*"' dist/bg-tracker/browser/ngsw.json  # 1
```
Then register and log in through the browser at `localhost:8787`, and stop the dev server by its process ID.

- [ ] **Step 6: Commit**

```bash
git add src/app/services angular.json ngsw-config.json package.json proxy.conf.json
git commit -m "Serve the app and API from one origin"
```

---

### Task 6: Docs and cleanup

**Files:**
- Delete: `database/`
- Modify: `server/CLAUDE.md`, `PLAN.md`, `README.md` (development section only)

- [ ] **Step 1: Delete `database/` and check for leftovers**

Run: `grep -rniE 'supabase|fastify|dotenv|pino' --exclude-dir=node_modules --exclude-dir=.angular --exclude-dir=dist --exclude-dir=docs . | grep -v package-lock`
Expected: matches only in `PLAN.md` and `server/CLAUDE.md`, which the next steps rewrite. Leave `postman/` and `.postman/` alone: they have no collections, so there's nothing to update (the design's Postman item).

- [ ] **Step 2: Rewrite `server/CLAUDE.md`**

Cover the stack, the layout from this plan's File Structure, the request flow (assets first, then `/api/*` into Hono, then the secret check, then routes), the auth details from Global Constraints, the API table, bindings and secrets (`DB`, `AUTH_LIMITER`, `JWT_SECRET`, `JWT_EXPIRES_IN`, `ENVIRONMENT`), the commands from `server/package.json`, and how migrations work.

- [ ] **Step 3: Update `PLAN.md`**

Rewrite Tech Stack, Architecture (diagram: Angular PWA → one Worker → Hono API → D1), Key Decisions, Project Structure, Database Schema (D1, `server/migrations/`), Auth Endpoints and Development Workflow. Remove the "Moving to Cloudflare" banner. In the README, replace the `ng serve`-only development steps with `npm run dev:api` plus `npm run dev:web`.

- [ ] **Step 4: Run everything**

Run: `npm --prefix server test && npm --prefix server run typecheck && npx ng test --watch=false && npx ng build`
Expected: all pass, and the build stays under its budget.

- [ ] **Step 5: Commit**

```bash
git add -A database server/CLAUDE.md PLAN.md README.md
git commit -m "Document the Cloudflare setup and remove the Supabase migrations"
```

---

### Task 7: First deploy to bg.chanceoneal.dev

This task acts on the owner's Cloudflare account. **Ask the owner before each command that changes their account** (`d1 create`, `secret put`, migrations on the live database, `deploy`). The owner runs `wrangler login` themselves.

**Files:**
- Modify: `server/wrangler.jsonc` (the real `database_id`)

- [ ] **Step 1: Confirm the account and zone**

Run: `npx --prefix server wrangler whoami`. The owner then confirms that `chanceoneal.dev` is a zone in that account.
Expected: the owner's account is listed.

- [ ] **Step 2: Create the D1 database**

Run: `npx --prefix server wrangler d1 create bg-tracker`, then copy the printed `database_id` into `wrangler.jsonc`.

- [ ] **Step 3: Set the secret and migrate**

The owner runs `npx --prefix server wrangler secret put JWT_SECRET`, pasting the output of `openssl rand -base64 48`, so the secret never passes through the agent. Then run `npm --prefix server run db:migrate:remote`.
Expected: `0001_users.sql` applied.

- [ ] **Step 4: Deploy and check**

Run: `npm run deploy`, then:
```bash
curl -s https://bg.chanceoneal.dev/api/health   # {"status":"ok"}
curl -s https://bg.chanceoneal.dev/home | grep -c '<app-root>'   # 1
```
The owner then installs the app on their phone from https://bg.chanceoneal.dev, registers, logs in, sees home, and logs out.

- [ ] **Step 5: Commit**

```bash
git add server/wrangler.jsonc
git commit -m "Point the Worker at the production D1 database"
```
