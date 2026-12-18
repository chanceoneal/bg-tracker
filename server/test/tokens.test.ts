import { env } from 'cloudflare:workers';
import { sign } from 'hono/jwt';
import { describe, expect, it } from 'vitest';
import { parseDuration, signToken, verifyToken } from '../src/auth/tokens.js';
import { assertJwtSecret, type Env } from '../src/env.js';
import { api, nowSeconds, unsignedNoneToken } from './helpers.js';

const testEnv: Env = env;
const user = { id: 'u1', email: 'a@b.co', username: 'sam' };

describe('parseDuration', () => {
  it('converts units to seconds and rejects other formats', () => {
    expect(parseDuration('7d')).toBe(604800);
    expect(parseDuration('90m')).toBe(5400);
    expect(parseDuration('2h')).toBe(7200);
    expect(parseDuration('30s')).toBe(30);
    expect(() => parseDuration('7 days')).toThrow();
    expect(() => parseDuration('')).toThrow();
  });
});

describe('tokens', () => {
  it('sign then verify round-trips with exp about 7 days out', async () => {
    const token = await signToken(user, testEnv);
    const payload = await verifyToken(token, testEnv);
    expect(payload).toMatchObject({ userId: 'u1', email: 'a@b.co', username: 'sam' });
    expect(payload!.exp - nowSeconds()).toBeGreaterThan(604800 - 5);
    expect(payload!.exp - nowSeconds()).toBeLessThanOrEqual(604800);
  });

  it.each([
    ['a token signed with another secret', () => signToken(user, { ...testEnv, JWT_SECRET: 'another-secret-value' })],
    ['an alg none token', async () => unsignedNoneToken({ userId: 'u1', email: 'a@b.co', username: 's', exp: nowSeconds() + 600 })],
    ['an expired token', () => sign({ userId: 'u1', email: 'a@b.co', username: 's', exp: nowSeconds() - 60 }, testEnv.JWT_SECRET!, 'HS256')],
    ['garbage', async () => 'not.a.jwt'],
  ])('verifyToken returns null for %s', async (_name, make) => {
    expect(await verifyToken(await make(), testEnv)).toBeNull();
  });
});

describe('assertJwtSecret', () => {
  it('refuses missing or public secrets in production', () => {
    for (const secret of [undefined, '', 'dev-secret-change-in-production', 'your-jwt-secret-change-in-production']) {
      expect(() => assertJwtSecret({ ...testEnv, ENVIRONMENT: 'production', JWT_SECRET: secret })).toThrow(
        'Server misconfigured',
      );
    }
  });

  it('returns a private secret in production and falls back outside it', () => {
    expect(assertJwtSecret({ ...testEnv, ENVIRONMENT: 'production', JWT_SECRET: 'a-private-secret' })).toBe(
      'a-private-secret',
    );
    expect(assertJwtSecret({ ...testEnv, ENVIRONMENT: 'development', JWT_SECRET: undefined })).toBe(
      'dev-secret-change-in-production',
    );
  });
});

describe('authenticate', () => {
  it('GET /api/auth/me without a valid Bearer token is 401 JSON', async () => {
    const cases: Record<string, string>[] = [{}, { Authorization: 'Token abc' }, { Authorization: 'Bearer not.a.jwt' }];
    for (const headers of cases) {
      const res = await api('/api/auth/me', { headers });
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: 'Unauthorized' });
    }
  });

  it('GET /api/auth/me with a valid token passes the middleware', async () => {
    const token = await signToken(user, testEnv);
    const res = await api('/api/auth/me', { headers: { Authorization: `Bearer ${token}` } });
    expect(res.status).not.toBe(401);
  });
});
