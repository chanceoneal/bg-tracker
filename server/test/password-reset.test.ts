import { env } from 'cloudflare:workers';
import { createExecutionContext, createScheduledController, waitOnExecutionContext } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index.js';
import { api, auth, jsonPost, registerUser } from './helpers.js';

type Email = { from: string; to: string[]; subject: string; text: string; html: string };

const BAD_LINK = 'This link has expired or was already used. Ask for a new one.';
let sent: Email[];
let answer: () => Response;
const realKey = env.RESEND_API_KEY;

beforeEach(() => {
  sent = [];
  answer = () => Response.json({ id: 'e1' });
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const request = new Request(input, init);
    expect(request.url).toBe('https://api.resend.com/emails');
    expect(request.headers.get('Authorization')).toBe('Bearer test-resend-key');
    sent.push(await request.json<Email>());
    return answer();
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  env.RESEND_API_KEY = realKey;
  env.ENVIRONMENT = 'test';
});

/** Asks for a link and waits until the work after the answer is done. */
async function forgot(email: string): Promise<Response> {
  const ctx = createExecutionContext();
  const res = await worker.fetch(new Request('https://bg.test/api/auth/forgot-password', jsonPost({ email })), env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}
const reset = (token: string, password = 'new-password') => api('/api/auth/reset-password', jsonPost({ token, password }));
const login = (email: string, password: string) => api('/api/auth/login', jsonPost({ email, password }));
const tokenIn = (email: Email) => /https:\/\/bg\.chanceoneal\.dev\/reset-password#([\w-]{43})/.exec(email.text)![1]!;
const linksOf = async (userId: string) =>
  (await env.DB.prepare('SELECT * FROM password_resets WHERE user_id = ?').bind(userId).all<{ token_hash: string }>()).results;

async function userWithLink() {
  const registered = await registerUser();
  await forgot(registered.user.email);
  return { ...registered, link: tokenIn(sent.at(-1)!) };
}

describe('asking for a link', () => {
  it('emails it to the account, whatever the case of the address', async () => {
    const { user } = await registerUser();
    const res = await forgot(user.email.toUpperCase());
    expect(res.status).toBe(202);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toEqual([user.email]);
    expect(sent[0]!.html).toContain(`#${tokenIn(sent[0]!)}"`);
  });

  it('answers the same for an unknown address and sends nothing', async () => {
    const { user } = await registerUser();
    const [known, unknown] = [await forgot(user.email), await forgot('nobody@example.com')];
    expect(unknown.status).toBe(known.status);
    expect(await unknown.json()).toEqual(await known.json());
    expect(sent.map((email) => email.to[0])).toEqual([user.email]);
  });

  it('stores only a hash of the token', async () => {
    const { user, link } = await userWithLink();
    const rows = await linksOf(user.id);
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(link);
  });

  it('sends at most 3 while the links still work', async () => {
    const { user } = await registerUser();
    for (let i = 0; i < 4; i++) expect((await forgot(user.email)).status).toBe(202);
    expect(sent).toHaveLength(3);
  });

  it('forgets a link that could not be sent, and logs neither address nor link', async () => {
    const { user } = await registerUser();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    answer = () => new Response('no', { status: 500 });
    expect((await forgot(user.email)).status).toBe(202);
    expect(await linksOf(user.id)).toEqual([]);
    const text = logged.mock.calls.flat().map(String).join(' ');
    expect(text).toContain('Resend answered 500');
    expect(text).not.toContain(user.email);
    expect(text).not.toContain(tokenIn(sent[0]!));
  });

  it('is 503 for every address without an email key, except in development', async () => {
    const { user } = await registerUser();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const logged = vi.spyOn(console, 'log').mockImplementation(() => {});
    env.RESEND_API_KEY = undefined;
    for (const email of [user.email, 'nobody@example.com']) expect((await forgot(email)).status).toBe(503);
    env.ENVIRONMENT = 'development';
    expect((await forgot(user.email)).status).toBe(202);
    expect(logged).toHaveBeenCalledWith(expect.stringMatching(/\/reset-password#[\w-]{43}$/));
    expect(sent).toEqual([]);
  });

  it('is limited per address, together with logins', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      statuses.push((await api('/api/auth/forgot-password', jsonPost({ email: 'nobody@example.com' }, '203.0.113.9'))).status);
    }
    expect(statuses).toEqual([...Array(10).fill(202), 429]);
  });
});

describe('setting a new password', () => {
  it('replaces the old one', async () => {
    const { user, password, link } = await userWithLink();
    expect((await reset(link)).status).toBe(200);
    expect((await login(user.email, password)).status).toBe(401);
    expect((await login(user.email, 'new-password')).status).toBe(200);
  });

  it('ends logins made before it, and no one else’s', async () => {
    const other = await registerUser();
    const { user, token, link } = await userWithLink();
    expect((await api('/api/auth/me', auth(token))).status).toBe(200);
    await reset(link);
    expect((await api('/api/auth/me', auth(token))).status).toBe(401);
    expect((await api('/api/auth/me', auth(other.token))).status).toBe(200);
    const fresh = await (await login(user.email, 'new-password')).json<{ token: string; user: object }>();
    expect((await api('/api/auth/me', auth(fresh.token))).status).toBe(200);
    expect(fresh.user).toEqual(user);
  });

  it('works once, even for two requests at the same time, and uses up the other links', async () => {
    const { user, link } = await userWithLink();
    await forgot(user.email);
    const other = tokenIn(sent.at(-1)!);
    const both = await Promise.all([reset(link, 'first-password'), reset(link, 'second-password')]);
    expect(both.map((res) => res.status).sort()).toEqual([200, 400]);
    for (const used of [link, other]) {
      const res = await reset(used);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: BAD_LINK });
    }
  });

  it('refuses an expired or unknown link and keeps the password', async () => {
    const { user, password, link } = await userWithLink();
    await env.DB.prepare('UPDATE password_resets SET expires_at = ? WHERE user_id = ?')
      .bind(new Date(Date.now() - 1000).toISOString(), user.id)
      .run();
    for (const token of [link, 'made-up', '']) expect((await reset(token)).status).toBe(400);
    expect((await login(user.email, password)).status).toBe(200);
  });

  it('keeps the link when the new password is too short', async () => {
    const { link } = await userWithLink();
    expect((await reset(link, '12345')).status).toBe(400);
    expect((await reset(link)).status).toBe(200);
  });
});

it('the daily cron deletes expired links only', async () => {
  const { user } = await userWithLink();
  await env.DB.prepare("INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES ('old', ?, '2026-01-01T00:00:00.000Z')")
    .bind(user.id)
    .run();
  const ctx = createExecutionContext();
  await worker.scheduled(createScheduledController({ scheduledTime: Date.now(), cron: '17 4 * * *' }), env, ctx);
  const hashes = (await linksOf(user.id)).map((row) => row.token_hash);
  expect(hashes).toHaveLength(1);
  expect(hashes).not.toContain('old');
});
