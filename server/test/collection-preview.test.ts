import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockBgg } from './bgg-mock.js';
import {
  COLLECTION_BASE,
  COLLECTION_EMPTY,
  COLLECTION_EXPANSIONS,
  COLLECTION_UNKNOWN_USER,
} from './fixtures/bgg-collection.js';
import { api, jsonPost, registerUser } from './helpers.js';

type PreviewGame = { bggId: number; name: string; kind: 'base' | 'expansion'; lists: string[] };
type Preview = { games: PreviewGame[]; removed: { bggId: number; list: string }[] };

function preview(token: string | null, body: unknown): Promise<Response> {
  const init = jsonPost(body);
  return api('/api/collection/import-preview', {
    ...init,
    headers: { ...init.headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
}

const isExpansions = (params: URLSearchParams) => params.get('subtype') === 'boardgameexpansion';

/** Answers like BGG: base games or expansions, depending on the request. */
const collection = (params: URLSearchParams) => (isExpansions(params) ? COLLECTION_EXPANSIONS : COLLECTION_BASE);

const preparing = () => new Response('<message>Your request has been accepted</message>', { status: 202 });

async function storeEntry(userId: string, bggId: number, list: string, deleted: boolean) {
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO collection_entries (id, user_id, bgg_id, list, name, kind, updated_seq, deleted, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'Game', 'base', 1, ?, ?, ?)`,
  )
    .bind(crypto.randomUUID(), userId, bggId, list, deleted ? 1 : 0, now, now)
    .run();
}

afterEach(() => vi.restoreAllMocks());

describe('POST /api/collection/import-preview', () => {
  it("returns games and the user's removed entries", async () => {
    const [a, b] = [await registerUser(), await registerUser()];
    await storeEntry(a.user.id, 295947, 'want_to_play', true);
    await storeEntry(a.user.id, 421, 'owned', false);
    await storeEntry(b.user.id, 237182, 'wishlist', true);
    mockBgg({ collection });
    const res = await preview(a.token, { username: 'someone' });
    expect(res.status).toBe(200);
    const body = await res.json<Preview>();
    expect(body.games).toContainEqual({ bggId: 314343, name: 'Cascadia: Landmarks', kind: 'expansion', lists: ['owned'] });
    expect(body.games).toContainEqual({ bggId: 421, name: '1830', kind: 'base', lists: ['owned'] });
    expect(body.games).toHaveLength(8);
    expect(body.removed).toEqual([{ bggId: 295947, list: 'want_to_play' }]);
  });

  it('asks for both kinds in the short form, without status filters', async () => {
    const { token } = await registerUser();
    const asked: URLSearchParams[] = [];
    mockBgg({ collection: (params) => (asked.push(params), collection(params)) });
    await preview(token, { username: 'someone' });
    expect(asked.map((p) => Object.fromEntries(p))).toEqual([
      { username: 'someone', excludesubtype: 'boardgameexpansion', brief: '1' },
      { username: 'someone', subtype: 'boardgameexpansion', brief: '1' },
    ]);
  });

  it('returns an empty collection', async () => {
    const { token } = await registerUser();
    mockBgg({ collection: () => COLLECTION_EMPTY });
    const res = await preview(token, { username: 'someone' });
    expect(await res.json()).toEqual({ games: [], removed: [] });
  });

  it.each([
    ['base games', (params: URLSearchParams) => !isExpansions(params)],
    ['expansions', isExpansions],
  ])('answers 202 while the %s are being prepared', async (_label, isPreparing) => {
    const { token } = await registerUser();
    const spy = mockBgg({ collection: (params) => (isPreparing(params) ? preparing() : collection(params)) });
    const res = await preview(token, { username: 'someone' });
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ status: 'preparing' });
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('names an unknown user', async () => {
    const { token } = await registerUser();
    mockBgg({ collection: () => COLLECTION_UNKNOWN_USER });
    const res = await preview(token, { username: 'nobody' });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'No BoardGameGeek user is named "nobody"' });
  });

  it('answers 503 when BGG stays busy', async () => {
    const { token } = await registerUser();
    const spy = mockBgg({ collection: () => new Response('', { status: 503 }) });
    const res = await preview(token, { username: 'someone' });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'BoardGameGeek is busy, try again shortly' });
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['a blank username', { username: '   ' }],
    ['a 51-character username', { username: 'x'.repeat(51) }],
    ['no username', {}],
    ['a number', { username: 5 }],
  ])('refuses %s', async (_label, body) => {
    const { token } = await registerUser();
    const spy = mockBgg({ collection });
    const res = await preview(token, body);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Username needs 1 to 50 characters' });
    expect(spy).not.toHaveBeenCalled();
  });

  it('trims the username and sends it as one parameter', async () => {
    const { token } = await registerUser();
    const urls: string[] = [];
    mockBgg({ collection: (params) => (urls.push(params.toString()), collection(params)) });
    expect((await preview(token, { username: '  Tom & Jerry  ' })).status).toBe(200);
    expect(urls[0]).toMatch(/^username=Tom\+%26\+Jerry&/);
  });

  it('requires a login', async () => {
    expect((await preview(null, { username: 'someone' })).status).toBe(401);
  });

  it('limits each user to 30 previews a minute', async () => {
    const [a, b] = [await registerUser(), await registerUser()];
    mockBgg({ collection: preparing });
    const statuses: number[] = [];
    for (let i = 0; i < 31; i++) statuses.push((await preview(a.token, { username: 'someone' })).status);
    expect(statuses.slice(0, 30)).toEqual(Array(30).fill(202));
    expect(statuses[30]).toBe(429);
    const limited = await preview(a.token, { username: 'someone' });
    expect(await limited.json()).toEqual({ error: 'Too many imports, try again in a minute' });
    expect((await preview(b.token, { username: 'someone' })).status).toBe(202);
  });
});
