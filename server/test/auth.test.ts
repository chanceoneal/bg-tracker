import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { signToken } from '../src/auth/tokens.js';
import { api, jsonPost, registerUser, type TestUser } from './helpers.js';

const bearer = (token: string) => ({ headers: { Authorization: `Bearer ${token}` } });

describe('register, login and me', () => {
  it('registers, then logs in, then returns the user from /me', async () => {
    const r = await api('/api/auth/register', jsonPost({ email: 'Sam@Example.com', password: 'hunter22', username: 'sam' }));
    expect(r.status).toBe(201);
    const { token, user } = await r.json<{ token: string; user: TestUser }>();
    expect(user).toEqual({
      id: expect.any(String),
      username: 'sam',
      email: 'sam@example.com',
      avatarUrl: null,
      createdAt: expect.any(String),
    });
    expect(token).toEqual(expect.any(String));

    const l = await api('/api/auth/login', jsonPost({ email: 'sam@EXAMPLE.com', password: 'hunter22' }));
    expect(l.status).toBe(200);
    const login = await l.json<{ token: string; user: TestUser }>();
    expect(login.user).toEqual(user);

    const me = await api('/api/auth/me', bearer(login.token));
    expect(me.status).toBe(200);
    expect(await me.json()).toEqual({ user });
  });

  it('stores a PBKDF2 hash, never the password', async () => {
    const { user } = await registerUser({ password: 'hunter22' });
    const row = await env.DB.prepare('SELECT password_hash FROM users WHERE id = ?').bind(user.id).first<{ password_hash: string }>();
    expect(row!.password_hash).toMatch(/^pbkdf2_sha256\$100000\$/);
    expect(row!.password_hash).not.toContain('hunter22');
  });
});

describe('conflicts', () => {
  it('409 on a duplicate email in any case', async () => {
    await registerUser({ email: 'a@b.co', username: 'alex' });
    const r = await api('/api/auth/register', jsonPost({ email: 'A@B.CO', password: 'hunter22', username: 'other' }));
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ error: 'Email already registered' });
  });

  it('409 on a duplicate username', async () => {
    await registerUser({ email: 'first@b.co', username: 'jordan' });
    const r = await api('/api/auth/register', jsonPost({ email: 'x@y.co', password: 'hunter22', username: 'jordan' }));
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ error: 'Username already taken' });
  });
});

describe('bad credentials', () => {
  it('401 with the same message for a wrong password and an unknown email', async () => {
    await registerUser({ email: 'c@d.co', password: 'hunter22' });
    for (const creds of [
      { email: 'c@d.co', password: 'nope00' },
      { email: 'nobody@d.co', password: 'hunter22' },
    ]) {
      const r = await api('/api/auth/login', jsonPost(creds));
      expect(r.status).toBe(401);
      expect(await r.json()).toEqual({ error: 'Invalid email or password' });
    }
  });

  it('/me for a token whose user no longer exists is 404', async () => {
    const token = await signToken({ id: 'missing', email: 'm@m.co', username: 'm' }, env);
    const r = await api('/api/auth/me', bearer(token));
    expect(r.status).toBe(404);
    expect(await r.json()).toEqual({ error: 'User not found' });
  });
});

describe('validation', () => {
  it.each([
    [{ email: 'bad', password: 'hunter22', username: 'sam2' }],
    [{ email: 'a@b.co', password: '12345', username: 'sam2' }],
    [{ email: 'a@b.co', password: 'hunter22', username: 's' }],
    [{ email: 'a@b.co', password: 'hunter22', username: 'x'.repeat(31) }],
    [{ email: 'a@b.co', password: 'hunter22', username: 'sam2', admin: true }],
    [{ email: 'a@b.co', password: 'hunter22' }],
  ])('400 on invalid register body %j', async (body) => {
    const r = await api('/api/auth/register', jsonPost(body));
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ error: expect.any(String) });
  });

  it('400 on an invalid login body', async () => {
    const r = await api('/api/auth/login', jsonPost({ email: 'a@b.co' }));
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ error: expect.any(String) });
  });

  it('400 on malformed JSON', async () => {
    const r = await api('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': crypto.randomUUID() },
      body: '{nope',
    });
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ error: expect.any(String) });
  });
});

describe('rate limiting', () => {
  it('429 after 10 login attempts a minute from one IP', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      const r = await api('/api/auth/login', jsonPost({ email: 'z@z.co', password: 'whatever' }, '203.0.113.7'));
      statuses.push(r.status);
    }
    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(401));
    expect(statuses[10]).toBe(429);
  });

  it('429 response is JSON', async () => {
    let last: Response | undefined;
    for (let i = 0; i < 11; i++) {
      last = await api('/api/auth/register', jsonPost({ email: 'bad' }, '203.0.113.8'));
    }
    expect(last!.status).toBe(429);
    expect(await last!.json()).toEqual({ error: 'Too many attempts, try again in a minute' });
  });
});
